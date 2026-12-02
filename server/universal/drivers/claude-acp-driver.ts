import type { AgentCapabilities, DriverModelInfo } from "../driver-base.js";
import {
	AcpAgentDriver,
	DEFAULT_CLIENT_CAPABILITIES,
	ensureAcpAdapterLaunch,
	hasAcpAdapterAvailable,
	resolveAcpAdapterLaunch,
	type AcpConnection,
	type AcpInitializeOptions,
	type AcpInitializeResult,
	type AcpLaunchSpec,
} from "../acp/index.js";
import {
	ClaudeCodeDriver,
	CLAUDE_CODE_MODELS,
	normalizeClaudeModelId,
	type ClaudeCodeDriverOptions,
} from "./claude-code.js";

const CLAUDE_ACP_CANDIDATES = ["claude-agent-acp", "claude-code-acp"] as const;
const CLAUDE_ACP_INSTALL_PACKAGE = "@agentclientprotocol/claude-agent-acp";
const CLAUDE_ACP_PACKAGES = [
	CLAUDE_ACP_INSTALL_PACKAGE,
	"@zed-industries/claude-agent-acp",
	"@zed-industries/claude-code-acp",
] as const;
const CLAUDE_ACP_INSTALL_HINT = `npm i -g ${CLAUDE_ACP_INSTALL_PACKAGE}`;

export interface ClaudeAcpDriverOptions extends ClaudeCodeDriverOptions {
	/** Explicit path to the Claude ACP adapter binary (`claude-agent-acp` / `claude-code-acp`). */
	acpExecutablePath?: string;
	/** Automatically install `@agentclientprotocol/claude-agent-acp` via `npm i -g` when missing (default: true). */
	autoInstall?: boolean;
}

export function hasClaudeAcpAdapter(options: { executablePath?: string; cwd?: string } = {}): boolean {
	return hasAcpAdapterAvailable({
		label: "Claude Code ACP",
		candidates: CLAUDE_ACP_CANDIDATES,
		packageNames: CLAUDE_ACP_PACKAGES,
		executablePath: options.executablePath,
		cwd: options.cwd,
		installHint: CLAUDE_ACP_INSTALL_HINT,
	});
}

export class ClaudeAcpDriver extends AcpAgentDriver {
	readonly id = "claude-code";
	readonly name = "Claude Code";
	readonly capabilities: AgentCapabilities = {
		supportsTreeFork: true,
		supportsHistoryEdit: true,
		supportsToolPromptOverride: false,
		supportsModelSwitch: true,
		supportsThinkingLevels: true,
		supportsAskUser: true,
		nativeAskUser: true,
		supportsSubagents: true,
		mcpTransport: "http",
		systemPromptChannel: "turn-prefix",
	};

	private readonly catalog: ClaudeCodeDriver;
	private model: string;
	private thinkingLevel = "medium";

	constructor(
		cwd: string,
		private readonly options: ClaudeAcpDriverOptions = {},
	) {
		super(cwd, options);
		this.catalog = new ClaudeCodeDriver(cwd, options);
		this.model = normalizeClaudeModelId(options.defaultModel ?? "default");
	}

	protected override get acpLabel(): string {
		return "Claude ACP";
	}

	/**
	 * Opt in to ACP native subagent child sessions (the RFD form). Older adapters ignore the
	 * declaration, so Agent/Task stays an ordinary tool call and nothing else changes.
	 */
	protected override getInitializeOptions(): AcpInitializeOptions {
		return {
			clientCapabilities: { ...DEFAULT_CLIENT_CAPABILITIES, subagents: {} },
		};
	}

