import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UniversalSession } from "../../server/universal/universal-session.js";
import { UniversalSessionStore } from "../../server/universal/session-store.js";
import { ClaudeCodeDriver } from "../../server/universal/drivers/claude-code.js";
import type { ServerMessage, UiState } from "../../server/protocol.js";

describe("通用 Agent 底座会话统计与底栏指标适配", () => {
	let testAgentDir: string;
	let testDataDir: string;
	let store: UniversalSessionStore;

	beforeEach(() => {
		testAgentDir = mkdtempSync(join(tmpdir(), "pi-bottombar-test-agent-"));
		testDataDir = mkdtempSync(join(tmpdir(), "pi-bottombar-test-data-"));
		store = new UniversalSessionStore(testDataDir);
	});

	afterEach(() => {
		try {
			rmSync(testAgentDir, { recursive: true, force: true });
			rmSync(testDataDir, { recursive: true, force: true });
		} catch {}
	});

	it("底座初始会话具备标准的 stats 结构（零值与空上下文，展示占位符 — 而非错误数值）", () => {
		const emitted: ServerMessage[] = [];
		const mockDriver = {
			id: "mock",
			name: "Mock Driver",
			createSession: async () => "sess-1",
			resumeSession: async () => {},
			getActiveSessionId: () => "sess-1",
			sendPrompt: async () => {},
			abort: async () => {},
			dispose: () => {},
		} as any;

		const session = new UniversalSession({
			clientId: "stats-init-client",
			cwd: process.cwd(),
			agentDir: testAgentDir,
			send: (msg) => emitted.push(msg),
			store,
			driver: mockDriver,
		});

		session.flushSnapshot(true);
		const snapshots = emitted.filter((m): m is Extract<ServerMessage, { type: "snapshot" }> => m.type === "snapshot");
		const state: UiState = snapshots[snapshots.length - 1].state;

		expect(state.stats).toBeDefined();
		expect(state.stats.totalMessages).toBe(0);
		expect(state.stats.tokens).toEqual({
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			total: 0,
		});
		expect(state.stats.cost).toBe(0);
		expect(state.stats.contextUsage).toEqual({
			tokens: null,
			contextWindow: 0,
			contextWindowSource: "unknown",
			percent: null,
		});

		session.dispose();
	});

	it("底座在执行多轮对话后，累加 Token、累计成本，并动态更新上下文环占用", async () => {
		writeFileSync(
			join(testAgentDir, "models.json"),
			JSON.stringify({
				providers: {
					anthropic: {
						models: [
							{ id: "default", contextWindow: 200_000 },
							{ id: "claude-3-7-sonnet-20250219", contextWindow: 200_000 },
						],
					},
				},
			}),
			"utf8",
		);
		const emitted: ServerMessage[] = [];
		let capturedSink: any = null;
		const mockDriver = {
			id: "mock",
			name: "Mock Driver",
			createSession: async () => "sess-1",
			resumeSession: async () => {},
			getActiveSessionId: () => "sess-1",
			sendPrompt: async (_prompt: string, _attach: any, sink: any) => {
				capturedSink = sink;
				sink.onTextDelta("回答");
			},
			abort: async () => {},
			dispose: () => {},
		} as any;

		const session = new UniversalSession({
			clientId: "multi-turn-stats-client",
			cwd: process.cwd(),
			agentDir: testAgentDir,
			send: (msg) => emitted.push(msg),
			store,
			driver: mockDriver,
		});

		await session.prompt("第一问");
		capturedSink.onTurnComplete({
			usage: {
				inputTokens: 1000,
				outputTokens: 200,
				cacheReadTokens: 500,
				cacheWriteTokens: 100,
				costUSD: 0.05,
			},
			costUSD: 0.05,
			model: "claude-3-7-sonnet-20250219",
		});

		session.flushSnapshot(true);
		let snapshots = emitted.filter((m): m is Extract<ServerMessage, { type: "snapshot" }> => m.type === "snapshot");
		let state = snapshots[snapshots.length - 1].state;

		expect(state.stats.totalMessages).toBe(2);
		expect(state.stats.tokens.input).toBe(1000);
		expect(state.stats.tokens.output).toBe(200);
		expect(state.stats.tokens.cacheRead).toBe(500);
		expect(state.stats.tokens.cacheWrite).toBe(100);
		expect(state.stats.tokens.total).toBe(1200);
		expect(state.stats.cost).toBe(0.05);

		expect(state.stats.contextUsage.tokens).toBe(1800);
		expect(state.stats.contextUsage.contextWindow).toBe(200_000);
		expect(state.stats.contextUsage.percent).toBe(1);

		emitted.length = 0;
		await session.prompt("第二问");
		capturedSink.onTurnComplete({
			usage: {
				inputTokens: 2000,
				outputTokens: 300,
				cacheReadTokens: 1500,
				cacheWriteTokens: 0,
				costUSD: 0.08,
			},
			costUSD: 0.08,
			model: "claude-3-7-sonnet-20250219",
		});

		session.flushSnapshot(true);
		snapshots = emitted.filter((m): m is Extract<ServerMessage, { type: "snapshot" }> => m.type === "snapshot");
		state = snapshots[snapshots.length - 1].state;

		expect(state.stats.totalMessages).toBe(4);
		expect(state.stats.tokens.input).toBe(3000);
		expect(state.stats.tokens.output).toBe(500);
		expect(state.stats.tokens.cacheRead).toBe(2000);
		expect(state.stats.tokens.total).toBe(3500);
		expect(state.stats.cost).toBeCloseTo(0.13, 5);

		expect(state.stats.contextUsage.tokens).toBe(3800);
		expect(state.stats.contextUsage.percent).toBe(2);

		session.dispose();
	});

	it("ClaudeCodeDriver 的真实 NDJSON result 事件正确解析出成本与 Token，并由底座吸收", async () => {
		writeFileSync(
			join(testAgentDir, "models.json"),
			JSON.stringify({
				providers: {
					anthropic: {
						models: [
							{ id: "default", contextWindow: 200_000 },
							{ id: "claude-sonnet-4-6", contextWindow: 200_000 },
						],
					},
				},
			}),
			"utf8",
		);
		const emitted: ServerMessage[] = [];
		const driver = new ClaudeCodeDriver(process.cwd(), { agentDir: testAgentDir });
		let sink: any;
		vi.spyOn(driver, "sendPrompt").mockImplementation(async (_prompt, _attachments, turnSink) => {
			sink = turnSink;
		});
		const session = new UniversalSession({
			clientId: "claude-ndjson-client",
			cwd: process.cwd(),
			agentDir: testAgentDir,
			send: (msg) => emitted.push(msg),
			store,
			driver,
		});

		await session.prompt("测试问题");

		const activeTools = new Map<string, string>();
		expect(sink).toBeDefined();

		(driver as any).handleClaudeEvent(
			{
				type: "result",
				is_error: false,
				result: "执行完毕",
				total_cost_usd: 0.14285,
				usage: {
					input_tokens: 47500,
					output_tokens: 15,
					cache_read_input_tokens: 20000,
					cache_creation_input_tokens: 5000,
				},
				model: "claude-sonnet-4-6",
			},
			sink,
			activeTools,
		);

		session.flushSnapshot(true);
		const snapshots = emitted.filter((m): m is Extract<ServerMessage, { type: "snapshot" }> => m.type === "snapshot");
		const state: UiState = snapshots[snapshots.length - 1].state;

		expect(state.stats.cost).toBeCloseTo(0.14285, 5);
		expect(state.stats.tokens.input).toBe(47500);
		expect(state.stats.tokens.output).toBe(15);
		expect(state.stats.tokens.cacheRead).toBe(20000);
		expect(state.stats.tokens.cacheWrite).toBe(5000);
		expect(state.stats.contextUsage.tokens).toBe(47500 + 20000 + 5000 + 15);
		expect(state.stats.contextUsage.percent).toBe(36);

		session.dispose();
	}, 15000);

	it("ClaudeCodeDriver 以最后一条 assistant 的 usage 作为上下文占用，并从 modelUsage 学到窗口", async () => {
		const emitted: ServerMessage[] = [];
		const driver = new ClaudeCodeDriver(process.cwd(), { agentDir: testAgentDir });
		let sink: any;
		vi.spyOn(driver, "sendPrompt").mockImplementation(async (_prompt, _attachments, turnSink) => {
			sink = turnSink;
		});
		const session = new UniversalSession({
			clientId: "claude-occupancy-client",
			cwd: process.cwd(),
			agentDir: testAgentDir,
			send: (msg) => emitted.push(msg),
			store,
			driver,
		});

		await session.prompt("测试问题");

		// 两次工具调用回合：`result.usage` 是两轮累加值，只有最后一条 assistant 的
		// usage 才是真实上下文占用（input + cache + output）。
		for (const usage of [
			{ input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 900, cache_creation_input_tokens: 90 },
			{ input_tokens: 20, output_tokens: 8, cache_read_input_tokens: 950, cache_creation_input_tokens: 100 },
		]) {
			(driver as any).handleClaudeEvent(
				{ type: "assistant", message: { role: "assistant", content: [], usage } },
				sink,
			);
		}
		(driver as any).handleClaudeEvent(
			{
				type: "result",
				is_error: false,
				result: "执行完毕",
				total_cost_usd: 0.02,
				usage: {
					input_tokens: 30,
					output_tokens: 13,
					cache_read_input_tokens: 1850,
					cache_creation_input_tokens: 190,
				},
				modelUsage: { "claude-sonnet-4-6": { contextWindow: 200_000, costUSD: 0.02 } },
				model: "claude-sonnet-4-6",
			},
			sink,
		);

		session.flushSnapshot(true);
		const snapshots = emitted.filter((m): m is Extract<ServerMessage, { type: "snapshot" }> => m.type === "snapshot");
		const state: UiState = snapshots[snapshots.length - 1].state;

		expect(state.stats.contextUsage.tokens).toBe(20 + 8 + 950 + 100);
		expect(state.stats.contextUsage.contextWindow).toBe(200_000);
		expect(state.stats.contextUsage.percent).toBe(1);

		session.dispose();
	}, 15000);

	it("跨会话切换时，底栏统计数据独立隔离与恢复", async () => {
		const emitted: ServerMessage[] = [];
		let capturedSink: any = null;
		const mockDriver = {
			id: "mock",
			name: "Mock Driver",
			createSession: async () => `sess-${Date.now()}`,
			resumeSession: async () => {},
			getActiveSessionId: () => "sess-1",
			sendPrompt: async (_prompt: string, _attach: any, sink: any) => {
				capturedSink = sink;
			},
			abort: async () => {},
			dispose: () => {},
		} as any;

		const session = new UniversalSession({
			clientId: "switch-conv-stats-client",
			cwd: process.cwd(),
			agentDir: testAgentDir,
			send: (msg) => emitted.push(msg),
			store,
			driver: mockDriver,
		});

		await session.prompt("会话 1 问题");
		capturedSink.onTurnComplete({
			usage: { inputTokens: 500, outputTokens: 100, costUSD: 0.02 },
			costUSD: 0.02,
		});
		session.flushSnapshot(true);
		const conv1Id = (session as any).activeConvId;

		let state = emitted.filter((m): m is Extract<ServerMessage, { type: "snapshot" }> => m.type === "snapshot").pop()!
			.state;
		expect(state.stats.cost).toBe(0.02);

		await session.newChat();
		session.flushSnapshot(true);
		state = emitted.filter((m): m is Extract<ServerMessage, { type: "snapshot" }> => m.type === "snapshot").pop()!
			.state;
		expect(state.stats.cost).toBe(0);

		await session.switchConversation(conv1Id);
		session.flushSnapshot(true);
		state = emitted.filter((m): m is Extract<ServerMessage, { type: "snapshot" }> => m.type === "snapshot").pop()!
			.state;
		expect(state.stats.cost).toBe(0.02);

		session.dispose();
	});

	it("累计口径的成本读数按对话取差分：同一读数重复上报不重复计，回退时以读数为增量", async () => {
		const emitted: ServerMessage[] = [];
		let capturedSink: any = null;
		const mockDriver = {
			id: "mock",
			name: "Mock Driver",
			createSession: async () => "sess-cost",
			resumeSession: async () => {},
			getActiveSessionId: () => "sess-cost",
			sendPrompt: async (_prompt: string, _attach: any, sink: any) => {
				capturedSink = sink;
			},
			abort: async () => {},
			dispose: () => {},
		} as any;
		const session = new UniversalSession({
			clientId: "cumulative-cost-client",
			cwd: process.cwd(),
			agentDir: testAgentDir,
			send: (msg) => emitted.push(msg),
			store,
			driver: mockDriver,
		});
		const costNow = () =>
			emitted.filter((m): m is Extract<ServerMessage, { type: "snapshot" }> => m.type === "snapshot").pop()!.state.stats
				.cost;

		// 第一轮：引擎报会话累计 0.50
		await session.prompt("第一问");
		capturedSink.onTurnComplete({ usage: { costUSD: 0.5, costBasis: "cumulative" } });
		session.flushSnapshot(true);
		expect(costNow()).toBeCloseTo(0.5, 10);

		// 第二轮：引擎的累计值没变（同一读数）→ 本回合成本 0
		await session.prompt("第二问");
		capturedSink.onTurnComplete({ usage: { costUSD: 0.5, costBasis: "cumulative" } });
		session.flushSnapshot(true);
		expect(costNow()).toBeCloseTo(0.5, 10);

		// 第三轮：累计值涨到 0.80 → 本回合 0.30
		await session.prompt("第三问");
		capturedSink.onTurnComplete({ usage: { costUSD: 0.8, costBasis: "cumulative" } });
		session.flushSnapshot(true);
		expect(costNow()).toBeCloseTo(0.8, 10);

		// 第四轮：计数器被重置（读数 0.08 < 上次 0.80）→ 读数本身就是增量
		await session.prompt("第四问");
		capturedSink.onTurnComplete({ usage: { costUSD: 0.08, costBasis: "cumulative" } });
		session.flushSnapshot(true);
		expect(costNow()).toBeCloseTo(0.88, 10);

		session.dispose();
	});
});
