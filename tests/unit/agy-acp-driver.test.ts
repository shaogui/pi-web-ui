import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { spawnMock, launchMock } = vi.hoisted(() => ({ spawnMock: vi.fn(), launchMock: vi.fn() }));
vi.mock("node:child_process", async (importOriginal) => ({
	...(await importOriginal<typeof import("node:child_process")>()),
	spawn: spawnMock,
}));
vi.mock("../../server/engine-cli.js", () => ({
	resolveEngineCliLaunch: launchMock,
	probeEngineCliVersion: vi.fn(),
}));
import { AgyAcpDriver } from "../../server/universal/drivers/agy-acp-driver.js";
import type { AgentEventSink } from "../../server/universal/driver-base.js";

const questionSchema = {
	type: "object",
	properties: {
		q1: {
			type: "string",
			title: "Which approach?",
			oneOf: [
				{ const: "1", title: "Simple" },
				{ const: "2", title: "Extensible" },
			],
		},
		q1_other: { type: "string", title: "Other" },
	},
};

function makeSink() {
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
	};
}

function setup(completePrompt = true) {
	const children: Array<ReturnType<typeof makeChild>> = [];
	const makeDriver = () => {
		const child = makeChild((message) => {
			if (message.method === "initialize") return {};
			if (message.method === "session/new") return { sessionId: "agy-session-1" };
			if (message.method === "session/load") {
				child.emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "old replay" } });
				return { sessionId: message.params.sessionId };
			}
			if (message.method === "session/cancel") return {};
			if (message.method === "session/prompt") {
				child.emitUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking" } });
				child.emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "done" } });
				child.emitUpdate({
					sessionUpdate: "tool_call",
					toolCallId: "tool-1",
					name: "read_file",
					args: { path: "a.txt" },
					status: "in_progress",
				});
				child.emitUpdate({
					sessionUpdate: "tool_call_update",
					toolCallId: "tool-1",
					name: "read_file",
					status: "completed",
					content: [{ type: "content", content: { type: "text", text: "file text" } }],
				});
				child.emitUpdate({ sessionUpdate: "usage_update", used: 100, size: 200_000 });
				return {
					stopReason: "end_turn",
					usage: {
						inputTokens: 120,
						outputTokens: 20,
						cachedReadTokens: 50,
						cachedWriteTokens: 0,
						totalTokens: 140,
					},
				};
			}
			return {};
		});
		child.completePrompt = completePrompt;
		children.push(child);
		spawnMock.mockReturnValueOnce(child);
		return new AgyAcpDriver(process.cwd(), { executablePath: "agy-test" });
	};
	return { children, makeDriver, sink: makeSink() };
}

