import { describe, expect, it } from "vitest";
import {
	applySessionCompactionEvent,
	compactionView,
	markQueuedCompaction,
} from "../../packages/keel/src/app/session-compaction.js";
import { Conversation } from "../../packages/keel/src/kernel/conversation/index.js";
import { conversationViewFromSession } from "../../packages/keel/src/adapters/sdk/view.js";

/**
 * #1042：「正在压缩上下文」横幅的数据链 ——
 * SDK 事件 → `conv.compaction` → 快照 `state.compaction`（前端 `MessageList` 已读）。
 */

function conv(): Conversation {
	return new Conversation({
		id: "c1",
		clientId: "client-1",
		cwd: "/work",
		kind: "user",
		createdAt: 1,
	});
}

describe("压缩门态：SDK 事件 → 对话", () => {
	it("compaction_start 置位（reason 原样、startedAt 用传入时钟）", () => {
		const c = conv();
		expect(applySessionCompactionEvent(c, { type: "compaction_start", reason: "threshold" }, 1000)).toBe(true);
		expect(c.compaction).toEqual({ reason: "threshold", startedAt: 1000 });
		expect(compactionView(c)).toEqual({ reason: "threshold", startedAt: 1000 });
	});

	it("重复的 start（同 reason / startedAt）不再出帧，compaction_end 清空", () => {
		const c = conv();
		applySessionCompactionEvent(c, { type: "compaction_start", reason: "manual" }, 1000);
		expect(applySessionCompactionEvent(c, { type: "compaction_start", reason: "manual" }, 1000)).toBe(false);
		expect(applySessionCompactionEvent(c, { type: "compaction_end", aborted: false }, 2000)).toBe(true);
		expect(c.compaction).toBeNull();
		expect(compactionView(c)).toBeNull();
		// 已经空了再来一次 end：不算变化
		expect(applySessionCompactionEvent(c, { type: "compaction_end" }, 3000)).toBe(false);
	});

	it("别的会话事件不碰门态", () => {
		const c = conv();
		expect(applySessionCompactionEvent(c, { type: "agent_start" }, 1)).toBe(false);
		expect(applySessionCompactionEvent(c, undefined, 1)).toBe(false);
		expect(c.compaction).toBeNull();
	});

	it("缺 reason 的 start 按 manual 记（SDK 老版本不发 reason）", () => {
		const c = conv();
		applySessionCompactionEvent(c, { type: "compaction_start" }, 5);
		expect(c.compaction).toEqual({ reason: "manual", startedAt: 5 });
	});

	it("工具请求的压缩可以先关门（SDK 事件还没到）", () => {
		const c = conv();
		expect(markQueuedCompaction(c, "manual", 42)).toBe(true);
		expect(c.compaction).toEqual({ reason: "manual", startedAt: 42 });
	});
});

describe("压缩门态：快照投影", () => {
	it("会话视图带 compaction，组帧据此出横幅", () => {
		const c = conv();
		applySessionCompactionEvent(c, { type: "compaction_start", reason: "overflow" }, 99);
		const view = conversationViewFromSession(c, undefined);
		expect(view.compaction).toEqual({ reason: "overflow", startedAt: 99 });
	});

	it("没在压缩时视图给 null", () => {
		expect(conversationViewFromSession(conv(), undefined).compaction).toBeNull();
	});
});
