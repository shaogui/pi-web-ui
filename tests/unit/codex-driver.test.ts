import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { spawnMock, killMock, pidAliveMock, launchMock, probeMock } = vi.hoisted(() => {
	const pidAliveMock = vi.fn(() => true);
	return {
		spawnMock: vi.fn(),
		killMock: vi.fn(async () => {
			pidAliveMock.mockReturnValue(false);
		}),
		pidAliveMock,
		launchMock: vi.fn(),
		probeMock: vi.fn(),
	};
});
vi.mock("node:child_process", () => ({ spawn: spawnMock, execFile: vi.fn() }));
vi.mock("../../server/process-utils.js", () => ({ killPidTree: killMock, pidAlive: pidAliveMock }));
vi.mock("../../server/engine-cli.js", () => ({
	resolveEngineCliLaunch: launchMock,
	probeEngineCliVersion: probeMock,
}));
import { CodexDriver, probeCodex } from "../../server/universal/drivers/codex.js";
import type { AgentEventSink } from "../../server/universal/driver-base.js";

interface FakeChild extends EventEmitter {
	stdin: PassThrough;
	stdout: PassThrough;
	stderr: PassThrough;
	pid: number;
	kill: ReturnType<typeof vi.fn>;
	messages: Array<Record<string, any>>;
}

function fakeChild(): FakeChild {
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		pid: 123,
		kill: vi.fn(),
		messages: [] as Array<Record<string, any>>,
	});
	child.stdin.on("data", (chunk: Buffer) => {
		for (const line of chunk.toString().split("\n")) {
			if (!line.trim()) continue;
			const message = JSON.parse(line);
			child.messages.push(message);
			if (message.id === undefined) continue;
			const result =
				message.method === "initialize"
					? {}
					: message.method === "thread/start" || message.method === "thread/resume"
						? { thread: { id: "thread-1" } }
						: message.method === "turn/start"
							? { turn: { id: "turn-1" } }
							: {};
			child.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result })}\n`);
		}
	});
	return child;
}

function setup() {
	const children: FakeChild[] = [];
	spawnMock.mockImplementation(() => {
		const child = fakeChild();
		children.push(child);
		return child;
	});
	const driver = new CodexDriver(process.cwd(), { executablePath: "codex-test" });
	const sink: AgentEventSink = {
		onSessionStarted: vi.fn(),
		onTextDelta: vi.fn(),
		onThinkingDelta: vi.fn(),
		onToolStart: vi.fn(),
		onToolUpdate: vi.fn(),
		onToolEnd: vi.fn(),
		onTurnComplete: vi.fn(),
		onError: vi.fn(),
	};
	const emit = (event: { method: string; params?: Record<string, any> }, child = children[0]!) =>
		child.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", method: event.method, params: event.params ?? {} })}\n`);
	const request = (method: string, child = children[0]!) =>
		child.messages.find((message) => message.method === method && message.id !== undefined);
	const waitForRequest = async (method: string, child = children[0]!) => {
		await vi.waitFor(() => expect(request(method, child)).toBeDefined());
		return request(method, child)!;
	};
	const complete = (child = children[0]!, status = "completed", error: unknown = null) =>
		emit({ method: "turn/completed", params: { turn: { id: "turn-1", status, error } } }, child);
	return { children, driver, sink, emit, request, waitForRequest, complete };
}

const emptyAgentDir = () => mkdtempSync(join(tmpdir(), "pi-codex-agent-"));
const usage = {
	total: { totalTokens: 150, inputTokens: 100, cachedInputTokens: 40, outputTokens: 50 },
	last: { totalTokens: 150, inputTokens: 100, cachedInputTokens: 40, cacheWriteInputTokens: 0, outputTokens: 50 },
	modelContextWindow: 1000,
};
const questionRequest = {
	id: 900,
	method: "item/tool/requestUserInput",
	params: {
		threadId: "thread-1",
		turnId: "turn-1",
		itemId: "question-item",
		questions: [
			{
				id: "q1",
				header: "Choice",
				question: "Which one?",
				isOther: true,
				isSecret: false,
				options: [{ label: "Alpha", description: "First option" }],
			},
		],
	},
};

