import type { PromptAttachment, SlashCommandInfo } from "../../protocol.js";
import {
	BaseAgentDriver,
	type AgentEventSink,
	type AgentSubagentInfo,
	type AgentSubagentMessage,
	type AgentSubagentSink,
	type AgentTurnUsage,
	type InternalMcpEndpoint,
} from "../driver-base.js";
import { spawnChildPiped } from "../../spawn-child.js";
import { collectEnabledMcpServers, withInternalMcpServer } from "../engine-mcp.js";
import { AcpConnection, AcpRpcError } from "./connection.js";
import {
	acpElicitationContent,
	askAcpElicitationQuestions,
	buildAcpPromptContent,
	extractAcpToolArgs,
	extractAcpToolName,
	extractAcpToolOutput,
	formatAcpPermissionResponse,
	formatAcpQuestionAnswersText,
	handleAcpElicitationRequest,
	parseAcpUsage,
	toAcpMcpServers,
} from "./protocol-helpers.js";
import type {
	AcpAvailableCommand,
	AcpCancelMode,
	AcpContentBlock,
	AcpInitializeOptions,
	AcpInitializeResult,
	AcpMcpServer,
	AcpPermissionRequestParams,
	AcpPromptResult,
	AcpServerRequest,
} from "./types.js";

export interface AcpLaunchSpec {
	file: string;
	args: string[];
	env?: Record<string, string | undefined>;
}

export interface AcpUpdateContext {
	readonly sessionId: string;
	readonly replaying: boolean;
	readonly sink: AgentEventSink;
}

export interface AcpRequestContext {
	readonly connection: AcpConnection;
	readonly sessionId: string;
	readonly sink: AgentEventSink;
}

interface PendingApprovalEntry {
	params: AcpPermissionRequestParams;
	resolve: (decision: "approve" | "edit" | "deny" | "cancel") => void;
}

interface ActiveAcpRun {
	connection: AcpConnection;
	sessionId: string;
	done: Promise<void>;
	cancelled: boolean;
	stopped?: Promise<void>;
	pendingApprovals: Map<string, PendingApprovalEntry>;
}

export interface AcpDriverBaseOptions {
	agentDir?: string;
	dataDir?: string;
}

function mergeAcpUsage(prev: AgentTurnUsage | undefined, next: AgentTurnUsage | undefined): AgentTurnUsage | undefined {
	if (!next) return prev;
	if (!prev) return next;
	return {
		inputTokens: (prev.inputTokens ?? 0) + (next.inputTokens ?? 0),
		cacheReadTokens: (prev.cacheReadTokens ?? 0) + (next.cacheReadTokens ?? 0),
		...(prev.cacheWriteTokens || next.cacheWriteTokens
			? { cacheWriteTokens: (prev.cacheWriteTokens ?? 0) + (next.cacheWriteTokens ?? 0) }
			: {}),
		outputTokens: (prev.outputTokens ?? 0) + (next.outputTokens ?? 0),
		...(next.contextTokens !== undefined
			? { contextTokens: next.contextTokens }
			: prev.contextTokens !== undefined
				? { contextTokens: prev.contextTokens }
				: {}),
		...(next.contextWindow !== undefined
			? { contextWindow: next.contextWindow }
			: prev.contextWindow !== undefined
				? { contextWindow: prev.contextWindow }
				: {}),
		// 成本读数是会话累计值（不是每轮增量）：取最后一条，不能相加。
		...(next.costUSD !== undefined
			? { costUSD: next.costUSD, ...(next.costBasis ? { costBasis: next.costBasis } : {}) }
			: prev.costUSD !== undefined
				? { costUSD: prev.costUSD, ...(prev.costBasis ? { costBasis: prev.costBasis } : {}) }
				: {}),
	};
}

/**
 * Merge one `subagent_update` patch into the labels/state the host already has.
 * Omitted fields preserve the previous value (ACP's patch rules); a `null` clears it.
 */
