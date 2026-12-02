import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { spawnMock, resolveAcpLaunchMock } = vi.hoisted(() => ({
	spawnMock: vi.fn(),
	resolveAcpLaunchMock: vi.fn(),
}));

vi.mock("node:child_process", async (importOriginal) => ({
	...(await importOriginal<typeof import("node:child_process")>()),
	spawn: spawnMock,
}));

vi.mock("../../server/universal/acp/launch.js", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../server/universal/acp/launch.js")>()),
	resolveAcpAdapterLaunch: resolveAcpLaunchMock,
	ensureAcpAdapterLaunch: vi.fn(async (opts: any) => resolveAcpLaunchMock(opts)),
}));

import { ClaudeAcpDriver } from "../../server/universal/drivers/claude-acp-driver.js";
import { CodexAcpDriver } from "../../server/universal/drivers/codex-acp-driver.js";
import { startModelRewriteProxy } from "../../server/universal/acp/model-rewrite-proxy.js";
import type { AgentEventSink } from "../../server/universal/driver-base.js";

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

function makeFakeAcpChild(respond: (message: any, child: any) => unknown) {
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
		emitUpdate(update: Record<string, unknown>, sessionId = "acp-session-1") {
			child.emitJson({ method: "session/update", params: { sessionId, update } });
		},
	});
	child.stdin.on("data", (chunk) => {
		for (const line of chunk.toString().split("\n")) {
			if (!line.trim()) continue;
			const message = JSON.parse(line);
			child.messages.push(message);
			if (message.id !== undefined && message.method !== undefined) {
				const out = respond(message, child);
				if (out === undefined) continue;
				if (out && typeof out === "object" && "__rpcError" in (out as any)) {
					child.emitJson({ id: message.id, error: (out as any).__rpcError });
				} else {
					child.emitJson({ id: message.id, result: out });
				}
			}
		}
	});
	return child;
}

beforeEach(() => {
	spawnMock.mockReset();
	resolveAcpLaunchMock.mockReset();
});

