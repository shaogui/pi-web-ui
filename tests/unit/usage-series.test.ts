import { describe, expect, it } from "vitest";
import {
	appendUsageSample,
	maxOf,
	sameUsageSample,
	summarizeUsage,
	usageChart,
	usagePoints,
	usageSampleOf,
	USAGE_SAMPLE_LIMIT,
	type UsageSample,
} from "../../web/src/usage-series.js";

function sample(overrides: Partial<UsageSample> = {}): UsageSample {
	return {
		t: 1000,
		engine: "pi",
		cost: 0,
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		contextTokens: 0,
		...overrides,
	};
}

describe("usageSampleOf（stats → 采样）", () => {
	it("读出累计费用 / token / 上下文，缺字段与非法值按 0", () => {
		const out = usageSampleOf(
			"claude",
			{
				cost: 0.25,
				tokens: { input: 100, output: 20, cacheRead: 300, cacheWrite: 0 },
				contextUsage: { tokens: 4096 },
			},
			42,
		);
		expect(out).toEqual({
			t: 42,
			engine: "claude",
			cost: 0.25,
			input: 100,
			output: 20,
			cacheRead: 300,
			cacheWrite: 0,
			contextTokens: 4096,
		});
		expect(usageSampleOf("", { cost: Number.NaN, tokens: { input: -5 }, contextUsage: { tokens: null } }, 1)).toEqual({
			t: 1,
			engine: "pi",
			cost: 0,
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			contextTokens: 0,
		});
	});
});

describe("appendUsageSample（采样去重与上限）", () => {
	it("读数没变就不记（返回同一个数组引用，订阅者不必重渲染）", () => {
		const list = [sample({ cost: 0.1 })];
		expect(appendUsageSample(list, sample({ cost: 0.1, t: 2000 }))).toBe(list);
		expect(sameUsageSample(list[0], sample({ cost: 0.1, t: 9999 }))).toBe(true);
	});

	it("读数变了就追加，超出上限丢最早的", () => {
		const list = [sample({ cost: 0.1 })];
		const next = appendUsageSample(list, sample({ cost: 0.2, t: 2000 }));
		expect(next).toHaveLength(2);
		expect(next).not.toBe(list);
		let rolling: UsageSample[] = [];
		for (let i = 0; i < USAGE_SAMPLE_LIMIT + 5; i++) rolling = appendUsageSample(rolling, sample({ t: i, cost: i }));
		expect(rolling).toHaveLength(USAGE_SAMPLE_LIMIT);
		expect(rolling[rolling.length - 1].t).toBe(USAGE_SAMPLE_LIMIT + 4);
		expect(rolling[0].t).toBe(5);
	});
});

describe("usagePoints（增量 / 总量）", () => {
	const list = [
		sample({ t: 1, cost: 0.1, input: 100, output: 10, contextTokens: 1000 }),
		sample({ t: 2, cost: 0.3, input: 250, output: 30, contextTokens: 3000 }),
	];

	it("总量：读数原样（上下文是水平值）", () => {
		const points = usagePoints(list, "total");
		expect(points.map((p) => p.values.cost)).toEqual([0.1, 0.3]);
		expect(points.map((p) => p.values.contextTokens)).toEqual([1000, 3000]);
	});

	it("增量：与同引擎上一条差分，首条没有基线按 0", () => {
		const points = usagePoints(list, "delta");
		expect(points[0].values.cost).toBe(0);
		expect(points[1].values.cost).toBeCloseTo(0.2, 10);
		expect(points[1].values.input).toBe(150);
		// 上下文是水平值，不做差分
		expect(points.map((p) => p.values.contextTokens)).toEqual([1000, 3000]);
	});

	it("增量：计数器回退（压缩 / 换会话）不产出负数", () => {
		const points = usagePoints([sample({ cost: 0.9 }), sample({ t: 2, cost: 0.2 })], "delta");
		expect(points[1].values.cost).toBe(0);
	});

	it("增量基线按引擎分开：换引擎不把新引擎的累计值算成负数", () => {
		const points = usagePoints(
			[sample({ engine: "pi", cost: 1 }), sample({ engine: "claude", t: 2, cost: 0.05 })],
			"delta",
		);
		expect(points.map((p) => p.values.cost)).toEqual([0, 0]);
	});
});

describe("usageChart（多引擎曲线）", () => {
	const list = [
		sample({ engine: "pi", t: 1, cost: 0.1, input: 100, contextTokens: 1000 }),
		sample({ engine: "claude", t: 2, cost: 0.4, input: 400, contextTokens: 5000 }),
		sample({ engine: "pi", t: 3, cost: 0.2, input: 150, contextTokens: 1500 }),
	];

	it("总量：可加指标按引擎最新值相加，上下文取本点读数", () => {
		const chart = usageChart(list, { mode: "total", metrics: ["cost", "contextTokens"] });
		expect(chart.count).toBe(3);
		expect(chart.times).toEqual([1, 2, 3]);
		expect(chart.series[0].values[0]).toBeCloseTo(0.1, 10);
		expect(chart.series[0].values[1]).toBeCloseTo(0.5, 10);
		expect(chart.series[0].values[2]).toBeCloseTo(0.6, 10);
		expect(chart.series[1].values).toEqual([1000, 5000, 1500]);
	});

	it("按引擎过滤只留该引擎的点", () => {
		const chart = usageChart(list, { mode: "total", engines: ["pi"], metrics: ["cost"] });
		expect(chart.count).toBe(2);
		expect(chart.series[0].values).toEqual([0.1, 0.2]);
	});

	it("增量：只累加本点变化的那一个引擎", () => {
		const chart = usageChart(list, { mode: "delta", metrics: ["cost", "input"] });
		expect(chart.series[0].values).toEqual([0, 0, 0.1]);
		expect(chart.series[1].values).toEqual([0, 0, 50]);
	});

	it("空输入给出空曲线而不是崩", () => {
		const chart = usageChart([], { mode: "total" });
		expect(chart.count).toBe(0);
		expect(chart.series.every((line) => line.values.length === 0)).toBe(true);
		expect(maxOf([])).toBe(0);
	});
});

describe("summarizeUsage（按引擎汇总）", () => {
	const list = [
		sample({
			engine: "pi",
			t: 1,
			cost: 0.1,
			input: 100,
			output: 10,
			cacheRead: 500,
			cacheWrite: 0,
			contextTokens: 1000,
		}),
		sample({
			engine: "pi",
			t: 2,
			cost: 0.3,
			input: 250,
			output: 30,
			cacheRead: 700,
			cacheWrite: 20,
			contextTokens: 3000,
		}),
		sample({ engine: "claude", t: 3, cost: 0.05, input: 40, output: 5, contextTokens: 800 }),
	];

	it("总量：每个引擎取最后一条读数", () => {
		const rows = summarizeUsage(list, "total");
		expect(rows.map((row) => row.engine)).toEqual(["pi", "claude"]);
		expect(rows[0]).toMatchObject({ samples: 2, cost: 0.3, input: 250, output: 30, cacheRead: 700, cacheWrite: 20 });
		expect(rows[1]).toMatchObject({ samples: 1, cost: 0.05, contextTokens: 800 });
	});

	it("增量：按点求和，首条没有基线算 0", () => {
		const rows = summarizeUsage(list, "delta");
		expect(rows[0].cost).toBeCloseTo(0.2, 10);
		expect(rows[0]).toMatchObject({ input: 150, output: 20, cacheRead: 200, cacheWrite: 20 });
		expect(rows[1]).toMatchObject({ cost: 0, input: 0 });
	});
});