function mergeSubagentInfo(
	prev: AgentSubagentInfo | undefined,
	update: Record<string, any>,
	parentSessionId: string,
	replaying: boolean,
): AgentSubagentInfo {
	const next: AgentSubagentInfo = {
		sessionId: String(update.sessionId),
		parentSessionId,
		replaying,
	};
	if ("title" in update) next.title = typeof update.title === "string" ? update.title : undefined;
	else if (prev?.title !== undefined) next.title = prev.title;
	if ("description" in update)
		next.description = typeof update.description === "string" ? update.description : undefined;
	else if (prev?.description !== undefined) next.description = prev.description;
	if ("cwd" in update) next.cwd = typeof update.cwd === "string" ? update.cwd : null;
	else if (prev && "cwd" in prev) next.cwd = prev.cwd;
	if (update.state && typeof update.state === "object") next.state = update.state;
	else if (prev?.state) next.state = prev.state;
	return next;
}

function subagentMessageFromUpdate(update: Record<string, any>, replaying: boolean): AgentSubagentMessage {
	const message: AgentSubagentMessage = {
		content: Array.isArray(update.content) ? update.content : [],
		replaying,
	};
	if (typeof update.messageId === "string") message.messageId = update.messageId;
	if (typeof update.senderSessionId === "string") message.senderSessionId = update.senderSessionId;
	if (typeof update.recipientSessionId === "string") message.recipientSessionId = update.recipientSessionId;
	if (typeof update.senderMessageId === "string") message.senderMessageId = update.senderMessageId;
	if (typeof update.recipientMessageId === "string") message.recipientMessageId = update.recipientMessageId;
	return message;
}

/**
 * Reusable base driver for any Agent Client Protocol (ACP) compliant agent over stdio.
 * Subclasses only need to supply `id`, `name`, `capabilities`, `resolveLaunch`, and any
 * engine-specific model/thinking/extension hooks.
 */
export abstract class AcpAgentDriver extends BaseAgentDriver {
	protected sessionId = "";
	protected systemPromptAppendix = "";
	protected internalMcp: InternalMcpEndpoint | null = null;
	protected disposed = false;

	private active?: ActiveAcpRun;
	private nativeSlashCommands: AcpAvailableCommand[] = [];
	private slashCommandsChanged = false;
	private approvalSeq = 0;

	constructor(
		cwd: string,
		protected readonly baseOptions: AcpDriverBaseOptions = {},
	) {
		super(cwd);
	}

	/** Subclass must return the command & argv to spawn the ACP stdio server. */
	protected abstract resolveLaunch(cwd: string): AcpLaunchSpec;

	/** Optional async variant used by `sendPrompt`/`forkSession` when a subclass supports auto-installing missing adapters. */
	protected resolveLaunchAsync?(cwd: string): Promise<AcpLaunchSpec>;

	/** Human-readable label used in connection error messages. Defaults to `${this.name} ACP`. */
	protected get acpLabel(): string {
		return `${this.name} ACP`;
	}

	/** How `session/cancel` is sent on abort. Defaults to `"request"` for broad compatibility. */
	protected get cancelMode(): AcpCancelMode {
		return "request";
	}

	/**
	 * `usage_update.size` 对当前模型是否可信。
	 *
	 * 适配器认识这个模型时 `size` 是真值；不认识时只能报兜底猜测值（claude 适配器对未知 id
	 * 一律报 1M）。不可信时不把 `size` 当窗口：底栏宁可显示「未知」，也不要一个假的分母。
	 */
	protected get contextWindowTrusted(): boolean {
		return true;
	}

	/**
	 * 适配器报的 `inputTokens` 是否已包含缓存计数（默认 true，见 `parseAcpUsage`）。
	 * 已包含的需要减一次才是不含缓存的净输入；已减过的再减就会少算。
	 */
	protected get acpUsageInputIncludesCache(): boolean {
		return true;
	}

	/** Override to customize ACP `initialize` capabilities or client info. */
	protected getInitializeOptions(): AcpInitializeOptions {
		return {};
	}

	/** Override to customize the model id reported in `onTurnComplete`. */
	protected getCurrentModel(): string | undefined {
		return undefined;
	}

