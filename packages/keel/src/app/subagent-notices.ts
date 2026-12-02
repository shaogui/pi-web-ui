/**
 * 子代理完成通知的批量投递（单源）。
 *
 * 为什么单独成模块：这条链路最容易「静默丢」（#1043）——投递失败被吞、账本却先记 `notifiedAt`、
 * 60 秒熔断直接 `return`。三件事都要求「投递结果」与「排队/顺延」被测到，所以把排队、渲染、
 * 熔断顺延与提交点收在这里，由 `app/subagent-runtime.ts` 注入账本与投递口。
 *
 * 语义（每条都有回归）：
 * 1. **提交点在后**：先 `record`（不带 notifiedAt）→ 真送进去才 `markNotified`；失败 `markNotifyFailed` 且发 warning。
 * 2. **熔断顺延不丢**：同一父对话 60 秒内超过 2 批时，本批挂回队列、窗口过去再投，不 `return` 丢掉。
 * 3. **一批只发一条消息**：400ms 内到达的多个子代理完成合并成一条（老口径，别退化成 N 条）。
 */

export interface SubagentNoticeItem {
	id: string;
	type: string;
	title: string;
	state: "done" | "failed";
	output: string;
	error?: string;
}

export interface SubagentNoticeOptions {
	now(): number;
	/** 投递口：`noteConversation(parentId, text)`；抛错 = 没送进去（不写 notifiedAt）。 */
	deliver(parentId: string, text: string): Promise<void>;
	/** 账本提交点：真的送进去那一刻。 */
	markNotified(runId: string): void;
	/** 账本留痕：没送进去的原因与次数。 */
	markNotifyFailed(runId: string, reason: string): void;
	/** 把完成事实补写进账本（**不带** notifiedAt）。 */
	record(item: SubagentNoticeItem, parentId: string, cwd: string, now: number): void;
	/** 投递失败时给用户的可见提示。 */
	warn(text: string, textEn: string): void;
	/** 合并窗口（毫秒）：这段时间内到达的完成通知合并成一条。 */
	batchDelayMs?: number;
	/** 熔断窗口与上限：窗口内超过上限的那批顺延到窗口末再投。 */
	burstWindowMs?: number;
	burstMax?: number;
}

export interface SubagentNotices {
	/** 记一笔完成通知（同一父对话的会合并）。`isDisposed`/`cwd` 在入队那一刻固定。 */
	enqueue(input: { parentId: string; cwd: string; isDisposed: () => boolean; item: SubagentNoticeItem }): void;
	/** 待投批次数（诊断 / 测试用）。 */
	pending(): number;
}

interface PendingBatch {
	cwd: string;
	isDisposed: () => boolean;
	items: SubagentNoticeItem[];
	timer?: ReturnType<typeof setTimeout>;
}

const DEFAULT_BATCH_DELAY_MS = 400;
const DEFAULT_BURST_WINDOW_MS = 60_000;
const DEFAULT_BURST_MAX = 2;

/** 通知正文（转录里能 `grep` 到的稳定标题；历史上有 32 条同款）。 */
export const SUBAGENT_NOTICE_HEADER = "[子代理执行完成通知]";

export function renderSubagentNotice(items: readonly SubagentNoticeItem[]): string {
	const lines: string[] = [`${SUBAGENT_NOTICE_HEADER} 共有 ${items.length} 个子代理已完成：`, ""];
	for (const item of items) {
		const badge = item.state === "done" ? "✅ 正常完成" : `❌ 执行失败${item.error ? `（${item.error}）` : ""}`;
		lines.push(`- **${item.id}**（${item.type} · ${item.title}）— ${badge}`);
		const summary = item.output.trim().slice(-500);
		if (summary) {
			lines.push(`  - 产出摘要:`);
			lines.push(`  > ${summary.replace(/\r?\n/g, "\n  > ")}`);
		}
	}
	return lines.join("\n");
}

export function createSubagentNotices(options: SubagentNoticeOptions): SubagentNotices {
	const batchDelayMs = options.batchDelayMs ?? DEFAULT_BATCH_DELAY_MS;
	const burstWindowMs = options.burstWindowMs ?? DEFAULT_BURST_WINDOW_MS;
	const burstMax = options.burstMax ?? DEFAULT_BURST_MAX;
	const batches = new Map<string, PendingBatch>();
	const bursts = new Map<string, { count: number; lastAt: number }>();

	const schedule = (parentId: string, batch: PendingBatch, delayMs: number): void => {
		if (batch.timer) clearTimeout(batch.timer);
		batch.timer = setTimeout(() => flush(parentId), Math.max(0, delayMs));
		batch.timer.unref?.();
	};

	const flush = (parentId: string): void => {
		const batch = batches.get(parentId);
		if (!batch) return;
		if (batch.timer) clearTimeout(batch.timer);
		batches.delete(parentId);
		if (batch.items.length === 0 || batch.isDisposed()) return;

		const now = options.now();
		const burst = bursts.get(parentId);
		const inWindow = burst !== undefined && now - burst.lastAt < burstWindowMs;
		const count = inWindow ? burst.count + 1 : 1;
		bursts.set(parentId, { count, lastAt: now });
		if (count > burstMax) {
			// 熔断顺延（#1043）：挂回队列，窗口过去再投；绝不 `return` 丢掉。
			const wait = Math.max(1_000, burstWindowMs - (now - (burst?.lastAt ?? now)));
			const held = batches.get(parentId);
			if (held) {
				held.items.push(...batch.items);
				held.cwd = batch.cwd;
				held.isDisposed = batch.isDisposed;
				schedule(parentId, held, wait);
			} else {
				const requeued: PendingBatch = { ...batch };
				batches.set(parentId, requeued);
				schedule(parentId, requeued, wait);
			}
			return;
		}

		for (const item of batch.items) options.record(item, parentId, batch.cwd, now);
		const text = renderSubagentNotice(batch.items);
		// `notifiedAt` 只在真的送进去之后写：先记账再投递正是「账本说有、转录里没有」的根。
		void (async () => {
			try {
				await options.deliver(parentId, text);
				for (const item of batch.items) options.markNotified(item.id);
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error);
				for (const item of batch.items) options.markNotifyFailed(item.id, reason);
				options.warn(
					`子代理完成通知未能投递（${batch.items.length} 个）：${reason}`,
					`Subagent completion notice could not be delivered (${batch.items.length}): ${reason}`,
				);
			}
		})();
	};

	return {
		enqueue({ parentId, cwd, isDisposed, item }): void {
			let batch = batches.get(parentId);
			if (!batch) {
				batch = { cwd, isDisposed, items: [] };
				batches.set(parentId, batch);
			}
			batch.cwd = cwd;
			batch.isDisposed = isDisposed;
			batch.items.push(item);
			schedule(parentId, batch, batchDelayMs);
		},
		pending: () => batches.size,
	};
}