describe("ClaudeAcpDriver", () => {
	it("launches Claude ACP adapter, configures model/mode/effort, streams events, and returns usage", async () => {
		resolveAcpLaunchMock.mockReturnValue({ file: "node", args: ["/bin/claude-agent-acp"] });
		const child = makeFakeAcpChild((msg, c) => {
			if (msg.method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
			if (msg.method === "session/new") return { sessionId: "claude-acp-1" };
			if (msg.method === "session/set_model") return {};
			if (msg.method === "session/set_mode") return {};
			if (msg.method === "session/set_config_option") {
				return { __rpcError: { code: -32601, message: "Method not found" } };
			}
			if (msg.method === "session/prompt") {
				c.emitUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "plan" } }, "claude-acp-1");
				c.emitUpdate(
					{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "hello" } },
					"claude-acp-1",
				);
				// 引擎报的是会话累计成本（CLI 的 total_cost_usd），宿主取差分
				c.emitUpdate(
					{ sessionUpdate: "usage_update", size: 200_000, cost: { amount: 0.75, currency: "USD" } },
					"claude-acp-1",
				);
				return {
					stopReason: "end_turn",
					usage: { inputTokens: 80, cachedReadTokens: 20, outputTokens: 15, totalTokens: 95 },
				};
			}
			return {};
		});
		spawnMock.mockReturnValueOnce(child);

		const driver = new ClaudeAcpDriver(process.cwd(), { acpExecutablePath: "claude-agent-acp" });
		await driver.setModel("claude-code/sonnet");
		driver.setThinkingLevel("high");
		const sink = makeSink();

		await driver.sendPrompt("hi claude", undefined, sink as unknown as AgentEventSink);

		expect(driver.id).toBe("claude-code");
		expect(driver.capabilities.nativeAskUser).toBe(true);
		expect(driver.capabilities.supportsSubagents).toBe(true);
		expect(child.messages.find((m) => m.method === "initialize")?.params?.clientCapabilities).toMatchObject({
			subagents: {},
		});
		expect(spawnMock.mock.calls[0]?.[0]).toBe("node");
		expect(spawnMock.mock.calls[0]?.[1]).toEqual(["/bin/claude-agent-acp"]);
		expect(spawnMock.mock.calls[0]?.[2]?.env?.ANTHROPIC_MODEL).toBe("sonnet");
		expect(child.messages.find((m) => m.method === "session/set_model")?.params).toEqual({
			sessionId: "claude-acp-1",
			modelId: "sonnet",
		});
		expect(child.messages.some((m) => m.method === "session/set_mode")).toBe(true);
		expect(sink.onSessionStarted).toHaveBeenCalledWith("claude-acp-1");
		expect(sink.onThinkingDelta).toHaveBeenCalledWith("plan");
		expect(sink.onTextDelta).toHaveBeenCalledWith("hello");
		expect(sink.onTurnComplete).toHaveBeenCalledWith({
			model: "sonnet",
			usage: {
				// Anthropic 的 input_tokens 不含缓存计数：80 已是净输入，不能再减 cached(20)
				inputTokens: 80,
				cacheReadTokens: 20,
				outputTokens: 15,
				costUSD: 0.75,
				costBasis: "cumulative",
				contextTokens: 95,
				contextWindow: 200_000,
			},
		});
		const initCall = child.messages.find((m) => m.method === "initialize");
		expect(initCall?.params?.clientCapabilities?.elicitation?.form).toEqual({});
	});

	it("外部服务商模型不把 usage_update.size 当窗口（适配器对未知 id 只报 1M 兜底）", async () => {
		resolveAcpLaunchMock.mockReturnValue({ file: "node", args: ["/bin/claude-agent-acp"] });
		const child = makeFakeAcpChild((msg, c) => {
			if (msg.method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
			if (msg.method === "session/new") return { sessionId: "claude-acp-ext" };
			if (msg.method === "session/prompt") {
				// 实测 auto/deepseek-v4.1-flash 经网关：used 是真占用，size 是适配器的 1M 猜测值
				c.emitUpdate({ sessionUpdate: "usage_update", used: 12_913, size: 1_000_000 }, "claude-acp-ext");
				return {
					stopReason: "end_turn",
					usage: { inputTokens: 12_142, cachedReadTokens: 768, outputTokens: 3, totalTokens: 12_913 },
				};
			}
			return {};
		});
		spawnMock.mockReturnValueOnce(child);

		const driver = new ClaudeAcpDriver(process.cwd(), { acpExecutablePath: "claude-agent-acp" });
		await driver.setModel("magpie/auto/deepseek-v4.1-flash");
		const sink = makeSink();
		await driver.sendPrompt("hi", undefined, sink as unknown as AgentEventSink);

		const meta = (sink.onTurnComplete as ReturnType<typeof vi.fn>).mock.calls[0][0];
		expect(meta.usage.contextTokens).toBe(12_913);
		expect(meta.usage.contextWindow).toBeUndefined();
		// 外部模型的 input_tokens 也不含缓存，不再重复扣
		expect(meta.usage.inputTokens).toBe(12_142);
	});

	it("forwards ACP tool input refinements after the empty `tool_call` surface", async () => {
		resolveAcpLaunchMock.mockReturnValue({ file: "node", args: ["/bin/claude-agent-acp"] });
		const child = makeFakeAcpChild((msg, c) => {
			if (msg.method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
			if (msg.method === "session/new") return { sessionId: "claude-acp-args" };
			if (msg.method === "session/set_model") return {};
			if (msg.method === "session/set_mode") return {};
			if (msg.method === "session/set_config_option") {
				return { __rpcError: { code: -32601, message: "Method not found" } };
			}
			if (msg.method === "session/prompt") {
				// The adapter reports `tool_call` before the input finishes streaming...
				c.emitUpdate(
					{ sessionUpdate: "tool_call", toolCallId: "tool-args-1", name: "Bash", rawInput: {} },
					"claude-acp-args",
				);
				// ...then resends the growing input on `tool_call_update`.
				c.emitUpdate(
					{ sessionUpdate: "tool_call_update", toolCallId: "tool-args-1", rawInput: { command: "echo hi" } },
					"claude-acp-args",
				);
				c.emitUpdate(
					{
						sessionUpdate: "tool_call_update",
						toolCallId: "tool-args-1",
						status: "completed",
						rawInput: { command: "echo hi", description: "say hi" },
						content: [{ type: "text", text: "hi" }],
					},
					"claude-acp-args",
				);
				return { stopReason: "end_turn" };
			}
			return {};
		});
		spawnMock.mockReturnValueOnce(child);

		const onToolArgs = vi.fn();
		const sink = makeSink({ onToolArgs });
		const driver = new ClaudeAcpDriver(process.cwd(), { acpExecutablePath: "claude-agent-acp" });

		await driver.sendPrompt("say hi", undefined, sink as unknown as AgentEventSink);

		expect(sink.onToolStart).toHaveBeenCalledWith("tool-args-1", "Bash", {});
		expect(onToolArgs).toHaveBeenNthCalledWith(1, "tool-args-1", { command: "echo hi" });
		expect(onToolArgs).toHaveBeenNthCalledWith(2, "tool-args-1", {
			command: "echo hi",
			description: "say hi",
		});
		expect(sink.onToolEnd).toHaveBeenCalledWith("tool-args-1", { output: "hi" });
	});

	it("bridges Claude AskUserQuestion elicitation with anyOf multi-select, preview, and _custom fields", async () => {
		resolveAcpLaunchMock.mockReturnValue({ file: "node", args: ["/bin/claude-agent-acp"] });
		let pendingPromptId: number | undefined;
		const child = makeFakeAcpChild((msg, c) => {
			if (msg.method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
			if (msg.method === "session/new") return { sessionId: "claude-q-1" };
			if (msg.method === "session/set_mode" || msg.method === "session/set_config_option") return {};
			if (msg.method === "session/prompt") {
				pendingPromptId = msg.id;
				c.emitJson({
					id: "claude-elicit-1",
					method: "elicitation/create",
					params: {
						sessionId: "claude-q-1",
						toolCallId: "toolu_ask_1",
						mode: "form",
						message: "Which database should we use?",
						requestedSchema: {
							type: "object",
							properties: {
								question_0: {
									type: "string",
									title: "Database",
									oneOf: [
										{
											const: "SQLite",
											title: "SQLite",
											description: "Embedded",
											_meta: { "_claude/askUserQuestionOption": { preview: "file:./app.db" } },
										},
										{ const: "Postgres", title: "Postgres" },
									],
								},
								question_0_custom: { type: "string", title: "Other" },
							},
						},
					},
				});
				return undefined;
			}
			return {};
		});
		spawnMock.mockReturnValueOnce(child);

		const askSpy = vi.fn(async (_questions: unknown, _signal: AbortSignal) => [
			{ id: "question_0", selected: ["SQLite"], custom: "with WAL mode" },
		]);
		const sink = makeSink({ onAskUserQuestions: askSpy });
		const driver = new ClaudeAcpDriver(process.cwd(), { acpExecutablePath: "claude-agent-acp" });
		const done = driver.sendPrompt("pick db", undefined, sink as unknown as AgentEventSink);

		await vi.waitFor(() => expect(askSpy).toHaveBeenCalledOnce());
		expect(askSpy.mock.calls[0]?.[0]).toEqual([
			{
				id: "question_0",
				header: "Database",
				question: "Which database should we use?",
				options: [{ label: "SQLite", description: "Embedded", preview: "file:./app.db" }, { label: "Postgres" }],
			},
		]);
		await vi.waitFor(() =>
			expect(child.messages.find((m) => m.id === "claude-elicit-1")?.result).toEqual({
				action: "accept",
				content: { question_0: "SQLite", question_0_custom: "with WAL mode" },
			}),
		);
		child.emitUpdate(
			{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Using SQLite WAL." } },
			"claude-q-1",
		);
		child.emitJson({
			id: pendingPromptId,
			result: { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 5 } },
		});
		await done;
		expect(sink.onTextDelta).toHaveBeenCalledWith("Using SQLite WAL.");
	});
});

describe("CodexAcpDriver", () => {
	it("launches Codex ACP adapter, configures model and reasoning_effort, and maps tool + usage events", async () => {
		resolveAcpLaunchMock.mockReturnValue({ file: "/usr/local/bin/codex-acp", args: [] });
		const child = makeFakeAcpChild((msg, c) => {
			if (msg.method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
			if (msg.method === "session/new") return { sessionId: "codex-acp-1" };
			if (msg.method === "session/set_model") return {};
			if (msg.method === "session/set_config_option") return {};
			if (msg.method === "session/prompt") {
				c.emitUpdate(
					{
						sessionUpdate: "tool_call",
						toolCallId: "cmd-1",
						name: "exec_command",
						rawInput: { cmd: "pwd" },
					},
					"codex-acp-1",
				);
				c.emitUpdate(
					{
						sessionUpdate: "tool_call_update",
						toolCallId: "cmd-1",
						status: "completed",
						content: [{ type: "text", text: "/repo" }],
					},
					"codex-acp-1",
				);
				c.emitUpdate(
					{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "all set" } },
					"codex-acp-1",
				);
				return {
					stopReason: "end_turn",
					usage: { inputTokens: 50, cachedReadTokens: 10, outputTokens: 12 },
				};
			}
			return {};
		});
		spawnMock.mockReturnValueOnce(child);

		const driver = new CodexAcpDriver(process.cwd(), { acpExecutablePath: "codex-acp" });
		await driver.setModel("codex/gpt-5.4");
		driver.setThinkingLevel("xhigh");
		const sink = makeSink();

		await driver.sendPrompt("check pwd", undefined, sink as unknown as AgentEventSink);

		expect(driver.id).toBe("codex");
		expect(driver.capabilities.nativeAskUser).toBe(true);
		expect(spawnMock.mock.calls[0]?.[0]).toBe("/usr/local/bin/codex-acp");
		expect(child.messages.find((m) => m.method === "session/set_model")?.params).toEqual({
			sessionId: "codex-acp-1",
			modelId: "gpt-5.4",
		});
		expect(
			child.messages.find((m) => m.method === "session/set_config_option" && m.params?.configId === "model")?.params,
		).toEqual({
			sessionId: "codex-acp-1",
			configId: "model",
			value: "gpt-5.4",
		});
		expect(
			child.messages.find((m) => m.method === "session/set_config_option" && m.params?.configId === "reasoning_effort")
				?.params,
		).toEqual({
			sessionId: "codex-acp-1",
			configId: "reasoning_effort",
			value: "xhigh",
		});
		expect(sink.onSessionStarted).toHaveBeenCalledWith("codex-acp-1");
		expect(sink.onToolStart).toHaveBeenCalledWith("cmd-1", "exec_command", { cmd: "pwd" });
		expect(sink.onToolEnd).toHaveBeenCalledWith("cmd-1", { output: "/repo" });
		expect(sink.onTextDelta).toHaveBeenCalledWith("all set");
		expect(sink.onTurnComplete).toHaveBeenCalledWith({
			model: "gpt-5.4",
			usage: {
				// codex-acp 的 toTokenCount() 已扣过缓存：50 已是净输入
				inputTokens: 50,
				cacheReadTokens: 10,
				outputTokens: 12,
			},
		});
		const initCall = child.messages.find((m) => m.method === "initialize");
		expect(initCall?.params?.clientCapabilities?.elicitation?.form).toEqual({});
	});

	it("keeps Codex ACP session open for async request_user_input_async elicitation after end_turn and continues on answer", async () => {
		resolveAcpLaunchMock.mockReturnValue({ file: "/usr/local/bin/codex-acp", args: [] });
		let promptCount = 0;
		const child = makeFakeAcpChild((msg, c) => {
			if (msg.method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: true } };
			if (msg.method === "session/new") return { sessionId: "codex-async-q-1" };
			if (msg.method === "session/set_config_option") return {};
			if (msg.method === "session/prompt") {
				promptCount++;
				if (promptCount === 1) {
					c.emitUpdate(
						{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "What should I help with?" } },
						"codex-async-q-1",
					);
					c.emitJson({
						id: "async-q-1",
						method: "elicitation/create",
						params: {
							sessionId: "codex-async-q-1",
							mode: "form",
							message: "Codex keeps working while you answer.",
							_meta: { codex: { delivery: "async" } },
							requestedSchema: {
								type: "object",
								properties: {
									question_0: {
										type: "string",
										title: "What do you want to do?",
										_meta: { codex: { isOther: true, isSecret: false } },
										oneOf: [
											{ const: "Fix bug", title: "Fix bug" },
											{ const: "Explain code", title: "Explain code" },
											{
												const: "None of the above",
												title: "None of the above",
												description: "Provide a different answer in the note field.",
											},
										],
									},
									question_0_note: {
										type: "string",
										title: "Additional answer or note",
										_meta: { codex: { questionId: "question_0", role: "user_note", isSecret: false } },
									},
								},
							},
						},
					});
					return { stopReason: "end_turn", usage: { inputTokens: 20, outputTokens: 10 } };
				}
				c.emitUpdate(
					{ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Great, fixing the bug now." } },
					"codex-async-q-1",
				);
				return { stopReason: "end_turn", usage: { inputTokens: 30, outputTokens: 15 } };
			}
			return {};
		});
		spawnMock.mockReturnValueOnce(child);

		let resolveAnswer!: (value: Array<{ id: string; selected: string[]; custom?: string }>) => void;
		const askSpy = vi.fn(
			(_questions: unknown, _signal: AbortSignal) =>
				new Promise<Array<{ id: string; selected: string[]; custom?: string }>>((resolve) => {
					resolveAnswer = resolve;
				}),
		);
		const sink = makeSink({
			onAskUserQuestions: askSpy,
		});

		const driver = new CodexAcpDriver(process.cwd(), { acpExecutablePath: "codex-acp" });
		const done = driver.sendPrompt("ask me something", undefined, sink as unknown as AgentEventSink);

		await vi.waitFor(() => expect(askSpy).toHaveBeenCalledOnce());
		expect(askSpy.mock.calls[0]?.[0]).toEqual([
			{
				id: "question_0",
				question: "What do you want to do?",
				options: [{ label: "Fix bug" }, { label: "Explain code" }],
			},
		]);
		// First session/prompt has already returned, yet the turn must stay open awaiting the user's answer
		await new Promise((r) => setTimeout(r, 30));
		expect(sink.onTurnComplete).not.toHaveBeenCalled();

		resolveAnswer([{ id: "question_0", selected: ["Fix bug"], custom: "in auth" }]);
		await done;

		expect(child.messages.find((m) => m.id === "async-q-1")?.result).toEqual({ action: "cancel" });
		const prompts = child.messages.filter((m) => m.method === "session/prompt");
		expect(prompts).toHaveLength(2);
		expect(prompts[1]?.params?.prompt).toEqual([
			{ type: "text", text: "> What do you want to do?\n\nFix bug\n\nin auth" },
		]);
		expect(sink.onTextDelta).toHaveBeenCalledWith("Great, fixing the bug now.");
		expect(sink.onTurnComplete).toHaveBeenCalledWith({
			model: "default",
			usage: {
				inputTokens: 50,
				cacheReadTokens: 0,
				outputTokens: 25,
			},
		});
	});

	it("routes custom provider models through a local model-rewrite proxy via authenticate(gateway)", async () => {
		const agentDir = mkdtempSync(join(tmpdir(), "pi-codex-acp-provider-"));
		try {
			writeFileSync(
				join(agentDir, "models.json"),
				JSON.stringify({
					providers: {
						my_gw: {
							api: "openai-responses",
							baseUrl: "https://gateway.example.com/v1",
							apiKey: "sk-custom-test",
							models: [{ id: "our-free-model/kilo-auto/free", name: "Kilo Auto Free" }],
						},
					},
				}),
			);
			resolveAcpLaunchMock.mockReturnValue({ file: "/usr/local/bin/codex-acp", args: [] });
			const callOrder: string[] = [];
			const child = makeFakeAcpChild((msg) => {
				if (msg.method) callOrder.push(msg.method);
				if (msg.method === "initialize") {
					return { protocolVersion: 1, agentCapabilities: { loadSession: true, providers: {} } };
				}
				if (msg.method === "authenticate") return {};
				if (msg.method === "session/new") return { sessionId: "codex-custom-1" };
				if (msg.method === "session/set_config_option") return {};
				if (msg.method === "session/prompt")
					return { stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
				return {};
			});
			spawnMock.mockReturnValueOnce(child);

			const driver = new CodexAcpDriver(process.cwd(), { acpExecutablePath: "codex-acp", agentDir });
			await driver.setModel("my_gw/our-free-model/kilo-auto/free");
			const sink = makeSink();
			await driver.sendPrompt("hello custom", undefined, sink as unknown as AgentEventSink);

			expect(callOrder.indexOf("authenticate")).toBeGreaterThan(callOrder.indexOf("initialize"));
			expect(callOrder.indexOf("authenticate")).toBeLessThan(callOrder.indexOf("session/new"));
			const authParams = child.messages.find((m) => m.method === "authenticate")?.params;
			expect(authParams?.methodId).toBe("gateway");
			expect(authParams?._meta?.gateway?.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
			expect(authParams?._meta?.gateway?.headers).toEqual({ Authorization: "Bearer sk-custom-test" });
			expect(child.messages.some((m) => m.method === "session/set_model")).toBe(false);
		} finally {
			rmSync(agentDir, { recursive: true, force: true });
		}
	});

	it("startModelRewriteProxy rewrites body.model and streams upstream responses", async () => {
		let receivedModel = "";
		let receivedAuth = "";
		let receivedPath = "";
		const upstream = createServer((req, res) => {
			receivedPath = req.url ?? "";
			receivedAuth = String(req.headers.authorization ?? "");
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
				receivedModel = body.model;
				res.writeHead(200, { "content-type": "text/event-stream" });
				res.write("data: ok\n\n");
				res.end();
			});
		});
		await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
		const upstreamPort = (upstream.address() as AddressInfo).port;
		const proxy = await startModelRewriteProxy({
			upstreamBaseUrl: `http://127.0.0.1:${upstreamPort}/v1`,
			targetModel: "our-free-model/kilo-auto/free",
			headers: { Authorization: "Bearer secret-tok" },
		});
		try {
			const res = await fetch(`${proxy.baseUrl}/responses`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ model: "gpt-6.2-sol", input: "hi" }),
			});
			expect(res.status).toBe(200);
			expect(await res.text()).toBe("data: ok\n\n");
			expect(receivedPath).toBe("/v1/responses");
			expect(receivedModel).toBe("our-free-model/kilo-auto/free");
			expect(receivedAuth).toBe("Bearer secret-tok");
		} finally {
			await proxy.close();
			await new Promise<void>((resolve) => upstream.close(() => resolve()));
		}
	});
});