	/** Override to customize MCP server list sent to `session/new` / `session/load`. */
	protected getMcpServers(cwd: string): AcpMcpServer[] {
		const servers = withInternalMcpServer(
			collectEnabledMcpServers({
				cwd,
				agentDir: this.baseOptions.agentDir,
				dataDir: this.baseOptions.dataDir,
			}),
			this.internalMcp,
		);
		return toAcpMcpServers(servers);
	}

	/** Override to attach extra fields (e.g. `_meta`) to `session/new` / `session/load` params. */
	protected getSessionParams(cwd: string, mcpServers: AcpMcpServer[]): Record<string, unknown> {
		return { cwd, mcpServers };
	}

	/** Hook called after `initialize` and before `session/new`, `session/load`, or `session/fork`. */
	protected async beforeSessionOpen(_connection: AcpConnection, _initResult: AcpInitializeResult): Promise<void> {}

	/** Hook called after `initialize` and `session/new` or `session/load` succeed. */
	protected onSessionInitialized(_initResult: AcpInitializeResult, _sessionResult: Record<string, any>): void {}

	/**
	 * Async hook called after `session/new` or `session/load` and before `session/prompt`.
	 * Subclasses can apply session-level model/mode/config options via `trySetSessionModel`,
	 * `trySetSessionMode`, or `trySetConfigOption`.
	 */
	protected async configureSession(
		_connection: AcpConnection,
		_sessionId: string,
		_initResult: AcpInitializeResult,
		_sessionResult: Record<string, any>,
	): Promise<void> {}

	/** Best-effort `session/set_model`; ignores unsupported method (-32601) or unknown model (-32602). */
	protected async trySetSessionModel(connection: AcpConnection, sessionId: string, modelId: string): Promise<void> {
		if (!sessionId || !modelId || modelId === "default") return;
		try {
			await connection.request("session/set_model", { sessionId, modelId }, 10_000);
		} catch (error) {
			if (error instanceof AcpRpcError && (error.code === -32601 || error.code === -32602)) return;
			throw error;
		}
	}

	/** Best-effort `session/set_mode`; ignores unsupported method (-32601) or unknown mode (-32602). */
	protected async trySetSessionMode(connection: AcpConnection, sessionId: string, modeId: string): Promise<void> {
		if (!sessionId || !modeId) return;
		try {
			await connection.request("session/set_mode", { sessionId, modeId }, 10_000);
		} catch (error) {
			if (error instanceof AcpRpcError && (error.code === -32601 || error.code === -32602)) return;
			throw error;
		}
	}

	/** Best-effort `session/set_config_option`; ignores unsupported method (-32601) or unknown option (-32602). */
	protected async trySetConfigOption(
		connection: AcpConnection,
		sessionId: string,
		configId: string,
		value: unknown,
	): Promise<void> {
		if (!sessionId || !configId || value === undefined) return;
		try {
			await connection.request("session/set_config_option", { sessionId, configId, value }, 10_000);
		} catch (error) {
			if (error instanceof AcpRpcError && (error.code === -32601 || error.code === -32602)) return;
			throw error;
		}
	}

	/** Optional hook for engine-specific `session/update` variants. */
	protected onCustomUpdate(_update: Record<string, any>, _ctx: AcpUpdateContext): void {}

	/**
	 * Optional hook for non-standard server->client JSON-RPC requests (e.g. `fs/*`, `terminal/*`).
	 * Return `{ handled: true, result }` if handled, or `{ handled: false }` to reject as unsupported.
	 */
	protected async onCustomRequest(
		_request: AcpServerRequest,
		_ctx: AcpRequestContext,
	): Promise<{ handled: true; result: unknown } | { handled: false }> {
		return { handled: false };
	}

	async createSession(): Promise<string> {
		this.sessionId = "";
		return "";
	}

	async resumeSession(sessionId: string): Promise<void> {
		this.sessionId = sessionId;
	}

