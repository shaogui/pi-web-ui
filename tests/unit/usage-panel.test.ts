// @vitest-environment jsdom
/**
 * 底栏费用面板：按引擎汇总 + 增量/总量切换 + 曲线渲染。
 *
 * 这里只测**渲染契约**（用户在面板上看到什么），差分/汇总的数值口径在
 * `usage-series.test.ts` 里逐条锁。数据只住浏览器，所以测试直接用内存样本喂进去。
 */
import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { UsagePanel } from "../../web/src/components/UsagePanel.js";
import { BarItem } from "../../web/src/components/BarItem.js";
import { LanguageProvider } from "../../web/src/i18n.js";
import type { UiSlotEntry } from "../../web/src/ui-slots.js";
import type { ChatState } from "../../web/src/use-chat.js";
import type { UsageSample } from "../../web/src/usage-series.js";

function sample(overrides: Partial<UsageSample> = {}): UsageSample {
	return {
		t: 1_700_000_000_000,
		engine: "pi",
		cost: 0.1,
		input: 1000,
		output: 200,
		cacheRead: 4000,
		cacheWrite: 0,
		contextTokens: 12000,
		...overrides,
	};
}

const mounted: { root: Root; host: HTMLElement }[] = [];

function render(samples: readonly UsageSample[]) {
	localStorage.setItem("pi-web-ui:lang", "zh");
	const host = document.createElement("div");
	const anchorHost = document.createElement("button");
	document.body.append(host, anchorHost);
	const root = createRoot(host);
	act(() => {
		root.render(
			createElement(
				LanguageProvider,
				null,
				createElement(UsagePanel, { samples, anchor: { current: anchorHost }, onClose: () => {} }),
			),
		);
	});
	mounted.push({ root, host });
	const panel = document.querySelector<HTMLElement>(".usage-panel");
	if (!panel) throw new Error("usage panel not rendered");
	return panel;
}

afterEach(() => {
	for (const { root, host } of mounted.splice(0)) {
		act(() => root.unmount());
		host.remove();
	}
	document.querySelectorAll(".usage-panel").forEach((node) => node.remove());
});

describe("费用面板（用量 / 上下文曲线）", () => {
	it("按引擎汇总：每个引擎一行，费用与 token 明细都在", () => {
		const panel = render([
			sample({ t: 1, engine: "pi", cost: 0.1 }),
			sample({ t: 2, engine: "pi", cost: 0.3, input: 2000 }),
			sample({ t: 3, engine: "claude", cost: 0.05, contextTokens: 800 }),
		]);
		const rows = panel.querySelectorAll(".usage-panel-rows li");
		expect(rows).toHaveLength(2);
		expect(rows[0].getAttribute("data-engine")).toBe("pi");
		expect(rows[1].getAttribute("data-engine")).toBe("claude");
		// 总量口径：取该引擎最后一条读数
		expect(rows[0].querySelector(".usage-row-cost")?.textContent).toBe("$0.3");
		expect(rows[0].querySelector(".usage-row-detail")?.textContent).toContain("2K");
		expect(panel.querySelector(".usage-panel-total")?.textContent).toBe("$0.05");
	});

	it("增量口径：按点求和，首条没有基线不计", () => {
		const panel = render([sample({ t: 1, engine: "pi", cost: 0.1 }), sample({ t: 2, engine: "pi", cost: 0.3 })]);
		const modes = panel.querySelectorAll<HTMLButtonElement>(".usage-panel-modes button");
		act(() => modes[1].click());
		expect(panel.querySelector(".usage-row-cost")?.textContent).toBe("$0.2");
		expect(modes[1].getAttribute("aria-pressed")).toBe("true");
	});

	it("曲线：默认四条，点指标开关加一条；切换引擎只留该引擎的点", () => {
		const panel = render([
			sample({ t: 1, engine: "pi" }),
			sample({ t: 2, engine: "claude" }),
			sample({ t: 3, engine: "pi" }),
		]);
		expect(panel.querySelectorAll(".usage-chart polyline")).toHaveLength(4);
		act(() => panel.querySelector<HTMLButtonElement>('[data-metric="cacheRead"]')!.click());
		expect(panel.querySelectorAll(".usage-chart polyline")).toHaveLength(5);
		// 两个引擎时才有引擎筛选；选中后只影响曲线焦点，汇总表仍是全量
		const engines = panel.querySelectorAll<HTMLButtonElement>(".usage-panel-engines button");
		expect(engines).toHaveLength(3);
		act(() => engines[1].click());
		expect(engines[1].getAttribute("aria-pressed")).toBe("true");
		expect(panel.querySelectorAll(".usage-panel-rows li")).toHaveLength(2);
	});

	it("没有采样时给出说明而不是空图", () => {
		const panel = render([]);
		expect(panel.querySelector(".usage-panel-empty")).not.toBeNull();
		expect(panel.querySelector(".usage-chart")).toBeNull();
	});
});

describe("底栏费用格入口", () => {
	it("数字本身是开关：点开面板、再点收起", () => {
		localStorage.setItem("pi-web-ui:lang", "zh");
		const chat = {
			status: "open",
			ready: true,
			engine: "pi",
			state: {
				conversationId: "c1",
				cwd: "/workspace/demo",
				isStreaming: false,
				stats: {
					cost: 0.0123,
					totalMessages: 2,
					tokens: { input: 200, output: 20, cacheRead: 0, cacheWrite: 0, total: 220 },
					contextUsage: { tokens: 1500, contextWindow: 10000 },
				},
				queue: { steering: [], followUp: [] },
			},
			settings: {},
			bgServers: [],
			statuses: [],
			terminals: [],
			update: null,
			updatesAll: [],
		} as unknown as ChatState;
		const entry: UiSlotEntry = {
			id: "host:cost",
			slot: "bottombar",
			source: "host",
			label: "累计成本",
			kind: "badge",
			order: 11,
			align: "start",
			hidden: false,
			userOverrides: [],
			arrangedBy: [],
		};
		const host = document.createElement("div");
		document.body.append(host);
		const root = createRoot(host);
		act(() => {
			root.render(
				createElement(
					LanguageProvider,
					null,
					createElement(BarItem, { entry, bar: "bottom", chat, view: "chat", onViewChange: () => {} }),
				),
			);
		});
		mounted.push({ root, host });
		const toggle = host.querySelector<HTMLButtonElement>('[data-bar-item="host:cost"] .bar-item-cost-btn');
		expect(toggle).not.toBeNull();
		act(() => toggle!.click());
		expect(document.querySelector(".usage-panel")).not.toBeNull();
		act(() => toggle!.click());
		expect(document.querySelector(".usage-panel")).toBeNull();
	});
});
