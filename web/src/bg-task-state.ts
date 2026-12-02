/// <reference lib="dom" />

import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { BgTaskEntry } from "./bg-task-entry";
import { isTerminalBgStatus } from "./bg-task-entry";
import { collectBgTasks, summarizeBgTasks, type BgTaskCounts } from "./bg-task-registry";
import type { UiMessage } from "./types";

// 后台任务面板的**展示偏好单源**：「哪些终态任务已被用户清除」。
// 纯展示状态，不进服务端设置、不进协议；按对话隔离（同一 id 在别的对话里照样该显示）。
// 转录里的事实由 `bg-task-registry` 派生，这里只管「用户点过清除没有」。
const CLEARED_KEY_PREFIX = "pi-web-ui:bg-tasks-cleared:";
/** 单条对话最多记这么多条清除记录：再多也只是回放时多显示几行旧任务，不值得无上限增长。 */
const CLEARED_MAX = 200;

const cache = new Map<string, ReadonlySet<string>>();
const listeners = new Set<() => void>();
const EMPTY: ReadonlySet<string> = new Set();

function storageKey(conversationId: string): string {
	return `${CLEARED_KEY_PREFIX}${conversationId}`;
}

function normalizeIds(raw: unknown): ReadonlySet<string> {
	if (!Array.isArray(raw)) return EMPTY;
	const ids = raw.filter((id): id is string => typeof id === "string" && id.length > 0).slice(-CLEARED_MAX);
	return ids.length === 0 ? EMPTY : new Set(ids);
}

function loadCleared(conversationId: string): ReadonlySet<string> {
	try {
		const raw = localStorage.getItem(storageKey(conversationId));
		if (!raw) return EMPTY;
		return normalizeIds(JSON.parse(raw));
	} catch {
		return EMPTY;
	}
}

function getCleared(conversationId: string): ReadonlySet<string> {
	if (!conversationId) return EMPTY;
	const hit = cache.get(conversationId);
	if (hit) return hit;
	const loaded = loadCleared(conversationId);
	cache.set(conversationId, loaded);
	return loaded;
}

function writeCleared(conversationId: string, next: ReadonlySet<string>): void {
	if (!conversationId) return;
	cache.set(conversationId, next);
	try {
		if (next.size === 0) localStorage.removeItem(storageKey(conversationId));
		else localStorage.setItem(storageKey(conversationId), JSON.stringify([...next].slice(-CLEARED_MAX)));
	} catch {}
	for (const listener of listeners) listener();
}

function subscribe(onStoreChange: () => void): () => void {
	listeners.add(onStoreChange);
	return () => {
		listeners.delete(onStoreChange);
	};
}

// 派生结果按 (messages 身份, cleared 身份) 记忆：底栏有多个入口（TopBar / 底部栏 / 面板），
// 同一份快照只算一次；`messages` 数组身份在快照之间是稳定的。
const deriveCache = new WeakMap<readonly UiMessage[], { cleared: ReadonlySet<string>; result: BgTaskEntry[] }>();

export function selectBgTasks(messages: readonly UiMessage[] | undefined, cleared: ReadonlySet<string>): BgTaskEntry[] {
	if (!messages || messages.length === 0) return [];
	const hit = deriveCache.get(messages);
	if (hit && hit.cleared === cleared) return hit.result;
	const result = collectBgTasks(messages, cleared);
	deriveCache.set(messages, { cleared, result });
	return result;
}

export interface BgTaskState {
	/** 已清除终态任务的 id（运行中的永远不会被这里过滤）。 */
	tasks: BgTaskEntry[];
	counts: BgTaskCounts;
	/** 清除全部终态任务（运行中的不动）。 */
	clearFinished: () => void;
	/** 清除单个任务（只对终态生效）。 */
	clearTask: (taskId: string) => void;
}

/**
 * 对话内后台任务 + 清除状态。`conversationId` 为空（还没连上/临时态）时只读不写。
 * 两个入口（底栏徽标、任务面板）都调它，拿到的是同一份派生结果与同一份清除记录。
 */
export function useBgTasks(
	messages: readonly UiMessage[] | undefined,
	conversationId: string | undefined,
): BgTaskState {
	const id = conversationId ?? "";
	const cleared = useSyncExternalStore(
		subscribe,
		() => getCleared(id),
		() => EMPTY,
	);
	const tasks = useMemo(() => selectBgTasks(messages, cleared), [messages, cleared]);
	const counts = useMemo(() => summarizeBgTasks(tasks), [tasks]);

	const clearTask = useCallback(
		(taskId: string) => {
			if (!id || !taskId) return;
			const current = getCleared(id);
			if (current.has(taskId)) return;
			const next = new Set(current);
			next.add(taskId);
			writeCleared(id, next);
		},
		[id],
	);

	const clearFinished = useCallback(() => {
		if (!id) return;
		const current = getCleared(id);
		const next = new Set(current);
		for (const task of tasks) {
			if (isTerminalBgStatus(task.status)) next.add(task.id);
		}
		if (next.size === current.size) return;
		writeCleared(id, next);
	}, [id, tasks]);

	return { tasks, counts, clearFinished, clearTask };
}
