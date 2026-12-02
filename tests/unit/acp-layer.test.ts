import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }));
vi.mock("node:child_process", async (importOriginal) => ({
	...(await importOriginal<typeof import("node:child_process")>()),
	spawn: spawnMock,
}));

import {
	AcpAgentDriver,
	AcpConnection,
	AcpRpcError,
	acpElicitationContent,
	buildAcpPromptContent,
	extractAcpToolArgs,
	extractAcpToolName,
	extractAcpToolOutput,
	formatAcpPermissionResponse,
	parseAcpUsage,
	questionsFromAcpElicitation,
	toAcpMcpServers,
	type AcpLaunchSpec,
	type AcpRequestContext,
	type AcpServerRequest,
	type AcpUpdateContext,
} from "../../server/universal/acp/index.js";
import type { AgentCapabilities, AgentEventSink, AgentSubagentSink } from "../../server/universal/driver-base.js";

function makeFakeChild(
	onMessage?: (message: any, child: ReturnType<typeof makeFakeChild>) => unknown | Promise<unknown>,
) {
	// `session/update` carries the session id the adapter opened; track it like the real CLI does.
	let activeSessionId = "sess-1";
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		kill: vi.fn(),
		messages: [] as any[],
		stop: vi.fn(async () => true),
		emitJson(payload: Record<string, unknown>) {
			child.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...payload })}\n`);
		},
		emitUpdate(update: Record<string, unknown>, sessionId = activeSessionId) {
			child.emitJson({ method: "session/update", params: { sessionId, update } });
		},
	});
	child.stdin.on("data", (chunk) => {
		for (const line of chunk.toString().split("\n")) {
			if (!line.trim()) continue;
			const message = JSON.parse(line);
			child.messages.push(message);
			if (onMessage) {
				void Promise.resolve(onMessage(message, child)).then((result) => {
					if (result && typeof result === "object" && typeof (result as any).sessionId === "string") {
						activeSessionId = (result as any).sessionId;
					}
					if (result !== undefined && message.id !== undefined && message.method !== undefined) {
						if (result && typeof result === "object" && "__rpcError" in (result as any)) {
							child.emitJson({ id: message.id, error: (result as any).__rpcError });
						} else {
							child.emitJson({ id: message.id, result });
						}
					}
				});
			}
		}
	});
	return child;
}

function makeSink(overrides: Partial<AgentEventSink> = {}) {
	return {
		onTextDelta: vi.fn(),
		onThinkingDelta: vi.fn(),
		onToolStart: vi.fn(),
		onToolUpdate: vi.fn(),
		onToolEnd: vi.fn(),
		onTurnComplete: vi.fn(),
		onError: vi.fn(),
		onAskUserQuestions: vi.fn(),
		onSessionStarted: vi.fn(),
		...overrides,
	};
}

function makeSubagentSink() {
	return {
		onState: vi.fn(),
		onTextDelta: vi.fn(),
		onThinkingDelta: vi.fn(),
		onToolStart: vi.fn(),
		onToolUpdate: vi.fn(),
		onToolEnd: vi.fn(),
		onMessage: vi.fn(),
		onSubagentSpawned: vi.fn(),
	} satisfies AgentSubagentSink;
}

class TestAcpDriver extends AcpAgentDriver {
	readonly id = "test-acp";
	readonly name = "TestACP";
	readonly capabilities: AgentCapabilities = {
		supportsModelSwitch: false,
		supportsThinkingLevels: false,
		supportsAskUser: true,
		nativeAskUser: true,
		mcpTransport: "http",
		systemPromptChannel: "turn-prefix",
	};
	customUpdates: Array<{ update: Record<string, any>; replaying: boolean }> = [];
	customRequestHandler?: (
		req: AcpServerRequest,
		ctx: AcpRequestContext,
	) => Promise<{ handled: true; result: unknown } | { handled: false }>;
	cancelModeOverride: "request" | "notification" = "request";

	protected override get cancelMode() {
		return this.cancelModeOverride;
	}

	protected override resolveLaunch(_cwd: string): AcpLaunchSpec {
		return { file: "test-acp-bin", args: ["acp", "--stdio"] };
	}

	protected override onCustomUpdate(update: Record<string, any>, ctx: AcpUpdateContext): void {
		this.customUpdates.push({ update, replaying: ctx.replaying });
	}

	protected override async onCustomRequest(request: AcpServerRequest, ctx: AcpRequestContext) {
		if (this.customRequestHandler) return this.customRequestHandler(request, ctx);
		return { handled: false as const };
	}
}

beforeEach(() => {
	spawnMock.mockReset();
});

describe("AcpConnection", () => {
	it("initializes, supports zero-timeout requests, and propagates AcpRpcError with code/data", async () => {
		const child = makeFakeChild((msg) => {
			if (msg.method === "initialize") {
				return { protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { name: "demo" } };
			}
			if (msg.method === "slow/op") {
				return new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 40));
			}
			if (msg.method === "fail/op") {
				return { __rpcError: { code: -32602, message: "Bad params", data: { field: "x" } } };
			}
			return undefined;
		});
		const conn = new AcpConnection(
			child as any,
			{ child: child as any, stop: child.stop },
			"Demo ACP",
			() => {},
			async () => ({}),
		);

		const init = await conn.initialize();
		expect(init.protocolVersion).toBe(1);
		expect(conn.initializeResult?.agentInfo?.name).toBe("demo");
		expect(child.messages.some((m) => m.method === "initialized" && m.id === undefined)).toBe(true);

		// timeoutMs = 0 must NOT immediately time out
		const slow = await conn.request("slow/op", {}, 0);
		expect(slow).toEqual({ ok: true });

		await expect(conn.request("fail/op", {})).rejects.toMatchObject({
			name: "AcpRpcError",
			message: "Bad params",
			code: -32602,
			data: { field: "x" },
		});

		await conn.stop();
		expect(conn.isClosed).toBe(true);
	});

	it("rejects mismatched protocolVersion on initialize", async () => {
		const child = makeFakeChild((msg) => {
			if (msg.method === "initialize") return { protocolVersion: 99 };
			return undefined;
		});
		const conn = new AcpConnection(
			child as any,
			{ child: child as any, stop: child.stop },
			"Demo ACP",
			() => {},
			async () => ({}),
		);
		await expect(conn.initialize()).rejects.toThrow("Unsupported Demo ACP protocol version: 99");
		await conn.stop();
	});

	it("includes stderr in closeError when child exits unexpectedly", async () => {
		const child = makeFakeChild();
		const conn = new AcpConnection(
			child as any,
			{ child: child as any, stop: child.stop },
			"Demo ACP",
			() => {},
			async () => ({}),
		);
		const pending = conn.request("session/new", {});
		child.stderr.write("fatal: auth token missing\n");
		child.emit("close", 1);
		await expect(pending).rejects.toThrow("Demo ACP exited before completion (1): fatal: auth token missing");
		expect(conn.closeError?.message).toContain("fatal: auth token missing");
	});

	it("supports notification mode for session/cancel without waiting for a response", async () => {
		const child = makeFakeChild();
		const conn = new AcpConnection(
			child as any,
			{ child: child as any, stop: child.stop },
			"Demo ACP",
			() => {},
			async () => ({}),
		);
		await conn.cancel("sess-42", "notification");
		expect(child.messages).toEqual([{ jsonrpc: "2.0", method: "session/cancel", params: { sessionId: "sess-42" } }]);
		await conn.stop();
	});
});

describe("ACP protocol helpers", () => {
	it("converts enabled MCP servers to ACP format", () => {
		const list = toAcpMcpServers({
			pi_host: { type: "http", url: "http://127.0.0.1:9999/mcp", headers: { Authorization: "Bearer tok" } },
			local_fs: { command: "npx", args: ["-y", "mcp-fs"], env: { ROOT: "/tmp" } },
		});
		expect(list).toEqual([
			{
				name: "pi_host",
				type: "http",
				url: "http://127.0.0.1:9999/mcp",
				headers: [{ name: "Authorization", value: "Bearer tok" }],
			},
			{
				name: "local_fs",
				command: "npx",
				args: ["-y", "mcp-fs"],
				env: [{ name: "ROOT", value: "/tmp" }],
			},
		]);
	});

	it("builds prompt content with first-turn appendix, inline image, and file reference", () => {
		const blocks = buildAcpPromptContent(
			"inspect this",
			[{ path: "", imageData: "data:image/png;base64,aGVsbG8=" }, { path: "src/app.ts" }],
			{ systemPromptAppendix: "System rules", hasExistingSession: false, driverLabel: "Test" },
		);
		expect(blocks).toEqual([
			{ type: "text", text: 'System rules\n\ninspect this\nFile reference: "src/app.ts"' },
			{ type: "image", data: "aGVsbG8=", mimeType: "image/png" },
		]);

		const resumed = buildAcpPromptContent("next", undefined, {
			systemPromptAppendix: "System rules",
			hasExistingSession: true,
		});
		expect(resumed).toEqual([{ type: "text", text: "next" }]);
	});

	it("maps enum, multi-select, and freeform elicitation schemas both ways", () => {
		const schema = {
			type: "object",
			properties: {
				mode: {
					type: "string",
					title: "Mode",
					description: "Pick one",
					enum: ["fast", "safe"],
					enumNames: ["Fast", "Safe"],
				},
				tags: {
					type: "array",
					title: "Tags",
					items: { type: "string", enum: ["a", "b"] },
				},
				note: {
					type: "string",
					title: "Extra note",
				},
			},
		};
		const questions = questionsFromAcpElicitation(schema);
		expect(questions).toEqual([
			{ id: "mode", question: "Mode", detail: "Pick one", options: [{ label: "Fast" }, { label: "Safe" }] },
			{ id: "tags", question: "Tags", options: [{ label: "a" }, { label: "b" }], multiSelect: true },
			{ id: "note", question: "Extra note", options: [] },
		]);

		const content = acpElicitationContent(questions, schema, [
			{ id: "mode", selected: ["Safe"] },
			{ id: "tags", selected: ["a", "b"] },
			{ id: "note", selected: [], custom: "ship it" },
		]);
		expect(content).toEqual({ mode: "safe", tags: ["a", "b"], note: "ship it" });
	});

	it("maps Codex user_note companion fields and synthetic None-of-the-above option", () => {
		const codexSchema = {
			type: "object",
			required: ["q0"],
			properties: {
				q0: {
					type: "string",
					title: "What should we work on?",
					description: "Task",
					_meta: { codex: { isOther: true, isSecret: false } },
					oneOf: [
						{ const: "Fix bug", title: "Fix bug", description: "Debug an issue" },
						{ const: "Add feature", title: "Add feature" },
						{
							const: "None of the above",
							title: "None of the above",
							description: "Provide a different answer in the note field.",
						},
					],
				},
				q0_note: {
					type: "string",
					title: "Additional answer or note",
					_meta: { codex: { questionId: "q0", role: "user_note", isSecret: false } },
				},
			},
		};
		const questions = questionsFromAcpElicitation(codexSchema);
		expect(questions).toEqual([
			{
				id: "q0",
				question: "What should we work on?",
				detail: "Task",
				options: [{ label: "Fix bug", description: "Debug an issue" }, { label: "Add feature" }],
			},
		]);

		// Selected option + custom note writes to q0 and q0_note
		expect(
			acpElicitationContent(questions, codexSchema, [{ id: "q0", selected: ["Fix bug"], custom: "in login" }]),
		).toEqual({
			q0: "Fix bug",
			q0_note: "in login",
		});

		// Freeform-only answer maps to synthetic "None of the above" + q0_note
		expect(acpElicitationContent(questions, codexSchema, [{ id: "q0", selected: [], custom: "Refactor CSS" }])).toEqual(
			{
				q0: "None of the above",
				q0_note: "Refactor CSS",
			},
		);
	});

	it("maps Claude AskUserQuestion single-question message, multi-select anyOf, preview metadata, and _custom companion fields", () => {
		const singleSchema = {
			type: "object",
			properties: {
				question_0: {
					type: "string",
					title: "Layout",
					oneOf: [
						{
							const: "Sidebar",
							title: "Sidebar",
							description: "Left nav",
							_meta: { "_claude/askUserQuestionOption": { preview: "[Nav] | [Body]" } },
						},
						{ const: "Tabs", title: "Tabs" },
					],
				},
				question_0_custom: { type: "string", title: "Other" },
			},
		};
		const singleQuestions = questionsFromAcpElicitation(singleSchema, "Which layout do you prefer?");
		expect(singleQuestions).toEqual([
			{
				id: "question_0",
				header: "Layout",
				question: "Which layout do you prefer?",
				options: [{ label: "Sidebar", description: "Left nav", preview: "[Nav] | [Body]" }, { label: "Tabs" }],
			},
		]);
		expect(
			acpElicitationContent(singleQuestions, singleSchema, [
				{ id: "question_0", selected: ["Sidebar"], custom: "collapsible" },
			]),
		).toEqual({
			question_0: "Sidebar",
			question_0_custom: "collapsible",
		});

		const multiSchema = {
			type: "object",
			properties: {
				question_0: {
					type: "array",
					title: "Features",
					description: "Select features to include",
					items: {
						anyOf: [
							{ const: "Auth", title: "Auth", description: "OAuth2" },
							{ const: "Search", title: "Search" },
						],
					},
				},
				question_0_custom: { type: "string", title: "Other" },
				question_1: {
					type: "string",
					title: "Runtime",
					description: "Pick target runtime",
					oneOf: [
						{ const: "Node", title: "Node" },
						{ const: "Bun", title: "Bun" },
					],
				},
				question_1_custom: { type: "string", title: "Other" },
			},
		};
		const multiQuestions = questionsFromAcpElicitation(multiSchema, "Please answer the following questions.");
		expect(multiQuestions).toEqual([
			{
				id: "question_0",
				header: "Features",
				question: "Select features to include",
				options: [{ label: "Auth", description: "OAuth2" }, { label: "Search" }],
				multiSelect: true,
			},
			{
				id: "question_1",
				header: "Runtime",
				question: "Pick target runtime",
				options: [{ label: "Node" }, { label: "Bun" }],
			},
		]);
		expect(
			acpElicitationContent(multiQuestions, multiSchema, [
				{ id: "question_0", selected: ["Auth", "Search"], custom: "Audit log" },
				{ id: "question_1", selected: [], custom: "Deno" },
			]),
		).toEqual({
			question_0: ["Auth", "Search"],
			question_0_custom: "Audit log",
			question_1_custom: "Deno",
		});
	});

	it("extracts tool metadata, diff content, usage, and permission outcomes", () => {
		expect(extractAcpToolName({ title: "Edit file" })).toBe("Edit file");
		expect(extractAcpToolArgs({ rawInput: { path: "a.ts" } })).toEqual({ path: "a.ts" });
		expect(
			extractAcpToolOutput({
				status: "completed",
				content: [{ type: "diff", path: "a.ts", newText: "+line" }],
			}),
		).toEqual({ output: "[diff a.ts]\n+line" });
		expect(
			parseAcpUsage(
				{ inputTokens: 100, cachedReadTokens: 30, outputTokens: 25, totalTokens: 125 },
				{ contextWindow: 64_000, contextUsed: 4_200 },
			),
		).toEqual({
			inputTokens: 70,
			cacheReadTokens: 30,
			outputTokens: 25,
			contextTokens: 4_200,
			contextWindow: 64_000,
		});
		// 适配器已自己扣过缓存的（claude / codex）不再重复减
		expect(
			parseAcpUsage({ inputTokens: 100, cachedReadTokens: 30, outputTokens: 25 }, { inputIncludesCache: false })
				?.inputTokens,
		).toBe(100);
		// 没有 usage_update.used 时退回回合累加值（旧行为，保底不丢数）
		expect(
			parseAcpUsage({ inputTokens: 100, cachedReadTokens: 30, outputTokens: 25, totalTokens: 125 })?.contextTokens,
		).toBe(125);
		const params = {
			options: [
				{ optionId: "allow-1", kind: "allow_once" },
				{ optionId: "deny-1", kind: "reject_once" },
			],
		};
		expect(formatAcpPermissionResponse(params, "approve")).toEqual({
			outcome: { outcome: "selected", optionId: "allow-1" },
		});
		expect(formatAcpPermissionResponse(params, "deny")).toEqual({
			outcome: { outcome: "selected", optionId: "deny-1" },
		});
		expect(formatAcpPermissionResponse(params, "cancel")).toEqual({
			outcome: { outcome: "cancelled" },
		});
	});
});

describe("AcpAgentDriver", () => {
	it("bridges session/request_permission to host approvals, streams tool updates, and exposes slash commands", async () => {
		let pendingPromptId: number | undefined;
		const child = makeFakeChild((msg) => {
			if (msg.method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
			if (msg.method === "session/new") return { sessionId: "acp-1" };
			if (msg.method === "session/prompt") {
				pendingPromptId = msg.id;
				child.emitUpdate({
					sessionUpdate: "available_commands_update",
					availableCommands: [{ name: "compact", description: "Compact context" }],
				});
				child.emitUpdate({
					sessionUpdate: "tool_call",
					toolCallId: "t1",
					title: "bash",
					rawInput: { command: "ls" },
					status: "in_progress",
				});
				child.emitUpdate({
					sessionUpdate: "tool_call_update",
					toolCallId: "t1",
					status: "in_progress",
					content: [{ type: "text", text: "partial output" }],
				});
				child.emitJson({
					id: "perm-req-1",
					method: "session/request_permission",
					params: {
						sessionId: "acp-1",
						toolCall: { toolCallId: "t1", name: "bash", rawInput: { command: "rm -rf tmp" } },
						options: [
							{ optionId: "opt-allow", kind: "allow_once", name: "Allow once" },
							{ optionId: "opt-deny", kind: "reject_once", name: "Reject" },
						],
					},
				});
				return undefined;
			}
			return undefined;
		});
		spawnMock.mockReturnValueOnce(child);

		let approvalId = "";
		const sink = makeSink({
			supportsApproval: true,
			onApprovalRequest: vi.fn((reqId) => {
				approvalId = reqId;
			}),
		});
		const driver = new TestAcpDriver(process.cwd());
		const done = driver.sendPrompt("run", undefined, sink as unknown as AgentEventSink);

		await vi.waitFor(() => expect(approvalId).not.toBe(""));
		expect(sink.onToolUpdate).toHaveBeenCalledWith("t1", "partial output");
		expect(await driver.respondApproval(approvalId, "approve")).toBe(true);

		await vi.waitFor(() =>
			expect(child.messages.find((m) => m.id === "perm-req-1")?.result).toEqual({
				outcome: { outcome: "selected", optionId: "opt-allow" },
			}),
		);

		child.emitUpdate({
			sessionUpdate: "tool_call_update",
			toolCallId: "t1",
			status: "completed",
			content: [{ type: "text", text: "final output" }],
		});
		child.emitUpdate({ sessionUpdate: "custom_vendor_event", payload: 123 });
		child.emitJson({
			id: pendingPromptId,
			result: { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 5 } },
		});
		await done;

		expect(sink.onToolEnd).toHaveBeenCalledWith("t1", { output: "final output" });
		expect(driver.customUpdates).toEqual([
			{ update: { sessionUpdate: "custom_vendor_event", payload: 123 }, replaying: false },
		]);
		expect(driver.consumeSlashCommandsChanged()).toBe(true);
		expect(driver.consumeSlashCommandsChanged()).toBe(false);
		expect(driver.handlesNativeSlashCommand("/compact")).toBe(true);
		expect(await driver.getSlashCommands()).toEqual([
			{ name: "compact", description: "Compact context", source: "builtin" },
		]);
	});

	it("falls back to session/new when agentCapabilities.loadSession is false and routes custom requests", async () => {
		const child = makeFakeChild((msg) => {
			if (msg.method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: false } };
			if (msg.method === "session/new") return { sessionId: "fresh-1" };
			if (msg.method === "session/prompt") {
				child.emitJson({ id: "custom-1", method: "fs/read_text_file", params: { path: "README.md" } });
				child.emitJson({ id: "unknown-1", method: "unknown/method", params: {} });
				return new Promise((resolve) =>
					setTimeout(() => resolve({ stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }), 30),
				);
			}
			return undefined;
		});
		spawnMock.mockReturnValueOnce(child);

		const driver = new TestAcpDriver(process.cwd());
		driver.customRequestHandler = async (req) => {
			if (req.method === "fs/read_text_file") return { handled: true, result: { content: "hello" } };
			return { handled: false };
		};
		await driver.resumeSession("stale-session");
		const sink = makeSink();
		await driver.sendPrompt("hi", undefined, sink as unknown as AgentEventSink);

		expect(child.messages.some((m) => m.method === "session/load")).toBe(false);
		expect(child.messages.some((m) => m.method === "session/new")).toBe(true);
		expect(child.messages.find((m) => m.id === "custom-1")?.result).toEqual({ content: "hello" });
		expect(child.messages.find((m) => m.id === "unknown-1")?.error).toMatchObject({ code: -32601 });
		expect(driver.getActiveSessionId()).toBe("fresh-1");
	});

	it("把 usage_update 的 used/size 当成上下文占用与窗口回给底座", async () => {
		let pendingPromptId: number | undefined;
		const child = makeFakeChild((msg) => {
			if (msg.method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
			if (msg.method === "session/new") return { sessionId: "acp-ctx" };
			if (msg.method === "session/prompt") {
				pendingPromptId = msg.id;
				child.emitUpdate({ sessionUpdate: "usage_update", used: 41_000, size: 200_000 });
				child.emitUpdate({ sessionUpdate: "usage_update", used: 52_500, size: 200_000 });
				return undefined;
			}
			return undefined;
		});
		spawnMock.mockReturnValueOnce(child);

		const sink = makeSink();
		const driver = new TestAcpDriver(process.cwd());
		const done = driver.sendPrompt("run", undefined, sink as unknown as AgentEventSink);
		await vi.waitFor(() => expect(pendingPromptId).toBeDefined());
		// 回合累加值是各轮之和（1000+200），不能当占用：占用只能是最后一条 usage_update.used。
		child.emitJson({
			id: pendingPromptId,
			result: { stopReason: "end_turn", usage: { inputTokens: 1000, outputTokens: 200, totalTokens: 1200 } },
		});
		await done;

		const meta = (sink.onTurnComplete as ReturnType<typeof vi.fn>).mock.calls[0][0];
		expect(meta.usage.contextTokens).toBe(52_500);
		expect(meta.usage.contextWindow).toBe(200_000);
	});

	it("forks natively when sessionCapabilities.fork is advertised and returns empty string otherwise", async () => {
		const supportedChild = makeFakeChild((msg) => {
			if (msg.method === "initialize") {
				return { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { fork: {} } } };
			}
			if (msg.method === "session/fork") {
				return { sessionId: `${msg.params.sessionId}-forked` };
			}
			return undefined;
		});
		const unsupportedChild = makeFakeChild((msg) => {
			if (msg.method === "initialize") {
				return { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {}, load: {} } } };
			}
			return undefined;
		});
		spawnMock.mockReturnValueOnce(supportedChild).mockReturnValueOnce(unsupportedChild);

		const driver = new TestAcpDriver(process.cwd());
		expect(await driver.forkSession("sess-1")).toBe("sess-1-forked");
		expect(supportedChild.messages.some((m) => m.method === "session/fork")).toBe(true);

		expect(await driver.forkSession("sess-1")).toBe("");
		expect(unsupportedChild.messages.some((m) => m.method === "session/fork")).toBe(false);
	});

	it("routes native subagent traffic to the child sink, including a nested grandchild", async () => {
		let pendingPromptId: number | undefined;
		const child = makeFakeChild((msg) => {
			if (msg.method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
			if (msg.method === "session/new") return { sessionId: "root-1" };
			if (msg.method === "session/prompt") {
				pendingPromptId = msg.id;
				child.emitUpdate(
					{
						sessionUpdate: "subagent_update",
						sessionId: "child-1",
						title: "Explore",
						description: "explore",
						state: { state: "running" },
					},
					"root-1",
				);
				child.emitUpdate(
					{
						sessionUpdate: "session_message",
						messageId: "launch-1",
						senderSessionId: "root-1",
						recipientSessionId: "child-1",
						content: [{ type: "text", text: "do it" }],
					},
					"root-1",
				);
				child.emitUpdate(
					{
						sessionUpdate: "session_message",
						messageId: "launch-1",
						senderSessionId: "root-1",
						recipientSessionId: "child-1",
						content: [{ type: "text", text: "do it" }],
					},
					"child-1",
				);
				child.emitUpdate(
					{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "child text" } },
					"child-1",
				);
				child.emitUpdate(
					{
						sessionUpdate: "tool_call",
						toolCallId: "ct-1",
						title: "bash",
						rawInput: { command: "ls" },
						status: "in_progress",
					},
					"child-1",
				);
				child.emitUpdate(
					{
						sessionUpdate: "tool_call_update",
						toolCallId: "ct-1",
						status: "completed",
						content: [{ type: "text", text: "ok" }],
					},
					"child-1",
				);
				child.emitUpdate(
					{
						sessionUpdate: "subagent_update",
						sessionId: "grand-1",
						title: "Grand",
						description: "test",
						state: { state: "running" },
					},
					"child-1",
				);
				child.emitUpdate(
					{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "grand text" } },
					"grand-1",
				);
				child.emitUpdate(
					{
						sessionUpdate: "subagent_update",
						sessionId: "child-1",
						state: { state: "idle", stopReason: "end_turn" },
					},
					"root-1",
				);
				child.emitUpdate(
					{
						sessionUpdate: "session_message",
						messageId: "reply-1",
						senderSessionId: "child-1",
						recipientSessionId: "root-1",
						content: [{ type: "text", text: "done" }],
					},
					"root-1",
				);
				return undefined;
			}
			return undefined;
		});
		spawnMock.mockReturnValueOnce(child);

		const childSink = makeSubagentSink();
		const grandSink = makeSubagentSink();
		childSink.onSubagentSpawned.mockReturnValue(grandSink);
		const onSubagentSpawned = vi.fn().mockReturnValue(childSink);
		const onSubagentMessage = vi.fn();
		const onSubagentReset = vi.fn();
		const sink = makeSink({
			onSubagentSpawned,
			onSubagentMessage,
			onSubagentReset,
		} as Partial<AgentEventSink>);

		const driver = new TestAcpDriver(process.cwd());
		const done = driver.sendPrompt("run", undefined, sink as unknown as AgentEventSink);
		await vi.waitFor(() => expect(pendingPromptId).toBeDefined());
		child.emitJson({ id: pendingPromptId, result: { stopReason: "end_turn" } });
		await done;

		expect(onSubagentReset).toHaveBeenCalled();
		expect(onSubagentSpawned).toHaveBeenCalledWith(
			expect.objectContaining({ sessionId: "child-1", parentSessionId: "root-1", title: "Explore" }),
		);
		expect(childSink.onMessage).toHaveBeenCalledWith(
			expect.objectContaining({ senderSessionId: "root-1", recipientSessionId: "child-1" }),
		);
		expect(childSink.onTextDelta).toHaveBeenCalledWith("child text");
		expect(childSink.onToolStart).toHaveBeenCalledWith("ct-1", "bash", { command: "ls" });
		expect(childSink.onToolEnd).toHaveBeenCalledWith("ct-1", { output: "ok" });
		expect(childSink.onState).toHaveBeenCalledWith(
			expect.objectContaining({ state: { state: "idle", stopReason: "end_turn" } }),
		);
		expect(childSink.onSubagentSpawned).toHaveBeenCalledWith(
			expect.objectContaining({ sessionId: "grand-1", parentSessionId: "child-1" }),
		);
		expect(grandSink.onTextDelta).toHaveBeenCalledWith("grand text");
		// 子会话的文本/工具不能落到主会话；主会话只收到两条 session_message 视图。
		expect(sink.onTextDelta).not.toHaveBeenCalled();
		expect(sink.onToolStart).not.toHaveBeenCalled();
		expect(onSubagentMessage).toHaveBeenCalledTimes(2);
	});

	it("rebuilds replayed child history without replaying the root transcript", async () => {
		const childSink = makeSubagentSink();
		const onSubagentSpawned = vi.fn().mockReturnValue(childSink);
		const onSubagentReset = vi.fn();
		const sink = makeSink({ onSubagentSpawned, onSubagentReset } as Partial<AgentEventSink>);
		const child = makeFakeChild((msg) => {
			if (msg.method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
			if (msg.method === "session/load") {
				child.emitUpdate(
					{
						sessionUpdate: "subagent_update",
						sessionId: "child-1",
						title: "Replayed",
						description: "explore",
						state: { state: "running" },
					},
					"root-1",
				);
				child.emitUpdate(
					{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "replayed root" } },
					"root-1",
				);
				child.emitUpdate(
					{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "replayed child" } },
					"child-1",
				);
				return { sessionId: "root-1" };
			}
			if (msg.method === "session/prompt") return { stopReason: "end_turn" };
			return undefined;
		});
		spawnMock.mockReturnValueOnce(child);

		const driver = new TestAcpDriver(process.cwd());
		await driver.resumeSession("root-1");
		await driver.sendPrompt("run", undefined, sink as unknown as AgentEventSink);

		expect(onSubagentReset).toHaveBeenCalled();
		expect(childSink.onTextDelta).toHaveBeenCalledWith("replayed child");
		// 主会话自己的历史已经在 keel 自己的转录里，重放不能再来一遍。
		expect(sink.onTextDelta).not.toHaveBeenCalled();
		expect(driver.customUpdates.some((entry) => entry.replaying)).toBe(true);
	});
});
