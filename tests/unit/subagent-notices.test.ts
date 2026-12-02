import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createSubagentNotices,
	renderSubagentNotice,
	SUBAGENT_NOTICE_HEADER,
	type SubagentNoticeItem,
} from "../../packages/keel/src/app/subagent-notices.js";

/**
 * #1043：子代理完成通知的三条静默丢法（失败被吞、账本先记已通知、熔断直接丢）都要被守卫住。
 */

function item(id: string, over: Partial<SubagentNoticeItem> = {}): SubagentNoticeItem {
	return { id, type: "general", title: `任务 ${id}`, state: "done", output: `完成 ${id}`, ...over };
}

interface Harness {
	notices: ReturnType<typeof createSubagentNotices>;
	delivered: { parentId: string; text: string }[];
	notified: string[];
	failed: { runId: string; reason: string }[];
	recorded: string[];
	warns: string[];
	setDeliver(value: (parentId: string, text: string) => Promise<void>): void;
	advance(ms: number): Promise<void>;
}

function harness(options: { batchDelayMs?: number; burstWindowMs?: number; burstMax?: number } = {}): Harness {
	let clock = 0;
	let deliver: (parentId: string, text: string) => Promise<void> = async () => {};
	const delivered: { parentId: string; text: string }[] = [];
	const notified: string[] = [];
	const failed: { runId: string; reason: string }[] = [];
	const recorded: string[] = [];
	const warns: string[] = [];
	const notices = createSubagentNotices({
		now: () => clock,
		deliver: (parentId, text) => {
			delivered.push({ parentId, text });
			return deliver(parentId, text);
		},
		markNotified: (runId) => void notified.push(runId),
		markNotifyFailed: (runId, reason) => void failed.push({ runId, reason }),
		record: (row) => void recorded.push(row.id),
		warn: (text) => void warns.push(text),
		...options,
	});
	return {
		notices,
		delivered,
		notified,
		failed,
		recorded,
		warns,
		setDeliver: (value) => {
			deliver = value;
		},
		advance: async (ms) => {
			clock += ms;
			await vi.advanceTimersByTimeAsync(ms);
		},
	};
}

const enqueue = (h: Harness, id: string, parentId = "parent") =>
	h.notices.enqueue({ parentId, cwd: "/work", isDisposed: () => false, item: item(id) });

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
});

describe("子代理完成通知：正文", () => {
	it("带稳定标题、子代理身份与产出摘要", () => {
		const text = renderSubagentNotice([item("sa-1", { output: "第一行\n第二行" })]);
		expect(text).toContain(SUBAGENT_NOTICE_HEADER);
		expect(text).toContain("**sa-1**");
		expect(text).toContain("✅ 正常完成");
		expect(text).toContain("  > 第一行\n  > 第二行");
	});

	it("失败态带原因；摘要截到 500 字", () => {
		const text = renderSubagentNotice([item("sa-2", { state: "failed", error: "boom", output: "x".repeat(800) })]);
		expect(text).toContain("❌ 执行失败（boom）");
		expect(text.replace(/\s/g, "")).not.toContain("x".repeat(501));
	});
});

describe("子代理完成通知：投递与提交点（#1043）", () => {
	it("合并窗口内多条只发一次，并且成功后才记 notifiedAt", async () => {
		const h = harness();
		enqueue(h, "sa-1");
		enqueue(h, "sa-2");
		await h.advance(400);
		expect(h.delivered).toHaveLength(1);
		expect(h.delivered[0]?.text).toContain("**sa-1**");
		expect(h.delivered[0]?.text).toContain("**sa-2**");
		expect(h.recorded).toEqual(["sa-1", "sa-2"]);
		expect(h.notified).toEqual(["sa-1", "sa-2"]);
		expect(h.failed).toEqual([]);
	});

	it("投递失败：不记 notifiedAt，记失败原因，并且给用户一条 warning", async () => {
		const h = harness();
		h.setDeliver(async () => {
			throw new Error("conversation parent cannot accept a note in phase retired");
		});
		enqueue(h, "sa-3");
		await h.advance(400);
		expect(h.notified).toEqual([]);
		expect(h.failed).toEqual([{ runId: "sa-3", reason: "conversation parent cannot accept a note in phase retired" }]);
		expect(h.warns).toHaveLength(1);
		expect(h.warns[0]).toContain("未能投递（1 个）");
		expect(h.warns[0]).toContain("phase retired");
	});

	it("父对话已释放（disposed）时不投递，也不写账本", async () => {
		const h = harness();
		h.notices.enqueue({ parentId: "parent", cwd: "/work", isDisposed: () => true, item: item("sa-4") });
		await h.advance(400);
		expect(h.delivered).toEqual([]);
		expect(h.recorded).toEqual([]);
	});
});

describe("子代理完成通知：熔断顺延不丢（#1043）", () => {
	it("窗口内第 3 批不丢弃，而是等窗口过去再投", async () => {
		const h = harness({ batchDelayMs: 10, burstWindowMs: 60_000, burstMax: 2 });
		enqueue(h, "sa-1");
		await h.advance(10);
		enqueue(h, "sa-2");
		await h.advance(10);
		enqueue(h, "sa-3");
		await h.advance(10);
		// 前两批投出去了，第 3 批被顺延（不是丢掉）
		expect(h.delivered.map((d) => d.text.includes("**sa-3**"))).toEqual([false, false]);
		expect(h.notified).toEqual(["sa-1", "sa-2"]);
		await h.advance(61_000);
		expect(h.delivered).toHaveLength(3);
		expect(h.delivered[2]?.text).toContain("**sa-3**");
		expect(h.notified).toEqual(["sa-1", "sa-2", "sa-3"]);
		expect(h.failed).toEqual([]);
	});

	it("顺延期间又有新的完成：合并进同一批一起投", async () => {
		const h = harness({ batchDelayMs: 10, burstWindowMs: 60_000, burstMax: 2 });
		enqueue(h, "sa-1");
		await h.advance(10);
		enqueue(h, "sa-2");
		await h.advance(10);
		enqueue(h, "sa-3");
		await h.advance(10); // sa-3 进入顺延
		enqueue(h, "sa-4");
		await h.advance(10); // sa-4 落进被挂回的那批
		expect(h.delivered).toHaveLength(2);
		await h.advance(61_000);
		expect(h.delivered).toHaveLength(3);
		expect(h.delivered[2]?.text).toContain("**sa-3**");
		expect(h.delivered[2]?.text).toContain("**sa-4**");
		expect(h.notified).toEqual(["sa-1", "sa-2", "sa-3", "sa-4"]);
	});
});