	/**
	 * Forks an existing ACP session via `session/fork` when the agent advertises
	 * `agentCapabilities.sessionCapabilities.fork`. Returns `""` when unsupported so the
	 * universal session layer can fall back to context-rebuilt branching.
	 */
	override async forkSession(sessionId: string): Promise<string> {
		if (!sessionId || this.disposed) return "";
		const cwd = this.cwd;
		let launch: AcpLaunchSpec;
		try {
			launch = this.resolveLaunchAsync ? await this.resolveLaunchAsync(cwd) : this.resolveLaunch(cwd);
		} catch {
			return "";
		}
		const spawned = spawnChildPiped({
			cmd: launch.file,
			args: launch.args,
			cwd,
			...(launch.env ? { env: launch.env } : {}),
		});
		const connection = new AcpConnection(
			spawned.child,
			spawned,
			this.acpLabel,
			() => {},
			async (request) => {
				throw new AcpRpcError(`Unsupported ${this.acpLabel} request during fork: ${request.method}`, -32601);
			},
		);
		try {
			const initResult = await connection.initialize(this.getInitializeOptions());
			await this.beforeSessionOpen(connection, initResult);
			const caps = initResult.agentCapabilities;
			const sessionCaps = caps?.sessionCapabilities ?? caps?.session_capabilities;
			if (!sessionCaps?.fork) return "";
			const mcpServers = this.getMcpServers(cwd);
			const sessionParams = this.getSessionParams(cwd, mcpServers);
			const forked = await connection.request<{ sessionId?: string }>(
				"session/fork",
				{ ...sessionParams, sessionId },
				15_000,
			);
			return typeof forked?.sessionId === "string" ? forked.sessionId : "";
		} catch {
			return "";
		} finally {
			await connection.stop();
		}
	}

	getActiveSessionId(): string {
		return this.sessionId;
	}

	override setSystemPromptAppendix(appendix: string): void {
		this.systemPromptAppendix = appendix.trim();
	}

	override setInternalMcp(endpoint: InternalMcpEndpoint | null): void {
		this.internalMcp = endpoint;
	}

	async getSlashCommands(): Promise<SlashCommandInfo[]> {
		return this.nativeSlashCommands.map((cmd) => ({
			name: cmd.name,
			description: cmd.description || cmd.name,
			source: "builtin",
		}));
	}

