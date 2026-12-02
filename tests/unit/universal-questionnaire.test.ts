import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClientStateStore } from "../../server/client-state.js";
import { commitSettingsPatch } from "../../server/settings-commit.js";
import type { ServerMessage } from "../../server/protocol.js";
import {
	BaseAgentDriver,
	type AgentCapabilities,
	type AgentEventSink,
	type InternalMcpEndpoint,
} from "../../server/universal/driver-base.js";
import { internalMcpRegistry } from "../../server/universal/internal-mcp.js";
import { UniversalSession } from "../../server/universal/universal-session.js";
import { UniversalSessionStore } from "../../server/universal/session-store.js";

const questions = [
	{
		id: "scope",
		question: "选择范围？",
		options: [
			{ label: "最小实现", description: "只做主链路" },
			{ label: "完整实现", description: "包含全部引擎" },
		],
	},
];

function deferred(): { promise: Promise<void>; resolve: () => void } {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

class QuestionProbeDriver extends BaseAgentDriver {
	readonly id = "probe";
	readonly name = "Question probe";
	readonly capabilities: AgentCapabilities = { mcpTransport: "http" };
	listed: string[] = [];
	result: { output?: string; error?: string } | null = null;
	readonly questionStarted = deferred();
	private token: string | undefined;

	constructor(cwd: string) {
		super(cwd);
	}
	async createSession(): Promise<string> {
		return "probe-session";
	}
	async resumeSession(): Promise<void> {}
	override setInternalMcp(endpoint: InternalMcpEndpoint | null): void {
		this.token = endpoint?.token;
	}
	override async sendPrompt(_prompt: string, _attachments: undefined, sink: AgentEventSink): Promise<void> {
		const ctx = internalMcpRegistry.getContext(this.token);
		if (!ctx) throw new Error("Missing internal MCP context");
		this.listed = ctx.listTools().map((tool) => tool.name);
		const tool = ctx.listTools().find((item) => item.name === "ask_user_question");
		if (tool) {
			this.questionStarted.resolve();
			this.result = await tool.execute({ questions }, ctx.signal);
		}
		sink.onTextDelta("done");
		sink.onTurnComplete();
	}
	async abort(): Promise<void> {}
	dispose(): void {}
}

class NativeQuestionProbeDriver extends QuestionProbeDriver {
	readonly capabilities: AgentCapabilities = { mcpTransport: "http", nativeAskUser: true };
	listed: string[] = [];
	override setInternalMcp(endpoint: InternalMcpEndpoint | null): void {
		const context = internalMcpRegistry.getContext(endpoint?.token);
		this.listed = context?.listTools().map((tool) => tool.name) ?? [];
	}
	override async sendPrompt(_prompt: string, _attachments: undefined, sink: AgentEventSink): Promise<void> {
		this.result = { output: JSON.stringify(await sink.onAskUserQuestions!(questions, new AbortController().signal)) };
		sink.onTurnComplete();
	}
}

describe("Universal 引擎问卷", () => {
	let dir: string;
	let stateStore: ClientStateStore;
	let sent: ServerMessage[];
	let session: UniversalSession | null;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "keel-universal-question-"));
		stateStore = new ClientStateStore(join(dir, "client-state.json"));
		sent = [];
		session = null;
	});

	afterEach(() => {
		session?.dispose();
		rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
	});

	function makeSession(driver: BaseAgentDriver, engine = "claude"): UniversalSession {
		session = new UniversalSession({
			clientId: "client-question",
			cwd: dir,
			dataDir: dir,
			agentDir: dir,
			send: (message) => sent.push(message),
			store: new UniversalSessionStore(dir, engine),
			stateStore,
			driver,
			driverFactory: () => driver,
			engine,
			internalMcpUrl: () => "http://127.0.0.1/__pi/internal-mcp",
		});
		return session;
	}

	it.each(["claude", "codex", "agy", "durable"] as const)(
		"%s 通过 internal MCP 完成提问、回答与重连恢复",
		async (engine) => {
			const driver = new QuestionProbeDriver(dir);
			const chat = makeSession(driver, engine);
			await chat.newChat();
			const turn = chat.prompt("请先确认范围");
			await driver.questionStarted.promise;
			const frame = sent.find(
				(message): message is Extract<ServerMessage, { type: "question_pending" }> =>
					message.type === "question_pending",
			)!;
			expect(driver.listed).toContain("ask_user_question");
			expect(frame.questions).toEqual(questions);
			expect(sent.some((message) => message.type === "question_queue")).toBe(true);
			const restoredPending: ServerMessage[] = [];
			chat.attachSink((message) => restoredPending.push(message));
			expect(
				restoredPending.some(
					(message) => message.type === "snapshot" && message.state.pendingQuestion?.id === frame.id,
				),
			).toBe(true);

			expect(chat.resolveQuestion(frame.id, [{ id: "scope", selected: ["完整实现"], custom: "含测试" }])).toBe(true);
			await turn;
			expect(driver.result?.output).toContain("scope: 完整实现 (wrote: 含测试)");
			expect(sent.some((message) => message.type === "question_retracted" && message.id === frame.id)).toBe(true);
			expect(chat.resolveQuestion(frame.id, [], true)).toBe(false);

			const restored: ServerMessage[] = [];
			chat.attachSink((message) => restored.push(message));
			expect(restored.some((message) => message.type === "snapshot" && message.state.pendingQuestion === null)).toBe(
				true,
			);
		},
	);

	it.each(["claude", "codex", "agy"] as const)(
		"%s 原生问卷复用统一 UI，且 internal MCP 不重复声明工具",
		async (engine) => {
			const driver = new NativeQuestionProbeDriver(dir);
			const chat = makeSession(driver, engine);
			await chat.newChat();
			const turn = chat.prompt("native question");
			await vi.waitFor(() => expect(sent.some((message) => message.type === "question_pending")).toBe(true));
			const frame = sent.find(
				(message): message is Extract<ServerMessage, { type: "question_pending" }> =>
					message.type === "question_pending",
			)!;
			expect(driver.listed).not.toContain("ask_user_question");
			expect(chat.resolveQuestion(frame.id, [{ id: "scope", selected: ["完整实现"] }])).toBe(true);
			await turn;
			expect(driver.result?.output).toContain("完整实现");
		},
	);

	it("关闭问卷后工具不可见", async () => {
		commitSettingsPatch(
			stateStore,
			"client-question",
			{ questionnaireEnabled: false, questionTimeoutSeconds: 0, internalMcpEnabled: true },
			{ engine: "claude" },
		);
		expect(stateStore.getSettingsSnapshot("client-question").questionnaireEnabled).toBe(false);
		const chat = makeSession(new QuestionProbeDriver(dir));
		await chat.newChat();
		const tools = (
			chat as unknown as { buildInternalMcpTools: (id: string) => Array<{ name: string }> }
		).buildInternalMcpTools(chat.activeConversationId());
		expect(tools.map((tool) => tool.name)).toContain("browser_page");
		expect(tools.map((tool) => tool.name)).not.toContain("ask_user_question");
	});

	it("停止会结算已挂起提问，不留下等待", async () => {
		stateStore.saveSettings("client-question", {
			questionnaireEnabled: true,
			questionTimeoutSeconds: 0,
			internalMcpEnabled: true,
		});
		const driver = new QuestionProbeDriver(dir);
		const chat = makeSession(driver, "codex");
		await chat.newChat();
		const turn = chat.prompt("ask");
		await driver.questionStarted.promise;
		const frame = sent.find(
			(message): message is Extract<ServerMessage, { type: "question_pending" }> => message.type === "question_pending",
		)!;
		await chat.abort();
		await turn;
		expect(driver.result?.error).toContain("提问已中止");
		expect(sent.some((message) => message.type === "question_retracted" && message.id === frame.id)).toBe(true);
	});
});