function makeChild(respond: (message: any) => unknown) {
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		kill: vi.fn(),
		messages: [] as any[],
		completePrompt: true,
		stop: vi.fn(async () => {}),
		emitUpdate(update: Record<string, unknown>) {
			child.stdout.write(
				`${JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "agy-session-1", update } })}\n`,
			);
		},
	});
	child.stdin.on("data", (chunk) => {
		for (const line of chunk.toString().trim().split("\n")) {
			if (!line.trim()) continue;
			const message = JSON.parse(line);
			child.messages.push(message);
			if (message.id !== undefined && message.method !== undefined) {
				if (!child.completePrompt && message.method === "session/prompt") continue;
				child.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: respond(message) })}\n`);
			}
		}
	});
	return child;
}

beforeEach(() => {
	spawnMock.mockReset();
	launchMock.mockReset().mockReturnValue({ file: "shared-node", args: ["/cli path/agy.exe", "--launcher-flag"] });
});

describe("Agy ACP driver", () => {
	it("uses ACP, maps stream events and returns native usage", async () => {
		const { makeDriver, sink } = setup();
		const driver = makeDriver();
		const done = driver.sendPrompt("hello", undefined, sink as unknown as AgentEventSink);
		await vi.waitFor(() => expect(sink.onTurnComplete).toHaveBeenCalledOnce());
		await done;
		const [file, args] = spawnMock.mock.calls[0];
		expect(file).toBe("shared-node");
		expect(args.slice(0, 4)).toEqual(["/cli path/agy.exe", "--launcher-flag", "acp", "--stdio"]);
		expect(driver.capabilities.nativeAskUser).toBe(true);
		expect(sink.onThinkingDelta).toHaveBeenCalledWith("thinking");
		expect(sink.onTextDelta).toHaveBeenCalledWith("done");
		expect(sink.onToolStart).toHaveBeenCalledWith("tool-1", "read_file", { path: "a.txt" });
		expect(sink.onToolEnd).toHaveBeenCalledWith("tool-1", { output: "file text" });
		expect(sink.onTurnComplete).toHaveBeenCalledWith({
			model: "default",
			usage: {
				inputTokens: 70,
				cacheReadTokens: 50,
				outputTokens: 20,
				// 上下文占用取 usage_update.used（100），不是回合累加的 totalTokens（140）
				contextTokens: 100,
				contextWindow: 200_000,
			},
		});
		expect(sink.onSessionStarted).toHaveBeenCalledWith("agy-session-1");
	});

	it("loads an existing session and passes native image content", async () => {
		const { makeDriver, sink } = setup();
		const driver = makeDriver();
		await driver.resumeSession("agy-existing");
		const done = driver.sendPrompt(
			"look",
			[{ path: "", imageData: "data:image/png;base64,cG5n" }],
			sink as unknown as AgentEventSink,
		);
		await vi.waitFor(() => expect(sink.onTurnComplete).toHaveBeenCalledOnce());
		await done;
		const child = spawnMock.mock.results[0]!.value as ReturnType<typeof makeChild>;
		const load = child.messages.find((message) => message.method === "session/load");
		const prompt = child.messages.find((message) => message.method === "session/prompt");
		expect(load.params.sessionId).toBe("agy-existing");
		expect(sink.onTextDelta).not.toHaveBeenCalledWith("old replay");
		expect(prompt.params.prompt).toEqual([
			{ type: "text", text: "look" },
			{ type: "image", data: "cG5n", mimeType: "image/png" },
		]);
	});

	it("maps native elicitation to the shared questionnaire and accepts labels plus freeform", async () => {
		const { makeDriver, sink } = setup(false);
		sink.onAskUserQuestions.mockResolvedValue([{ id: "q1", selected: ["Extensible"], custom: "with tests" }]);
		const driver = makeDriver();
		const done = driver.sendPrompt("choose", undefined, sink as unknown as AgentEventSink);
		const child = spawnMock.mock.results[0]!.value as ReturnType<typeof makeChild>;
		await vi.waitFor(() => expect(child.messages.some((message) => message.method === "session/prompt")).toBe(true));
		child.emitUpdate({
			sessionUpdate: "tool_call",
			toolCallId: "ask-1",
			name: "ask_question",
			args: { questions: [{ question: "Which approach?", options: ["Simple", "Extensible"] }] },
			status: "in_progress",
		});
		child.stdout.write(
			`${JSON.stringify({
				jsonrpc: "2.0",
				id: "server-question",
				method: "elicitation/create",
				params: { sessionId: "agy-session-1", toolCallId: "ask-1", mode: "form", requestedSchema: questionSchema },
			})}\n`,
		);
		await vi.waitFor(() => expect(sink.onAskUserQuestions).toHaveBeenCalledOnce());
		expect(sink.onAskUserQuestions.mock.calls[0][0]).toEqual([
			{
				id: "q1",
				question: "Which approach?",
				options: [{ label: "Simple" }, { label: "Extensible" }],
			},
		]);
		await vi.waitFor(() =>
			expect(child.messages.find((message) => message.id === "server-question")?.result).toEqual({
				action: "accept",
				content: { q1: "2", q1_other: "with tests" },
			}),
		);
		child.emitUpdate({ sessionUpdate: "tool_call_update", toolCallId: "ask-1", status: "completed" });
		child.emitUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "answered" } });
		child.stdout.write(
			`${JSON.stringify({
				jsonrpc: "2.0",
				id: child.messages.find((message) => message.method === "session/prompt")!.id,
				result: { stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } },
			})}\n`,
		);
		await done;
		expect(sink.onToolEnd).toHaveBeenCalledWith("ask-1", {});
	});

	it("cancels native elicitation and aborts the ACP turn", async () => {
		const { makeDriver, sink } = setup(false);
		let signal: AbortSignal | undefined;
		sink.onAskUserQuestions.mockImplementation((_questions, questionSignal) => {
			signal = questionSignal;
			return new Promise<never>(() => {});
		});
		const driver = makeDriver();
		const done = driver.sendPrompt("wait", undefined, sink as unknown as AgentEventSink);
		const child = spawnMock.mock.results[0]!.value as ReturnType<typeof makeChild>;
		await vi.waitFor(() => expect(child.messages.some((message) => message.method === "session/prompt")).toBe(true));
		child.stdout.write(
			`${JSON.stringify({
				jsonrpc: "2.0",
				id: 77,
				method: "elicitation/create",
				params: { sessionId: "agy-session-1", toolCallId: "ask-1", mode: "form", requestedSchema: questionSchema },
			})}\n`,
		);
		await vi.waitFor(() => expect(signal).toBeDefined());
		const aborting = driver.abort();
		expect(signal?.aborted).toBe(true);
		await vi.waitFor(() =>
			expect(child.messages.find((message) => message.id === 77)?.result).toEqual({ action: "cancel" }),
		);
		await vi.waitFor(() => expect(child.messages.some((message) => message.method === "session/cancel")).toBe(true));
		await aborting;
		await done;
	});

	it("applies model and thought_level via ACP session methods without passing --model/--effort CLI flags", async () => {
		const { makeDriver, sink } = setup();
		const driver = makeDriver();
		await driver.setModel("agy/gemini-4-carbon");
		driver.setThinkingLevel("high");
		const done = driver.sendPrompt("hello", undefined, sink as unknown as AgentEventSink);
		await vi.waitFor(() => expect(sink.onTurnComplete).toHaveBeenCalledOnce());
		await done;

		const [, args] = spawnMock.mock.calls[0];
		expect(args).toEqual([
			"/cli path/agy.exe",
			"--launcher-flag",
			"acp",
			"--stdio",
			"--disable-telemetry",
			"--dangerously-skip-permissions",
		]);
		expect(args).not.toContain("--model");
		expect(args).not.toContain("--effort");

		const child = spawnMock.mock.results[0]!.value as ReturnType<typeof makeChild>;
		const configCalls = child.messages.filter((message) => message.method === "session/set_config_option");
		const setModelCall = child.messages.find((message) => message.method === "session/set_model");
		expect(configCalls.map((message) => message.params)).toEqual([
			{ sessionId: "agy-session-1", configId: "model", value: "gemini-4-carbon" },
			{ sessionId: "agy-session-1", configId: "thought_level", value: "high" },
		]);
		expect(setModelCall?.params).toEqual({
			sessionId: "agy-session-1",
			modelId: "gemini-4-carbon",
		});
	});
});