	protected override getCurrentModel(): string {
		return this.model.replace(/^claude-code\//, "");
	}

	/**
	 * 只有 CLI 自己解析的模型（内置别名 default/opus/sonnet/haiku）窗口才可信。
	 *
	 * 外部服务商模型（`<provider>/<model>`）CLI 不认识，`usage_update.size` 只是适配器的 1M
	 * 兜底值（实测 `auto/deepseek-v4.1-flash` → `size: 1000000`）。这种分母比「未知」更误导，
	 * 外接模型的窗口请写在 models.json 的 `contextWindow` 里（那条优先级最高）。
	 */
	protected override get contextWindowTrusted(): boolean {
		const current = this.getCurrentModel();
		return CLAUDE_CODE_MODELS.some((m) => m.id === current);
	}

	/** Anthropic 的 `input_tokens` 不含缓存计数（适配器注释同此），不要再减一次。 */
	protected override get acpUsageInputIncludesCache(): boolean {
		return false;
	}

	private adapterOptions(cwd: string) {
		return {
			label: this.acpLabel,
			candidates: CLAUDE_ACP_CANDIDATES,
			packageNames: CLAUDE_ACP_PACKAGES,
			executablePath: this.options.acpExecutablePath ?? this.options.executablePath,
			args: this.options.extraArgs ?? [],
			cwd,
			installPackage: CLAUDE_ACP_INSTALL_PACKAGE,
			autoInstall: this.options.autoInstall,
			installHint: CLAUDE_ACP_INSTALL_HINT,
		};
	}

	private resolveTargetModelAndProvider(): { targetModel: string; targetProvider: string | null } {
		if (this.model.includes("/")) {
			const slash = this.model.indexOf("/");
			const provider = this.model.slice(0, slash);
			const model = this.model.slice(slash + 1);
			return {
				targetModel: model,
				targetProvider: provider && provider !== "claude-code" ? provider : null,
			};
		}
		return { targetModel: this.model, targetProvider: null };
	}

	private buildEnv(): Record<string, string | undefined> | undefined {
		const { targetModel, targetProvider } = this.resolveTargetModelAndProvider();
		const env: Record<string, string | undefined> = targetProvider
			? { ...this.catalog.buildSpawnEnv(false, targetProvider) }
			: {};
		if (targetModel && targetModel !== "default") {
			env.ANTHROPIC_MODEL = targetModel;
		}
		return Object.keys(env).length > 0 ? env : undefined;
	}

	protected override resolveLaunch(cwd: string): AcpLaunchSpec {
		const launch = resolveAcpAdapterLaunch(this.adapterOptions(cwd));
		const env = this.buildEnv();
		return { file: launch.file, args: launch.args, ...(env ? { env } : {}) };
	}

	protected override async resolveLaunchAsync(cwd: string): Promise<AcpLaunchSpec> {
		const launch = await ensureAcpAdapterLaunch(this.adapterOptions(cwd));
		const env = this.buildEnv();
		return { file: launch.file, args: launch.args, ...(env ? { env } : {}) };
	}

	protected override async configureSession(
		connection: AcpConnection,
		sessionId: string,
		_initResult: AcpInitializeResult,
		_sessionResult: Record<string, any>,
	): Promise<void> {
		const { targetModel } = this.resolveTargetModelAndProvider();
		if (targetModel && targetModel !== "default") {
			await this.trySetSessionModel(connection, sessionId, targetModel);
			await this.trySetConfigOption(connection, sessionId, "model", targetModel);
		}
		const rawMode = this.currentPermissionMode();
		const mode = rawMode === "manual" ? "default" : rawMode;
		if (mode) {
			await this.trySetSessionMode(connection, sessionId, mode);
		}
		if (this.thinkingLevel) {
			await this.trySetConfigOption(connection, sessionId, "reasoning_effort", this.thinkingLevel);
		}
	}

	override permissionModeOptions(): string[] {
		return this.catalog.permissionModeOptions();
	}

	override currentPermissionMode(): string {
		return this.catalog.currentPermissionMode();
	}

	override setPermissionMode(mode: string): void {
		this.catalog.setPermissionMode(mode);
	}

	override async setModel(modelId: string): Promise<void> {
		this.model = normalizeClaudeModelId(modelId);
		await this.catalog.setModel(modelId);
	}

	override setThinkingLevel(level: string): void {
		const supported = this.getSupportedThinkingLevels();
		this.thinkingLevel = supported.includes(level) ? level : "medium";
		this.catalog.setThinkingLevel(this.thinkingLevel);
	}

	override getSupportedThinkingLevels(): string[] {
		return this.catalog.getSupportedThinkingLevels();
	}

	override async listModels(): Promise<DriverModelInfo[]> {
		return this.catalog.listModels();
	}

	override async getSkills(): Promise<Array<{ name: string; description: string; filePath?: string }>> {
		return this.catalog.getSkills();
	}

	override async dispose(): Promise<void> {
		await super.dispose();
		await this.catalog.dispose();
	}
}