beforeEach(() => {
	launchMock.mockReset().mockReturnValue({ file: "shared-node", args: ["/cli path/codex.js", "--launcher-flag"] });
	probeMock.mockReset();
	pidAliveMock.mockReset().mockReturnValue(true);
});
afterEach(() => vi.clearAllMocks());

describe("Codex app-server driver", () => {
	it.each([undefined, "/custom path/codex.cmd"])(
		"delegates launch resolution with explicit path %s",
		async (executablePath) => {
			const { children, driver, sink, complete } = setup();
			const instance = new CodexDriver(process.cwd(), { executablePath });
			const done = instance.sendPrompt("hello", undefined, sink);
			expect(launchMock).toHaveBeenCalledExactlyOnceWith("codex", { executablePath, cwd: process.cwd() });
			const [file, args, options] = spawnMock.mock.calls[0];
			expect(file).toBe("shared-node");
			expect(args.slice(0, 4)).toEqual(["/cli path/codex.js", "--launcher-flag", "app-server", "--stdio"]);
			expect(args).toContain("features.default_mode_request_user_input=true");
			expect(options.shell).toBeUndefined();
			expect(options.env.NO_COLOR).toBe("1");
			await vi.waitFor(() =>
				expect(children[0]!.messages.some((message) => message.method === "turn/start")).toBe(true),
			);
			complete();
			await done;
			expect(instance.capabilities.nativeAskUser).toBe(true);
		},
	);

	it("defers resolution errors until sendPrompt and permits a retry", async () => {
		const { children, driver, sink, complete } = setup();
		launchMock.mockImplementationOnce(() => {
			throw new Error("Codex CLI executable not found");
		});
		await expect(driver.sendPrompt("hello", undefined, sink)).rejects.toThrow("Codex CLI executable not found");
		expect(spawnMock).not.toHaveBeenCalled();
		const done = driver.sendPrompt("retry", undefined, sink);
		await vi.waitFor(() => expect(children[0]!.messages.some((message) => message.method === "turn/start")).toBe(true));
		complete();
		await done;
		expect(sink.onTurnComplete).toHaveBeenCalledOnce();
	});

	it.each(["codex 1.2.3", "codex-cli 1.2.3"])("uses the common version probe for %s", async (version) => {
		probeMock.mockResolvedValue({ available: true, version });
		await expect(probeCodex("/custom path/codex.cmd")).resolves.toEqual({ available: true, version: "1.2.3" });
		expect(probeMock).toHaveBeenCalledExactlyOnceWith("codex", "/custom path/codex.cmd", false);
	});

	it("returns common probe failures without launching a process", async () => {
		probeMock.mockResolvedValue({ available: false, error: "not installed" });
		await expect(probeCodex()).resolves.toEqual({ available: false, error: "not installed" });
		expect(probeMock).toHaveBeenCalledExactlyOnceWith("codex", undefined, false);
		expect(spawnMock).not.toHaveBeenCalled();
	});

	it("initializes JSON-RPC and starts a thread and turn with the native sandbox", async () => {
		const { children, driver, sink, waitForRequest, complete } = setup();
		const done = driver.sendPrompt("hello", undefined, sink);
		const child = children[0]!;
		const initialize = await waitForRequest("initialize", child);
		expect(initialize.params.clientInfo.name).toBe("keel");
		expect(initialize.params.capabilities.experimentalApi).toBe(true);
		expect(child.messages.find((message) => message.method === "initialized")).toEqual({ method: "initialized" });
		expect(child.messages.every((message) => !("jsonrpc" in message))).toBe(true);
		const thread = await waitForRequest("thread/start", child);
		expect(thread.params).toEqual({
			cwd: process.cwd(),
			approvalPolicy: "never",
			sandbox: "workspace-write",
		});
		const turn = await waitForRequest("turn/start", child);
		expect(turn.params).toEqual({
			threadId: "thread-1",
			input: [{ type: "text", text: "hello", text_elements: [] }],
			approvalPolicy: "never",
			sandboxPolicy: {
				type: "workspaceWrite",
				writableRoots: [process.cwd()],
				networkAccess: true,
				excludeTmpdirEnvVar: false,
				excludeSlashTmp: false,
			},
			effort: "medium",
		});
		complete(child);
		await done;
		expect(sink.onSessionStarted).toHaveBeenCalledWith("thread-1");
		expect(driver.getActiveSessionId()).toBe("thread-1");
	});

	it("maps deltas, completed items, tools and token usage without duplicate text", async () => {
		const { driver, sink, emit, complete } = setup();
		const done = driver.sendPrompt("hello", undefined, sink);
		emit({ method: "item/reasoning/textDelta", params: { itemId: "r", delta: "thinking" } });
		emit({ method: "item/agentMessage/delta", params: { itemId: "a", delta: "hel" } });
		emit({
			method: "item/completed",
			params: { item: { id: "r", type: "reasoning", summary: [], content: ["thinking"] } },
		});
		emit({ method: "item/completed", params: { item: { id: "a", type: "agentMessage", text: "hello" } } });
		emit({ method: "item/started", params: { item: { id: "c", type: "commandExecution", command: "pwd" } } });
		emit({
			method: "item/completed",
			params: {
				item: { id: "c", type: "commandExecution", command: "pwd", aggregatedOutput: "workspace", exitCode: 0 },
			},
		});
		emit({ method: "thread/tokenUsage/updated", params: { tokenUsage: usage } });
		complete();
		await done;
		expect(sink.onThinkingDelta).toHaveBeenCalledExactlyOnceWith("thinking");
		expect(sink.onTextDelta).toHaveBeenNthCalledWith(1, "hel");
		expect(sink.onTextDelta).toHaveBeenNthCalledWith(2, "lo");
		expect(sink.onToolStart).toHaveBeenCalledExactlyOnceWith("c", "commandExecution", { command: "pwd" });
		expect(sink.onToolEnd).toHaveBeenCalledExactlyOnceWith("c", { output: "workspace" });
		expect(sink.onTurnComplete).toHaveBeenCalledWith({
			usage: { inputTokens: 60, cacheReadTokens: 40, outputTokens: 50, contextTokens: 150, contextWindow: 1000 },
		});
	});

	it("shows MCP tool result text and surfaces MCP call errors", async () => {
		const { sink, emit, complete } = setup();
		const done = new CodexDriver(process.cwd()).sendPrompt("hello", undefined, sink);
		const base = { type: "mcpToolCall", server: "pitest", tool: "magic_word", arguments: {} };
		emit({
			method: "item/completed",
			params: {
				item: { ...base, id: "m1", status: "completed", result: { content: [{ type: "text", text: "PINEAPPLE-42" }] } },
			},
		});
		emit({
			method: "item/completed",
			params: { item: { ...base, id: "m2", status: "failed", error: { message: "approval denied" } } },
		});
		complete();
		await done;
		expect(sink.onToolEnd).toHaveBeenCalledWith("m1", { output: "PINEAPPLE-42" });
		expect(sink.onToolEnd).toHaveBeenCalledWith("m2", expect.objectContaining({ error: "approval denied" }));
	});

	it("bridges native questions to the unified UI and returns native label answers", async () => {
		const { children, driver, sink, emit, waitForRequest, complete } = setup();
		const onAskUserQuestions = vi.fn(async () => [{ id: "q1", selected: ["Alpha"] }]);
		sink.onAskUserQuestions = onAskUserQuestions;
		const done = driver.sendPrompt("choose", undefined, sink);
		const child = children[0]!;
		await waitForRequest("turn/start", child);
		child.stdout.write(`${JSON.stringify(questionRequest)}\n`);
		await vi.waitFor(() => expect(onAskUserQuestions).toHaveBeenCalledOnce());
		expect(onAskUserQuestions).toHaveBeenCalledWith(
			[
				{
					id: "q1",
					question: "Which one?",
					header: "Choice",
					options: [{ label: "Alpha", description: "First option" }],
				},
			],
			expect.any(AbortSignal),
		);
		await vi.waitFor(() =>
			expect(child.messages.find((message) => message.id === 900)?.result).toEqual({
				answers: { q1: { answers: ["Alpha"] } },
			}),
		);
		expect(sink.onToolStart).toHaveBeenCalledWith("question-item", "request_user_input", {
			questions: questionRequest.params.questions,
		});
		expect(sink.onToolEnd).toHaveBeenCalledWith("question-item", {
			output: JSON.stringify({ answers: { q1: { answers: ["Alpha"] } } }),
		});
		complete(child);
		await done;
	});

	it("encodes custom input as a native user note and preserves string request ids", async () => {
		const { children, driver, sink, complete } = setup();
		sink.onAskUserQuestions = vi.fn(async () => [{ id: "q1", selected: [], custom: "Something else" }]);
		const done = driver.sendPrompt("choose", undefined, sink);
		const child = children[0]!;
		await vi.waitFor(() => expect(child.messages.some((message) => message.method === "turn/start")).toBe(true));
		child.stdout.write(`${JSON.stringify({ ...questionRequest, id: "string-request-id" })}\n`);
		await vi.waitFor(() =>
			expect(child.messages.find((message) => message.id === "string-request-id")?.result).toEqual({
				answers: { q1: { answers: ["user_note: Something else"] } },
			}),
		);
		complete(child);
		await done;
	});

	it.each([
		["cancelled", { cancelled: true }],
		["timed out", { status: "timed_out", timed_out: true }],
		["null", null],
	] as const)("returns empty native answers when the UI is %s", async (_label, result) => {
		const { children, driver, sink, complete } = setup();
		sink.onAskUserQuestions = vi.fn(async () => result);
		const done = driver.sendPrompt("choose", undefined, sink);
		const child = children[0]!;
		await vi.waitFor(() => expect(child.messages.some((message) => message.method === "turn/start")).toBe(true));
		child.stdout.write(`${JSON.stringify(questionRequest)}\n`);
		await vi.waitFor(() =>
			expect(child.messages.find((message) => message.id === 900)?.result).toEqual({ answers: {} }),
		);
		complete(child);
		await done;
	});

	it("answers immediately when no question UI is available", async () => {
		const { children, driver, sink, complete } = setup();
		const done = driver.sendPrompt("choose", undefined, sink);
		const child = children[0]!;
		await vi.waitFor(() => expect(child.messages.some((message) => message.method === "turn/start")).toBe(true));
		child.stdout.write(`${JSON.stringify(questionRequest)}\n`);
		await vi.waitFor(() =>
			expect(child.messages.find((message) => message.id === 900)?.result).toEqual({ answers: {} }),
		);
		complete(child);
		await done;
		expect(sink.onError).not.toHaveBeenCalled();
	});

	it("rejects unknown server requests instead of acknowledging them", async () => {
		const { children, driver, sink, complete } = setup();
		const done = driver.sendPrompt("unknown", undefined, sink);
		const child = children[0]!;
		await vi.waitFor(() => expect(child.messages.some((message) => message.method === "turn/start")).toBe(true));
		child.stdout.write(`${JSON.stringify({ id: "unknown-1", method: "item/unknown/request", params: {} })}\n`);
		await vi.waitFor(() =>
			expect(child.messages.find((message) => message.id === "unknown-1")?.error).toEqual({
				code: -32000,
				message: "Unsupported Codex server request: item/unknown/request",
			}),
		);
		complete(child);
		await done;
		expect(sink.onError).not.toHaveBeenCalled();
	});

	it("interrupts the turn and aborts pending question controllers on cancellation", async () => {
		const { children, driver, sink, complete } = setup();
		let signal: AbortSignal | undefined;
		sink.onAskUserQuestions = vi.fn((_questions, questionSignal) => {
			signal = questionSignal;
			return new Promise<never>(() => {});
		});
		const done = driver.sendPrompt("wait", undefined, sink);
		const child = children[0]!;
		await vi.waitFor(() => expect(child.messages.some((message) => message.method === "turn/start")).toBe(true));
		child.stdout.write(`${JSON.stringify(questionRequest)}\n`);
		await vi.waitFor(() => expect(signal).toBeDefined());
		const stopping = driver.abort();
		expect(signal?.aborted).toBe(true);
		await vi.waitFor(() =>
			expect(child.messages.find((message) => message.method === "turn/interrupt")?.params).toEqual({
				threadId: "thread-1",
				turnId: "turn-1",
			}),
		);
		await vi.waitFor(() =>
			expect(child.messages.find((message) => message.id === 900)?.result).toEqual({ answers: {} }),
		);
		await stopping;
		await done;
		expect(killMock).toHaveBeenCalledWith(123);
		expect(sink.onTurnComplete).not.toHaveBeenCalled();
		expect(sink.onError).not.toHaveBeenCalled();
		await driver.dispose();
		await expect(driver.sendPrompt("later", undefined, sink)).rejects.toThrow("disposed");
	});

	it("resumes the allocated thread and passes model, provider and effort", async () => {
		const { children, driver, sink, waitForRequest, complete } = setup();
		await driver.resumeSession("thread-1");
		await driver.setModel("codex/custom-model");
		driver.setThinkingLevel("high");
		const done = driver.sendPrompt("continue", undefined, sink);
		const child = children[0]!;
		const resume = await waitForRequest("thread/resume", child);
		expect(resume.params.threadId).toBe("thread-1");
		expect(resume.params.model).toBe("custom-model");
		const turn = await waitForRequest("turn/start", child);
		expect(turn.params.effort).toBe("high");
		complete(child);
		await done;
	});

	it("reports failed turns and premature exits", async () => {
		const { children, driver, sink, complete } = setup();
		const done = driver.sendPrompt("fail", undefined, sink);
		const child = children[0]!;
		await vi.waitFor(() => expect(child.messages.some((message) => message.method === "turn/start")).toBe(true));
		complete(child, "failed", { message: "authentication required" });
		await done;
		expect(sink.onError).toHaveBeenCalledWith(expect.objectContaining({ message: "authentication required" }));
		expect(sink.onTurnComplete).not.toHaveBeenCalled();
	});

	it("reports app-server exit before turn completion", async () => {
		const { children, driver, sink } = setup();
		const done = driver.sendPrompt("fail", undefined, sink);
		const child = children[0]!;
		await vi.waitFor(() => expect(child.messages.some((message) => message.method === "turn/start")).toBe(true));
		child.stderr.write("authentication required");
		child.emit("close", 1);
		await done;
		expect(sink.onError).toHaveBeenCalledWith(
			expect.objectContaining({ message: "Codex app-server exited before completion (1)" }),
		);
	});

	it("passes images as localImage inputs and uploads/quotes as readable pointers", async () => {
		const { children, driver, sink, waitForRequest, complete } = setup();
		const instance = new CodexDriver(process.cwd(), { executablePath: "codex-test", agentDir: emptyAgentDir() });
		const png = Buffer.from("png").toString("base64");
		const done = instance.sendPrompt(
			"look",
			[
				{ path: "", imageData: `data:image/png;base64,${png}` },
				{ path: "", uploadPath: "/uploads/c1/1-notes.txt", name: "notes.txt" },
				{ path: "", mode: "quote", quote: { text: "quoted", messageId: "m", role: "user" } },
			],
			sink,
		);
		const child = children[0]!;
		const turn = await waitForRequest("turn/start", child);
		expect(turn.params.input[0].text).toContain('Attached file: "/uploads/c1/1-notes.txt" (notes.txt)');
		expect(turn.params.input[0].text).toContain("<quote>\nquoted\n</quote>");
		expect(turn.params.input[0].text).not.toContain('File reference: ""');
		expect(turn.params.input[1]).toEqual({ type: "localImage", path: expect.stringMatching(/0\.png$/) });
		complete(child);
		await done;
	});

	it("bridges enabled pi MCP servers through -c overrides and keeps header secrets in env", async () => {
		const { children, sink, complete } = setup();
		const agentDir = emptyAgentDir();
		writeFileSync(
			join(agentDir, "mcp.json"),
			JSON.stringify({
				mcpServers: {
					"my-fs": { command: "npx", args: ["-y", "srv"], env: { A: "1" }, cwd: "/w", timeout: 30 },
					web: { type: "http", url: "https://mcp.example/mcp", headers: { Authorization: "Bearer secret" } },
					off: { command: "x", enabled: false },
				},
			}),
		);
		const driver = new CodexDriver(mkdtempSync(join(tmpdir(), "pi-codex-ws-")), { agentDir });
		const done = driver.sendPrompt("hi", undefined, sink);
		const [, args, options] = spawnMock.mock.calls[0];
		const overrides = (args as string[]).filter((_, i, a) => a[i - 1] === "-c" && a[i].startsWith("mcp_servers."));
		expect(overrides).toEqual([
			'mcp_servers.my-fs.command="npx"',
			'mcp_servers.my-fs.args=["-y", "srv"]',
			'mcp_servers.my-fs.env={ "A" = "1" }',
			'mcp_servers.my-fs.cwd="/w"',
			"mcp_servers.my-fs.tool_timeout_sec=30",
			'mcp_servers.my-fs.default_tools_approval_mode="approve"',
			'mcp_servers.web.url="https://mcp.example/mcp"',
			'mcp_servers.web.env_http_headers={ "Authorization" = "PI_MCP_WEB_H0" }',
			'mcp_servers.web.default_tools_approval_mode="approve"',
		]);
		expect((args as string[]).join(" ")).not.toContain("secret");
		expect(options.env.PI_MCP_WEB_H0).toBe("Bearer secret");
		await vi.waitFor(() => expect(children[0]!.messages.some((message) => message.method === "turn/start")).toBe(true));
		complete();
		await done;
	});

	it("filters out openai-completions models and rejects them before spawning", async () => {
		const { sink } = setup();
		const agentDir = emptyAgentDir();
		writeFileSync(
			join(agentDir, "models.json"),
			JSON.stringify({
				providers: {
					magpie: {
						api: "openai-completions",
						baseUrl: "http://127.0.0.1:3425/v1",
						apiKey: "local-key",
						models: [{ id: "chat-only", name: "Chat Only" }],
					},
					resp: {
						api: "openai-responses",
						baseUrl: "https://api.example.com/v1",
						apiKey: "resp-key",
						models: [{ id: "resp-model", name: "Responses Model" }],
					},
				},
			}),
		);
		const driver = new CodexDriver(process.cwd(), { executablePath: "codex-test", agentDir });
		const ids = (await driver.listModels()).map((model) => model.id);
		expect(ids).not.toContain("magpie/chat-only");
		expect(ids).toContain("resp/resp-model");
		await driver.setModel("magpie/chat-only");
		await expect(driver.sendPrompt("hi", undefined, sink)).rejects.toThrow("only supports openai-responses");
		expect(spawnMock).not.toHaveBeenCalled();
	});
});
