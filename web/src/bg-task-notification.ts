// `background-task-notification` 的**归一单源**：服务端在任务状态变化时往转录落一条
// `customType: "background-task-notification"` 的 custom 消息（`display: true`），
// 正文是给人/模型看的文本，`details.job` 是同一时刻的**规范 job 行**（与工具回执同形）。
// 这里只做两件事：把正文解析成结构化字段；把 `details` 快照归一成同一种条目形状。
// 两个入口都是纯函数、都不抛错 —— 认不出来就返回 `null`，让原文照旧显示（别假装看懂了）。
import { BG_TASK_NOTIFICATION_TYPE } from "../../packages/keel/src/protocol-background.js";
import type { BgTaskEntry } from "./bg-task-entry";
import { normalizeBgTaskStatus } from "./bg-task-list";

/** 通知条目的固定 customType：服务端与前端必须同一个字，所以单源在协议层。 */
export { BG_TASK_NOTIFICATION_TYPE };

const OPEN_TAG = `<${BG_TASK_NOTIFICATION_TYPE}>`;

/** 正文里出现开标签才算通知；日志/普通文本不会命中。 */
export function isBgTaskNotificationText(text: string): boolean {
	return typeof text === "string" && text.includes(OPEN_TAG);
}

function unescapeXml(value: string): string {
	return value
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

function tagValue(text: string, name: string): string {
	const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
	return m ? unescapeXml(m[1].trim()) : "";
}

function intValue(raw: string): number | undefined {
	if (!raw) return undefined;
	const n = Number(raw);
	return Number.isFinite(n) ? n : undefined;
}

function strValue(raw: unknown): string {
	return typeof raw === "string" ? raw.trim() : "";
}

/**
 * 解析通知正文：
 *
 * ```
 * <background-task-notification>
 *   <task-id>…</task-id>
 *   <task-name>…</task-name>
 *   <status>completed|failed|killed</status>
 *   <exit-code>0</exit-code>
 *   <error>…</error>
 *   <output-file>/abs/path.output</output-file>
 *   <summary>…</summary>
 *   <guidance>…</guidance>
 * </background-task-notification>
 * ```
 *
 * 没有任务 id 就没有可追踪的身份，返回 `null`（原文照旧显示，不做半截卡片）。
 */
export function parseBgTaskNotification(text: string): BgTaskEntry | null {
	if (!isBgTaskNotificationText(text)) return null;
	const id = tagValue(text, "task-id");
	if (!id) return null;
	const status = normalizeBgTaskStatus(tagValue(text, "status")) ?? "completed";
	const exitCode = intValue(tagValue(text, "exit-code"));
	const error = tagValue(text, "error");
	const summary = tagValue(text, "summary");
	const guidance = tagValue(text, "guidance");
	const name = tagValue(text, "task-name") || id;
	return {
		id,
		name,
		status,
		outputPath: tagValue(text, "output-file"),
		...(exitCode === undefined ? {} : { exitCode }),
		...(error ? { error } : {}),
		...(summary ? { summary } : {}),
		...(guidance ? { guidance } : {}),
	};
}

/**
 * 规范 job 行（`BgJobRow`，`kind:"job"`）→ 聊天/面板同一种条目形状。
 *
 * 这是 keel 自己那套工具（`bash` 后台、`bg_task`、`bg_servers` 帧）的归一入口：
 * 判别只看**形状**（`kind === "job"` 或带 `taskId`），不看工具名 —— 工具会改名，形状不会。
 * 认不出（没 `taskId`、也没有状态）返回 `null`，让原文照旧显示。
 */
export function bgTaskFromJobRow(raw: unknown): BgTaskEntry | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const o = raw as Record<string, unknown>;
	const kind = strValue(o.kind);
	const taskId = strValue(o.taskId);
	// 身份优先用裸 id（`taskId` 是面板回传用的 token）；两者都没有就不算任务。
	const id = strValue(o.id) || taskId;
	if (!id) return null;
	if (kind && kind !== "job") return null;
	const status = normalizeBgTaskStatus(o.status) ?? "running";
	const command = strValue(o.command);
	const logPath = strValue(o.logPath);
	const name = strValue(o.name) || strValue(o.label) || command || id;
	const exitCode = typeof o.exitCode === "number" && Number.isFinite(o.exitCode) ? o.exitCode : undefined;
	const error = strValue(o.error);
	const since = typeof o.since === "number" && Number.isFinite(o.since) ? o.since : undefined;
	const endedAt = typeof o.endedAt === "number" && Number.isFinite(o.endedAt) ? o.endedAt : undefined;
	const pid = typeof o.pid === "number" && Number.isFinite(o.pid) && o.pid > 0 ? o.pid : undefined;
	return {
		id,
		...(taskId ? { taskId } : {}),
		name,
		status,
		outputPath: logPath,
		...(command ? { command } : {}),
		...(exitCode === undefined ? {} : { exitCode }),
		...(error ? { error } : {}),
		...(since === undefined ? {} : { startedAt: since }),
		...(endedAt === undefined ? {} : { endedAt }),
		...(pid === undefined ? {} : { pid }),
	};
}

/**
 * 把插件快照（`bg_run` / `bg_status` 的工具结果 `details.task`，或通知消息的 `details`）归一。
 * 结构上必须至少有 id + 认得出的 status + 输出路径/命令之一，否则当作「不是任务快照」。
 */
export function bgTaskFromSnapshot(raw: unknown): BgTaskEntry | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const o = raw as Record<string, unknown>;
	const id = strValue(o.id);
	const status = normalizeBgTaskStatus(o.status);
	const outputPath = strValue(o.outputPath);
	const command = strValue(o.command);
	if (!id || !status || (!outputPath && !command)) return null;
	const name = strValue(o.name) || id;
	const exitCode = typeof o.exitCode === "number" && Number.isFinite(o.exitCode) ? o.exitCode : undefined;
	const error = strValue(o.error);
	const startedAt = typeof o.startTime === "number" && Number.isFinite(o.startTime) ? o.startTime : undefined;
	const endedAt = typeof o.endTime === "number" && Number.isFinite(o.endTime) ? o.endTime : undefined;
	return {
		id,
		name,
		status,
		outputPath,
		...(command ? { command } : {}),
		...(exitCode === undefined ? {} : { exitCode }),
		...(error ? { error } : {}),
		...(startedAt === undefined ? {} : { startedAt }),
		...(endedAt === undefined ? {} : { endedAt }),
	};
}

/**
 * 一条 custom 消息 → 条目：快照优先（结构化、字段全），正文兜底（老版本插件只发正文）。
 * `text` 传消息正文，`details` 传消息 details。
 */
export function bgTaskFromMessage(text: string, details: unknown): BgTaskEntry | null {
	const fromDetails = bgTaskFromSnapshot(details);
	if (fromDetails) return mergeNotificationText(fromDetails, text);
	return parseBgTaskNotification(text);
}

/** 快照里没有 `summary`/`guidance`，通知正文里有：补上，但**不覆盖**快照的权威字段。 */
function mergeNotificationText(entry: BgTaskEntry, text: string): BgTaskEntry {
	const parsed = parseBgTaskNotification(text);
	if (!parsed) return entry;
	return {
		...entry,
		...(entry.summary || !parsed.summary ? {} : { summary: parsed.summary }),
		...(entry.guidance || !parsed.guidance ? {} : { guidance: parsed.guidance }),
		...(entry.error || !parsed.error ? {} : { error: parsed.error }),
	};
}
