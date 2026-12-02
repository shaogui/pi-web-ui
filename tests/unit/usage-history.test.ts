// @vitest-environment jsdom
/**
 * 用量采样账本：只统计当前会话、只住浏览器（localStorage），读数不变就不记。
 *
 * 这一层是面板曲线的数据源，所以「重复帧不重复记」「跨刷新续上」「有上限」三条必须锁住：
 * 少了第一条曲线会被同一回合的重复帧拉平，少了第三条会无声地撑爆 localStorage 配额。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readUsageSamples, recordUsageSample, resetUsageHistory } from "../../web/src/usage-history.js";
import { USAGE_SAMPLE_LIMIT } from "../../web/src/usage-series.js";

const STORAGE_KEY = "pi-web-ui:usage-history:v1";

function stats(cost: number, input = 100, contextTokens = 1000) {
	return { cost, tokens: { input, output: 10, cacheRead: 0, cacheWrite: 0 }, contextUsage: { tokens: contextTokens } };
}

beforeEach(() => {
	localStorage.clear();
	resetUsageHistory();
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
	resetUsageHistory();
});

describe("用量采样账本", () => {
	it("快照里没 stats 的帧（桩状态 / 早期帧）不记 0 样本", () => {
		recordUsageSample({ conversationId: "c1", engine: "pi", stats: undefined, now: 1 });
		recordUsageSample({ conversationId: "", engine: "pi", stats: stats(0.1), now: 2 });
		expect(readUsageSamples("c1")).toEqual([]);
		expect(readUsageSamples("")).toEqual([]);
	});

	it("读数没变（同一帧重复出）不重复记", () => {
		recordUsageSample({ conversationId: "c1", engine: "pi", stats: stats(0.1), now: 1 });
		recordUsageSample({ conversationId: "c1", engine: "pi", stats: stats(0.1), now: 2 });
		expect(readUsageSamples("c1")).toHaveLength(1);
	});

	it("读数变了就追加，会话之间互不串台", () => {
		recordUsageSample({ conversationId: "c1", engine: "pi", stats: stats(0.1), now: 1 });
		recordUsageSample({ conversationId: "c1", engine: "pi", stats: stats(0.2), now: 2 });
		recordUsageSample({ conversationId: "c2", engine: "claude", stats: stats(0.9), now: 3 });
		expect(readUsageSamples("c1")).toHaveLength(2);
		expect(readUsageSamples("c2")).toHaveLength(1);
		expect(readUsageSamples("c2")[0].engine).toBe("claude");
		expect(readUsageSamples("missing")).toEqual([]);
	});

	it("写盘是防抖的，写进去后即使进程（页面）重来也能读回", () => {
		recordUsageSample({ conversationId: "c1", engine: "pi", stats: stats(0.1), now: 1 });
		expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
		vi.advanceTimersByTime(1000);
		const raw = localStorage.getItem(STORAGE_KEY);
		expect(raw).toBeTruthy();
		expect(JSON.parse(raw as string).c1).toHaveLength(1);
		// 模拟刷新：内存清空，只剩 localStorage
		resetUsageHistory();
		expect(readUsageSamples("c1")).toHaveLength(1);
	});

	it("坏数据当作没有历史，不抛", () => {
		localStorage.setItem(STORAGE_KEY, "{not json");
		expect(readUsageSamples("c1")).toEqual([]);
		localStorage.setItem(STORAGE_KEY, JSON.stringify({ c1: [{ t: 1 }] }));
		resetUsageHistory();
		expect(readUsageSamples("c1")).toEqual([]);
	});

	it("流式期间只有上下文在长：至少隔 2s、至少动 256 token 才记一条", () => {
		recordUsageSample({ conversationId: "c1", engine: "pi", stats: stats(0.1, 100, 1000), now: 0 });
		// 0.5s 后 +100 token：太密也太小
		recordUsageSample({ conversationId: "c1", engine: "pi", stats: stats(0.1, 100, 1100), now: 500 });
		expect(readUsageSamples("c1")).toHaveLength(1);
		// 3s 后 +500 token：记
		recordUsageSample({ conversationId: "c1", engine: "pi", stats: stats(0.1, 100, 1600), now: 3000 });
		expect(readUsageSamples("c1")).toHaveLength(2);
		// 4s 后只动 100 token：动得太小，仍不记
		recordUsageSample({ conversationId: "c1", engine: "pi", stats: stats(0.1, 100, 1700), now: 4000 });
		expect(readUsageSamples("c1")).toHaveLength(2);
		// 回合结束（费用变了）：一定记
		recordUsageSample({ conversationId: "c1", engine: "pi", stats: stats(0.2, 100, 1700), now: 4100 });
		expect(readUsageSamples("c1")).toHaveLength(3);
	});

	it("采样点数有上限，超出丢最早的", () => {
		for (let i = 0; i < USAGE_SAMPLE_LIMIT + 10; i++) {
			recordUsageSample({ conversationId: "c1", engine: "pi", stats: stats(i / 100), now: i });
		}
		const samples = readUsageSamples("c1");
		expect(samples).toHaveLength(USAGE_SAMPLE_LIMIT);
		expect(samples[samples.length - 1].t).toBe(USAGE_SAMPLE_LIMIT + 9);
	});
});