	handlesNativeSlashCommand(name: string): boolean {
		const bare = name.replace(/^\//, "");
		return this.nativeSlashCommands.some((cmd) => cmd.name.replace(/^\//, "") === bare);
	}

	consumeSlashCommandsChanged(): boolean {
		const changed = this.slashCommandsChanged;
		this.slashCommandsChanged = false;
		return changed;
	}

	override async respondApproval(requestId: string, decision: "approve" | "edit" | "deny"): Promise<boolean> {
		const run = this.active;
		if (!run) return false;
		const entry = run.pendingApprovals.get(requestId);
		if (!entry) return false;
		run.pendingApprovals.delete(requestId);
		entry.resolve(decision);
		return true;
	}

	async sendPrompt(prompt: string, attachments: PromptAttachment[] | undefined, sink: AgentEventSink): Promise<void> {
		if (this.disposed) throw new Error(`${this.name} driver disposed`);
		if (this.active) throw new Error(`${this.name} is already running`);

		const cwd = this.cwd;
		const content = buildAcpPromptContent(prompt, attachments, {
			systemPromptAppendix: this.systemPromptAppendix,
			hasExistingSession: Boolean(this.sessionId),
			driverLabel: this.name,
		});

		const launch = this.resolveLaunchAsync ? await this.resolveLaunchAsync(cwd) : this.resolveLaunch(cwd);
		const spawned = spawnChildPiped({
			cmd: launch.file,
			args: launch.args,
			cwd,
			...(launch.env ? { env: launch.env } : {}),
		});

		let finish!: () => void;
		const run: ActiveAcpRun = {
			connection: undefined as unknown as AcpConnection,
			sessionId: this.sessionId,
			cancelled: false,
			pendingApprovals: new Map(),
			done: new Promise<void>((resolve) => {
				finish = resolve;
			}),
		};
		this.active = run;

		let settled = false;
		let replaying = false;
		let promptInFlight = false;
		let usage: AgentTurnUsage | undefined;
		let contextWindow: number | undefined;
		/** `usage_update.used`: 最近一次 API 调用的 prompt+output，即真实上下文占用。 */
		let contextUsed: number | undefined;
		/** `usage_update.cost`: 引擎的会话累计成本读数（宿主取差分）。 */
		let cost: { amount?: number; currency?: string } | undefined;
		const startedTools = new Set<string>();
		const endedTools = new Set<string>();
		// Last forwarded argument snapshot per call — ACP keeps resending the growing
		// `rawInput` on every `tool_call_update`; only forward genuine changes.
		const toolArgsText = new Map<string, string>();
		const forwardToolArgs = (
			sessionKey: string,
			id: string,
			update: Record<string, any>,
			targetSink: { onToolArgs?(callId: string, args: Record<string, unknown>): void },
		) => {
			if (!id || typeof targetSink.onToolArgs !== "function") return;
			const args = extractAcpToolArgs(update);
			const text = Object.keys(args).length > 0 ? JSON.stringify(args) : "";
			const key = `${sessionKey}:${id}`;
			if (text && toolArgsText.get(key) !== text) {
				toolArgsText.set(key, text);
				targetSink.onToolArgs(id, args);
			}
		};
		const pendingAsyncElicitations = new Set<Promise<{ replyText: string | null }>>();
		/** Native subagent sessions announced on this connection, by child session id. */
		const subagentSinks = new Map<string, AgentSubagentSink>();
		const subagentInfo = new Map<string, AgentSubagentInfo>();

		const noteSession = (sessionId: unknown) => {
			if (typeof sessionId !== "string" || !sessionId || this.sessionId === sessionId) return;
			this.sessionId = sessionId;
			run.sessionId = sessionId;
			sink.onSessionStarted?.(sessionId);
		};

		const finishTurn = (error?: Error) => {
			if (settled) return;
			settled = true;
			if (this.active === run) this.active = undefined;
			const model = this.getCurrentModel();
			if (run.cancelled) finish();
			else if (error) sink.onError(error);
			else sink.onTurnComplete({ ...(usage ? { usage } : {}), ...(model !== undefined ? { model } : {}) });
			finish();
		};

		const handlePermissionRequest = async (params: AcpPermissionRequestParams): Promise<unknown> => {
			if (!sink.supportsApproval || typeof sink.onApprovalRequest !== "function") {
				return formatAcpPermissionResponse(params, "cancel");
			}
			const controller = run.connection.createQuestionController();
			if (controller.signal.aborted) {
				run.connection.finishQuestionController(controller);
				return formatAcpPermissionResponse(params, "cancel");
			}
			const requestId = `acp-perm-${++this.approvalSeq}`;
			const toolCall = params.toolCall ?? {};
			const toolName = extractAcpToolName(toolCall);
			const toolArgs = extractAcpToolArgs(toolCall);
			const childSessionId =
				typeof params.sessionId === "string" && params.sessionId !== run.sessionId ? params.sessionId : undefined;
			const childInfo = childSessionId ? subagentInfo.get(childSessionId) : undefined;
			const decision = await new Promise<"approve" | "edit" | "deny" | "cancel">((resolve) => {
				const done = (value: "approve" | "edit" | "deny" | "cancel") => {
					controller.signal.removeEventListener("abort", onAbort);
					run.pendingApprovals.delete(requestId);
					resolve(value);
				};
				const onAbort = () => done("cancel");
				controller.signal.addEventListener("abort", onAbort, { once: true });
				run.pendingApprovals.set(requestId, { params, resolve: done });
				sink.onApprovalRequest!(requestId, toolName, toolArgs, {
					...(Array.isArray(params.options) ? { suggestions: params.options } : {}),
					...(childSessionId
						? {
								subagentSessionId: childSessionId,
								...(childInfo?.title || childInfo?.description
									? { subagentTitle: childInfo.title ?? childInfo.description }
									: {}),
							}
						: {}),
				});
			});
			run.connection.finishQuestionController(controller);
			return formatAcpPermissionResponse(params, decision);
		};

		const handleRequest = async (request: AcpServerRequest): Promise<unknown> => {
			if (request.method === "elicitation/create") {
				const isAsync = request.params?._meta?.codex?.delivery === "async";
				const controller = run.connection.createQuestionController();
				if (!isAsync) {
					try {
						return await handleAcpElicitationRequest(request.params, sink, controller);
					} finally {
						run.connection.finishQuestionController(controller);
					}
				}
				let resolveOutcome!: (outcome: { replyText: string | null }) => void;
				const pending = new Promise<{ replyText: string | null }>((resolve) => {
					resolveOutcome = resolve;
				});
				pendingAsyncElicitations.add(pending);
				try {
					const { questions, schema, result } = await askAcpElicitationQuestions(request.params, sink, controller);
					if (result === null || (typeof result === "object" && !Array.isArray(result))) {
						resolveOutcome({ replyText: null });
						return { action: "cancel" };
					}
					if (promptInFlight) {
						resolveOutcome({ replyText: null });
						return { action: "accept", content: acpElicitationContent(questions, schema, result) };
					}
					const replyText = formatAcpQuestionAnswersText(questions, result).trim();
					resolveOutcome({ replyText: replyText || null });
					// The original `session/prompt` already returned; cancel the async elicitation so the
					// adapter does not launch an untracked background steering turn, and let our prompt loop
					// send the follow-up `session/prompt` on this connection instead.
					return { action: "cancel" };
				} finally {
					pendingAsyncElicitations.delete(pending);
					run.connection.finishQuestionController(controller);
				}
			}
			if (request.method === "session/request_permission") {
				return handlePermissionRequest(request.params as AcpPermissionRequestParams);
			}
			const custom = await this.onCustomRequest(request, {
				connection: run.connection,
				sessionId: run.sessionId,
				sink,
			});
			if (custom.handled) return custom.result;
			throw new AcpRpcError(`Unsupported ${this.acpLabel} request: ${request.method}`, -32601);
		};

		/**
		 * ACP `subagent_update`: the first one announces a child session on `parentSessionId`;
		 * later ones patch its labels/state. The host returns the sink that owns that child's
		 * transcript; nested announcements recurse through the child sink.
		 */
		const handleSubagentUpdate = (update: Record<string, any>, parentSessionId: string) => {
			const childSessionId = typeof update.sessionId === "string" ? update.sessionId : "";
			if (!childSessionId) return;
			const merged = mergeSubagentInfo(subagentInfo.get(childSessionId), update, parentSessionId, replaying);
			subagentInfo.set(childSessionId, merged);
			let childSink = subagentSinks.get(childSessionId);
			if (!childSink) {
				const parentSink = parentSessionId === run.sessionId ? sink : subagentSinks.get(parentSessionId);
				childSink = parentSink?.onSubagentSpawned?.(merged);
				if (!childSink) return;
				subagentSinks.set(childSessionId, childSink);
			}
			childSink.onState(merged);
		};

		const connection = new AcpConnection(
			spawned.child,
			spawned,
			this.acpLabel,
			({ method, params }) => {
				if (run.cancelled || settled || method !== "session/update") return;
				const update = params.update ?? {};
				const kind = update.sessionUpdate;
				const outerSessionId =
					typeof params.sessionId === "string" && params.sessionId ? params.sessionId : run.sessionId;
				const isRootSession = outerSessionId === run.sessionId;

				if (kind === "subagent_update") {
					handleSubagentUpdate(update, outerSessionId);
					return;
				}

				// Traffic of a native child session goes to that child's transcript. The RFD
				// forbids guessing a parent, so an unannounced child is dropped.
				if (!isRootSession) {
					const childSink = subagentSinks.get(outerSessionId);
					if (!childSink) return;
					if (kind === "agent_message_chunk" && typeof update.content?.text === "string") {
						childSink.onTextDelta(update.content.text);
					} else if (kind === "agent_thought_chunk" && typeof update.content?.text === "string") {
						childSink.onThinkingDelta(update.content.text);
					} else if (kind === "tool_call") {
						const id = String(update.toolCallId ?? "");
						if (id) childSink.onToolStart(id, extractAcpToolName(update), extractAcpToolArgs(update));
					} else if (kind === "tool_call_update") {
						const id = String(update.toolCallId ?? "");
						if (!id) return;
						forwardToolArgs(outerSessionId, id, update, childSink);
						if (update.status === "completed" || update.status === "failed") {
							childSink.onToolEnd(id, extractAcpToolOutput(update, this.name));
						} else if (typeof childSink.onToolUpdate === "function") {
							const partial = extractAcpToolOutput(update, this.name);
							if (partial.output) childSink.onToolUpdate(id, partial.output);
						} else {
							childSink.onToolStart(id, extractAcpToolName(update), extractAcpToolArgs(update));
						}
					} else if (kind === "session_message") {
						childSink.onMessage?.(subagentMessageFromUpdate(update, replaying));
					}
					return;
				}

				if (replaying) {
					// The root transcript is already in the host's own message store; only native
					// child history is rebuilt from this replay (handled above by session id).
					if (kind === "available_commands_update" && Array.isArray(update.availableCommands)) {
						this.nativeSlashCommands = update.availableCommands
							.filter((command: any) => typeof command?.name === "string" && command.name.trim())
							.map((command: any) => ({
								name: String(command.name),
								...(typeof command.description === "string" ? { description: command.description } : {}),
								...(command.input && typeof command.input === "object" ? { input: command.input } : {}),
							}));
						this.slashCommandsChanged = true;
					} else {
						this.onCustomUpdate(update, { sessionId: outerSessionId, replaying, sink });
					}
					return;
				}

				if (kind === "agent_message_chunk" && typeof update.content?.text === "string") {
					sink.onTextDelta(update.content.text);
				} else if (kind === "agent_thought_chunk" && typeof update.content?.text === "string") {
					sink.onThinkingDelta(update.content.text);
				} else if (kind === "tool_call") {
					const id = String(update.toolCallId ?? "");
					if (id && !startedTools.has(id)) {
						startedTools.add(id);
						sink.onToolStart(id, extractAcpToolName(update), extractAcpToolArgs(update));
					}
				} else if (kind === "tool_call_update") {
					const id = String(update.toolCallId ?? "");
					if (id && !startedTools.has(id)) {
						startedTools.add(id);
						sink.onToolStart(id, extractAcpToolName(update), extractAcpToolArgs(update));
					} else if (id) {
						// ACP reports `tool_call` before the input finishes streaming (its
						// `rawInput` starts as `{}`) and resends the growing input in later
						// `tool_call_update` frames. Forward those so the UI card does not
						// stay stuck on the empty first snapshot.
						forwardToolArgs(outerSessionId, id, update, sink);
					}
					if (id && (update.status === "completed" || update.status === "failed") && !endedTools.has(id)) {
						endedTools.add(id);
						sink.onToolEnd(id, extractAcpToolOutput(update, this.name));
					} else if (id && !endedTools.has(id) && typeof sink.onToolUpdate === "function") {
						const partial = extractAcpToolOutput(update, this.name);
						if (partial.output) sink.onToolUpdate(id, partial.output);
					}
				} else if (kind === "usage_update") {
					// ACP `UsageUpdate` = { used, size, cost? }：size 是模型的上下文窗口，
					// used 是当前占用。窗口给底栏的分母，占用给分子（两者都只有引擎知道）。
					if (
						this.contextWindowTrusted &&
						typeof update.size === "number" &&
						Number.isFinite(update.size) &&
						update.size > 0
					) {
						contextWindow = update.size;
					}
					if (typeof update.used === "number" && Number.isFinite(update.used) && update.used >= 0) {
						contextUsed = update.used;
					}
					if (update.cost && typeof update.cost === "object") cost = update.cost as typeof cost;
				} else if (kind === "available_commands_update" && Array.isArray(update.availableCommands)) {
					this.nativeSlashCommands = update.availableCommands
						.filter((command: any) => typeof command?.name === "string" && command.name.trim())
						.map((command: any) => ({
							name: String(command.name),
							...(typeof command.description === "string" ? { description: command.description } : {}),
							...(command.input && typeof command.input === "object" ? { input: command.input } : {}),
						}));
					this.slashCommandsChanged = true;
				} else if (kind === "session_message") {
					sink.onSubagentMessage?.(subagentMessageFromUpdate(update, false));
				} else {
					this.onCustomUpdate(update, { sessionId: outerSessionId, replaying, sink });
				}
			},
			handleRequest,
		);
		run.connection = connection;

		try {
			const initResult = await connection.initialize(this.getInitializeOptions());
			await this.beforeSessionOpen(connection, initResult);
			const mcpServers = this.getMcpServers(cwd);
			const sessionParams = this.getSessionParams(cwd, mcpServers);
			const canLoadSession = initResult.agentCapabilities?.loadSession !== false;
			// A new engine session or a load both discard the host-side child state: the load
			// replays children parent-first, and a new session has none.
			sink.onSubagentReset?.();
			subagentSinks.clear();
			subagentInfo.clear();
			let sessionResult: Record<string, any>;
			if (this.sessionId && canLoadSession) {
				replaying = true;
				try {
					sessionResult = (await connection.request("session/load", {
						...sessionParams,
						sessionId: this.sessionId,
					})) ?? { sessionId: this.sessionId };
				} finally {
					replaying = false;
				}
			} else {
				sessionResult = (await connection.request("session/new", sessionParams)) ?? {};
			}
			run.sessionId = String(sessionResult.sessionId ?? run.sessionId);
			noteSession(run.sessionId);
			this.onSessionInitialized(initResult, sessionResult);
			await this.configureSession(connection, run.sessionId, initResult, sessionResult);

			let nextPromptContent: AcpContentBlock[] | null = content;
			let lastStopReason: string | undefined;
			while (nextPromptContent && !run.cancelled && !settled) {
				promptInFlight = true;
				let promptResult: AcpPromptResult;
				try {
					promptResult =
						(await connection.request<AcpPromptResult>(
							"session/prompt",
							{ sessionId: run.sessionId, prompt: nextPromptContent },
							0,
						)) ?? {};
				} finally {
					promptInFlight = false;
				}
				lastStopReason = promptResult.stopReason;
				usage = mergeAcpUsage(
					usage,
					parseAcpUsage(promptResult.usage, {
						contextWindow,
						contextUsed,
						cost,
						inputIncludesCache: this.acpUsageInputIncludesCache,
					}),
				);
				nextPromptContent = null;
				if (run.cancelled || promptResult.stopReason === "cancelled") break;
				if (pendingAsyncElicitations.size > 0) {
					const outcomes = await Promise.all(Array.from(pendingAsyncElicitations));
					const replies = outcomes.map((entry) => entry.replyText).filter((text): text is string => Boolean(text));
					if (replies.length > 0 && !run.cancelled) {
						nextPromptContent = [{ type: "text", text: replies.join("\n\n") }];
					}
				}
			}
			if (lastStopReason === "cancelled" && !run.cancelled) {
				finishTurn(new Error(`${this.name} turn cancelled`));
			} else {
				finishTurn();
			}
		} catch (error) {
			finishTurn(error instanceof Error ? error : new Error(String(error)));
		} finally {
			await this.stopRun(run);
			await this.afterRunCleanup().catch(() => undefined);
		}
	}

	/** Optional cleanup hook invoked after each `sendPrompt` run settles. */
	protected async afterRunCleanup(): Promise<void> {}

	private stopRun(run: ActiveAcpRun): Promise<void> {
		if (run.stopped) return run.stopped;
		run.stopped = (async () => {
			if (run.cancelled) {
				for (const entry of run.pendingApprovals.values()) entry.resolve("cancel");
				run.pendingApprovals.clear();
				await run.connection.settleRequests();
				if (run.sessionId) await run.connection.cancel(run.sessionId, this.cancelMode);
			}
			await run.connection.stop();
			await run.done;
		})();
		return run.stopped;
	}

	async abort(): Promise<void> {
		if (!this.active) return;
		this.active.cancelled = true;
		await this.stopRun(this.active);
	}

	async dispose(): Promise<void> {
		this.disposed = true;
		await this.abort();
	}
}
