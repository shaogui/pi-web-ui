import { describe, expect, it } from "vitest";
import { turnCostOf } from "../../server/universal/turn-cost.js";

describe("turnCostOf（引擎成本口径 → 本回合增量）", () => {
	it("本回合口径：读数就是增量", () => {
		expect(turnCostOf({ reading: { usd: 0.25 }, spentUSD: 3 }).costUSD).toBe(0.25);
		expect(turnCostOf({ reading: { usd: 0.25, basis: "per-turn" }, spentUSD: 3 })).toEqual({ costUSD: 0.25 });
	});

	it("累计口径：取与上次读数的差分，并回传新基线", () => {
		const result = turnCostOf({ reading: { usd: 0.5, basis: "cumulative" }, spentUSD: 0.2, lastCumulativeUSD: 0.2 });
		expect(result.costUSD).toBeCloseTo(0.3, 10);
		expect(result.lastCumulativeUSD).toBe(0.5);
	});

	it("累计口径：读数没变（同一回合重复上报）不重复计", () => {
		const once = turnCostOf({ reading: { usd: 0.5, basis: "cumulative" }, spentUSD: 0.2, lastCumulativeUSD: 0.2 });
		expect(once.costUSD).toBeCloseTo(0.3, 10);
		// 第二次收到同一个累计值：基线已经是 0.5，增量为 0
		expect(
			turnCostOf({ reading: { usd: 0.5, basis: "cumulative" }, spentUSD: 0.5, lastCumulativeUSD: 0.5 }).costUSD,
		).toBe(0);
	});

	it("累计口径：计数器被重置（读数变小）时读数本身就是增量", () => {
		expect(turnCostOf({ reading: { usd: 0.08, basis: "cumulative" }, spentUSD: 1.2, lastCumulativeUSD: 1.2 })).toEqual({
			costUSD: 0.08,
			lastCumulativeUSD: 0.08,
		});
	});

	it("累计口径：进程重启后第一次读数以「已累计成本」为基线，不重复计历史", () => {
		// 重启前已累计 0.9；引擎的累计值接着旧转录到 1.1 → 本回合只算 0.2
		expect(turnCostOf({ reading: { usd: 1.1, basis: "cumulative" }, spentUSD: 0.9 }).costUSD).toBeCloseTo(0.2, 10);
	});

	it("没有读数、NaN、负数一律记 0", () => {
		expect(turnCostOf({ reading: {}, spentUSD: 1 }).costUSD).toBe(0);
		expect(turnCostOf({ reading: { usd: Number.NaN }, spentUSD: 1 }).costUSD).toBe(0);
		expect(turnCostOf({ reading: { usd: -1 }, spentUSD: 1 }).costUSD).toBe(0);
	});
});
