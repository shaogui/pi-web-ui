// 「这条对话有哪些后台任务」的**单源派生**：只从转录里已发生的证据算出来 ——
//   1. 工具结果 details 里的 **job 行**（`details.job` / `details.jobs`，形状见 `BgJobRow`）：
//      `bash({background:true})`、`bg_task` 的 list/status 都发这一种，运行中也在；
//   2. 老转录里的插件快照（`details.task` / `details.tasks`，字段名不同，只为回放留着）；
//   3. 终态通知（`background-task-notification` custom 消息）：终态权威真值。
// 判别只看**形状**，不看工具名 —— 工具会改名（`bg_run` → `bg_task`），形状不会；
// 不另开状态机、不连注册表内部：工具把证据写进转录，转录就是可回放的唯一事实源。
// 后发生的证据覆盖先发生的（同一 id 后到者赢）；「已清除」只影响终态条目，运行中永远可见。
import type { BgTaskEntry } from "./bg-task-entry";
import { isTerminalBgStatus } from "./bg-task-entry";
import { parseBgTaskList, type BgTaskItem } from "./bg-task-list";
import {
	BG_TASK_NOTIFICATION_TYPE,
	bgTaskFromJobRow,
	bgTaskFromMessage,
	bgTaskFromSnapshot,
} from "./bg-task-notification";
import type { UiMessage } from "./types";

/**
 * 正文兑底只对这几个工具生效（老插件的 `bg_*` 五个 + 现在的 `bg_task`）。
 * 它们不是「判别条件」，只是「没有 details 时才允许猜」的限门 —— 形状才是主判据。
 */
const TEXT_FALLBACK_TOOL_NAMES: ReadonlySet<string> = new Set([
	"bg_run",
	"bg_status",
	"bg_logs",
	"bg_result",
	"bg_kill",
	"bg_task",
]);

export interface BgTaskCounts {
	running: number;
	/** 未清除的终态数（`collectBgTasks` 已经滤掉清除过的，所以它就是「有结果还没清」的计数）。 */
	finished: number;
}

function messageText(message: UiMessage): string {
	let out = "";
	for (const block of message.content) {
		if (block.type === "text" && typeof block.text === "string") out += `${out ? "\n" : ""}${block.text}`;
	}
	return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * 一条消息的 details 贡献的条目（可能 0 条、1 条或多条）。
 *
 * 顺序是有意的：**先规范 job 行，再老插件快照** —— 新转录里三种工具发的都是 job 行，
 * 老转录里才有 `task/tasks` 那一套。
 */
export function bgTaskEntriesFromDetails(details: unknown): BgTaskEntry[] {
	if (!isRecord(details)) return [];
	const out: BgTaskEntry[] = [];
	const single = bgTaskFromJobRow(details.job);
	if (single) out.push(single);
	if (Array.isArray(details.jobs)) {
		for (const item of details.jobs) {
			const entry = bgTaskFromJobRow(item);
			if (entry) out.push(entry);
		}
	}
	const legacy = bgTaskFromSnapshot(details.task);
	if (legacy) out.push(legacy);
	if (Array.isArray(details.tasks)) {
		for (const item of details.tasks) {
			const entry = bgTaskFromSnapshot(item);
			if (entry) out.push(entry);
		}
	}
	return out;
}

/** 列表文本（老插件的 `formatSnapshotList` 输出）→ 条目：只在没有 details 时兑底用。 */
export function bgTaskEntriesFromText(text: string): BgTaskEntry[] {
	return parseBgTaskList(text).map((item: BgTaskItem) => ({
		id: item.id,
		name: item.name || item.id,
		status: item.status,
		outputPath: item.outputPath,
		...(item.exitCode === undefined ? {} : { exitCode: item.exitCode }),
	}));
}

/**
 * 一条工具结果 → 条目（渲染层与转录派生层共用的**唯一入口**）。
 * 先读 details（形状判别，不认工具名）；没有 details 才按工具名限门 + 正文正则兑底。
 */
export function bgTaskEntriesFromToolResult(input: {
	toolName?: string;
	details?: unknown;
	text?: string;
}): BgTaskEntry[] {
	const byShape = bgTaskEntriesFromDetails(input.details);
	if (byShape.length > 0) return byShape;
	if (!input.toolName || !TEXT_FALLBACK_TOOL_NAMES.has(input.toolName)) return [];
	return bgTaskEntriesFromText(input.text ?? "");
}

/** 一条消息贡献的条目（可能 0 条、1 条或多条）。 */
export function bgTaskEntriesFromMessage(message: UiMessage): BgTaskEntry[] {
	if (message.role === "custom") {
		if (message.customType !== BG_TASK_NOTIFICATION_TYPE) return [];
		// `details` 里装的是**规范 job 行**（`{job}`），与工具回执走同一投影；
		// 老插件会把快照直接塞进 details（没有 `job/task` 这两层）→ 兜底回旧解析。
		const byShape = bgTaskEntriesFromDetails(message.details);
		if (byShape.length > 0) return byShape;
		const entry = bgTaskFromMessage(messageText(message), message.details);
		return entry ? [entry] : [];
	}
	if (message.role !== "toolResult") return [];
	return bgTaskEntriesFromToolResult({
		toolName: message.toolName,
		details: message.details,
		text: messageText(message),
	});
}

function orderKey(entry: BgTaskEntry): number {
	return entry.endedAt ?? entry.startedAt ?? 0;
}

function mergeBgTaskEntry(prev: BgTaskEntry, next: BgTaskEntry): BgTaskEntry {
	const name = next.name && next.name !== next.id ? next.name : prev.name || next.name;
	const outputPath = next.outputPath || prev.outputPath;
	const command = next.command && next.command !== next.id ? next.command : (prev.command ?? next.command);
	const taskId = next.taskId ?? prev.taskId;
	const startedAt = next.startedAt ?? prev.startedAt;
	return {
		...next,
		name,
		outputPath,
		...(taskId ? { taskId } : {}),
		...(command ? { command } : {}),
		...(startedAt === undefined ? {} : { startedAt }),
	};
}

/**
 * 派生整条对话的后台任务列表：运行中在前（按开始时间倒序），终态在后（按结束时间倒序）。
 * `cleared` 里只有终态 id 会被隐藏 —— 清掉一个还在跑的任务没有意义，也违反「运行中保持可见」。
 */
export function collectBgTasks(
	messages: readonly UiMessage[] | undefined,
	cleared: ReadonlySet<string> = new Set(),
): BgTaskEntry[] {
	if (!messages || messages.length === 0) return [];
	const byId = new Map<string, BgTaskEntry>();
	for (const message of messages) {
		for (const entry of bgTaskEntriesFromMessage(message)) {
			const prev = byId.get(entry.id);
			byId.set(entry.id, prev ? mergeBgTaskEntry(prev, entry) : entry);
		}
	}
	const out: BgTaskEntry[] = [];
	for (const entry of byId.values()) {
		if (isTerminalBgStatus(entry.status) && cleared.has(entry.id)) continue;
		out.push(entry);
	}
	out.sort((a, b) => {
		const ar = a.status === "running" ? 0 : 1;
		const br = b.status === "running" ? 0 : 1;
		if (ar !== br) return ar - br;
		return orderKey(b) - orderKey(a);
	});
	return out;
}

export function summarizeBgTasks(tasks: readonly BgTaskEntry[]): BgTaskCounts {
	let running = 0;
	let finished = 0;
	for (const task of tasks) {
		if (task.status === "running") running++;
		else finished++;
	}
	return { running, finished };
}
