import { describe, expect, it } from "vitest";
import {
	cycleTerminalTab,
	groupTerminalTabs,
	moveTerminalTab,
	normalizeTerminalTabOrder,
	orderTerminalTabs,
	terminalTabKey,
} from "../../web/src/terminal-tabs";

describe("终端标签身份与顺序", () => {
	it("客户端和会话终端即使 id 相同也不会碰撞", () => {
		expect(terminalTabKey({ id: "same", ownerKind: "client" })).not.toBe(
			terminalTabKey({ id: "same", ownerKind: "conversation", conversationId: "c1" }),
		);
	});

	it("权威列表变化时保留旧顺序、去掉失联标签并追加新标签", () => {
		const tabs = [{ key: "a" }, { key: "b" }, { key: "c" }, { key: "d" }];
		expect(normalizeTerminalTabOrder(["c", "gone", "a", "c"], tabs)).toEqual(["c", "a", "b", "d"]);
		expect(orderTerminalTabs(tabs, ["c", "a"]).map((tab) => tab.key)).toEqual(["c", "a", "b", "d"]);
	});

	it("可见顺序始终先用户终端、再 AI bash，与快捷键循环一致", () => {
		expect(
			groupTerminalTabs([
				{ key: "agent", agentBash: true },
				{ key: "user-a", agentBash: false },
				{ key: "user-b" },
			]).map((tab) => tab.key),
		).toEqual(["user-a", "user-b", "agent"]);
	});

	it("拖动到目标前或后都会移动原标签且不复制", () => {
		expect(moveTerminalTab(["a", "b", "c"], "a", "c")).toEqual(["b", "a", "c"]);
		expect(moveTerminalTab(["a", "b", "c"], "a", "c", true)).toEqual(["b", "c", "a"]);
		expect(moveTerminalTab(["a", "b", "c"], "missing", "c")).toEqual(["a", "b", "c"]);
	});

	it("快捷键循环切换并在没有有效活动标签时选择首尾", () => {
		expect(cycleTerminalTab(["a", "b", "c"], "b", "next")).toBe("c");
		expect(cycleTerminalTab(["a", "b", "c"], "a", "previous")).toBe("c");
		expect(cycleTerminalTab(["a", "b", "c"], undefined, "next")).toBe("a");
		expect(cycleTerminalTab(["a", "b", "c"], "gone", "previous")).toBe("c");
		expect(cycleTerminalTab([], undefined, "next")).toBeUndefined();
	});
});
