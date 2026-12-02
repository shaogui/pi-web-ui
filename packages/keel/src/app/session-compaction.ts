import type { Conversation, ConversationCompaction } from "../kernel/conversation/index.js";

/**
 * SDK 会话事件 → 对话的压缩门态（#1042 的单源）。
 *
 * 背景：0.126 起「正在压缩上下文」的横幅彻底没了——不是前端删了组件，而是服务端整条链路
 * `compaction_start/end → conv.compaction → 状态帧 compaction` 断了：`compactionBanner()` 零调用，
 * `compaction-state.ts` 成了孤儿。这里把「事件怎么翻译成门态」收成纯函数，出帧与 sidecar 都只读它的结果。
 */

/** SDK 会发的压缩事件（AgentSession 的 `subscribe`，见 SDK 的会话事件类型）。 */
type CompactionEvent =
	{ type: "compaction_start"; reason?: string } | { type: "compaction_end"; reason?: string; aborted?: boolean };

function isCompactionEvent(event: unknown): event is CompactionEvent {
	if (!event || typeof event !== "object") return false;
	const type = (event as { type?: unknown }).type;
	return type === "compaction_start" || type === "compaction_end";
}

function reasonOf(event: CompactionEvent): string {
	const reason = typeof event.reason === "string" && event.reason.trim() ? event.reason.trim() : "manual";
	return reason;
}

/**
 * 把一条会话事件落到对话的压缩门态上，返回「门态是否真的变了」——
 * 变了才需要重出一帧（SDK 会重复发，`reason` 相同的 start 不该再触发）。
 */
export function applySessionCompactionEvent(conv: Conversation, event: unknown, now = Date.now()): boolean {
	if (!isCompactionEvent(event)) return false;
	if (event.type === "compaction_start") {
		return conv.setCompaction({ reason: reasonOf(event), startedAt: now });
	}
	return conv.setCompaction(null);
}

/** 显式请求的压缩（工具 / 命令）：SDK 的 `compaction_start` 还没到，门先关上。 */
export function markQueuedCompaction(conv: Conversation, reason = "manual", now = Date.now()): boolean {
	return conv.setCompaction({ reason, startedAt: now });
}

/** 快照里的横幅投影：没在压缩就给 `null`（组帧时不写键）。 */
export function compactionView(conv: Conversation): ConversationCompaction | null {
	return conv.compaction;
}

/** 压缩 sidecar 的宿主端口（实现在 `server/compaction-state.ts`）：内核只认这三件事。 */
export interface CompactionMarkerPort {
	/** 压缩开始：落「上次压缩未完成」的标记（失败不该影响压缩本身）。 */
	mark(file: string, state: ConversationCompaction): void | Promise<void>;
	/** 压缩正常结束 / 取消：清掉标记。 */
	finish(file: string): void;
	/** 打开会话时消费一次：上次压缩被打断则返回它的原因。 */
	consume(file: string): ConversationCompaction | undefined;
}
