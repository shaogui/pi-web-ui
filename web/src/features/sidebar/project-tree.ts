import { buildConversationRows, groupConversations, type ConvRowItem } from "../../conv-groups";
import { conversationOrder, conversationOrderScope } from "../../conversation-order";
import { nativeCliRowState } from "../../native-cli";
import { SessionIdentityIndex, sessionLookupKeys } from "../../session-identity";
import type { ConversationSummary, ElsewhereRunning, ProjectSummary, SessionSummary } from "../../types";
import { isSessionMatchingProject, normalizeSessionPathKey } from "../../use-chat";
import { SESSION_ROWS_DEFAULT } from "./model";

export type RowConv = ConversationSummary & {
	elsewhere?: boolean;
	owner?: string;
	convId?: string;
	hasQuestion?: boolean;
	pseudo?: boolean;
	independent?: boolean;
	ownerOffline?: boolean;
};

export interface HistoryRunningInfo {
	conv: RowConv;
	isStreaming: boolean;
	hasQuestion: boolean;
	hasError: boolean;
	error?: string;
}

export type ProjectTreeBlock =
	| { kind: "conversation"; target: ConversationSummary; rows: ConvRowItem[]; key: number }
	| { kind: "session"; target: SessionSummary; key: number };

export interface ProjectTreeEntry {
	serverHasMore: boolean;
	p: ProjectSummary;
	pNorm: string;
	active: boolean;
	isCollapsed: boolean;
	isLoadingSessions: boolean;
	pRunningRows: ConvRowItem[];
	idleSessions: SessionSummary[];
	orderedBlocks: ProjectTreeBlock[];
	maxVisible: number;
	hasMore: boolean;
	actuallyRunningCount: number;
	unreadCount: number;
}

function isSubagentInScope(
	byId: Map<string, ConversationSummary>,
	c: ConversationSummary,
	scopeId: string,
	includeSelf: boolean,
): boolean {
	if (c.id === scopeId) return includeSelf && (byId.get(scopeId)?.isSubagent ?? false);
	let cur: ConversationSummary | undefined = c;
	const seen = new Set<string>();
	while (cur?.parentId) {
		if (cur.parentId === scopeId) return true;
		if (seen.has(cur.parentId)) return false;
		seen.add(cur.parentId);
		cur = byId.get(cur.parentId);
		if (!cur) return false;
	}
	return false;
}

export function finishedSubagentCountFor(
	list: ConversationSummary[],
	activeConversationId: string,
	scopeId?: string,
): number {
	if (!scopeId) return list.filter((c) => c.isSubagent && !c.isStreaming && c.id !== activeConversationId).length;
	const byId = new Map(list.map((c) => [c.id, c]));
	return list.filter(
		(c) => c.isSubagent && !c.isStreaming && c.id !== activeConversationId && isSubagentInScope(byId, c, scopeId, true),
	).length;
}

export function countScopeSubagents(list: ConversationSummary[], scopeId?: string): number {
	if (!scopeId) return list.filter((c) => c.isSubagent).length;
	const byId = new Map(list.map((c) => [c.id, c]));
	return list.filter((c) => c.isSubagent && isSubagentInScope(byId, c, scopeId, true)).length;
}

export function countRunningSubagentDescendants(list: ConversationSummary[], scopeId?: string): number {
	if (!scopeId) return 0;
	const byId = new Map(list.map((c) => [c.id, c]));
	return list.filter((c) => c.isSubagent && c.isStreaming && isSubagentInScope(byId, c, scopeId, false)).length;
}

export function buildRunningAll(conversations: ConversationSummary[], elsewhere: ElsewhereRunning[]): RowConv[] {
	const localFiles = new Set<string>();
	const localCwdTitles = new Set<string>();
	for (const c of conversations) {
		if (c.sessionFile) localFiles.add(c.sessionFile);
		localCwdTitles.add(`${c.cwd}\0${c.title}`);
	}

	const filteredElsewhere: RowConv[] = [];
	const seenKeys = new Set<string>();

	for (const w of elsewhere) {
		if (!w.convId && w.independent !== false) {
			if (w.sessionFile && localFiles.has(w.sessionFile)) continue;
			if (localCwdTitles.has(`${w.cwd}\0${w.title}`)) continue;
		}

		const key = w.convId
			? `conv:${w.owner}:${w.convId}`
			: w.sessionFile
				? `file:${w.sessionFile}`
				: `title:${w.cwd}\0${w.title}`;
		if (seenKeys.has(key)) continue;
		seenKeys.add(key);

		const rowId =
			w.convId && w.owner
				? `elsewhere:${w.owner}:${w.convId}`
				: w.sessionFile
					? `elsewhere:${w.owner}:${w.cwd}:${w.sessionFile}`
					: `elsewhere:${w.cwd}:${w.title}${w.owner ? `:${w.owner}` : ""}`;
		const parentRowId = w.isSubagent && w.owner && w.parentId ? `elsewhere:${w.owner}:${w.parentId}` : undefined;

		filteredElsewhere.push({
			id: rowId,
			title: w.title,
			cwd: w.cwd,
			messageCount: 0,
			isStreaming: w.isStreaming,
			isSubagent: Boolean(w.isSubagent),
			...(parentRowId ? { parentId: parentRowId } : {}),
			elsewhere: true as const,
			pseudo: Boolean(w.pseudo),
			independent: w.independent,
			...(w.forked ? { forked: true as const } : {}),
			ownerOffline: Boolean(w.ownerOffline),
			sessionFile: w.sessionFile,
			...(w.owner && w.convId ? { owner: w.owner, convId: w.convId } : {}),
			...(w.hasQuestion ? { hasQuestion: true as const } : {}),
		});
	}

	const presentRowIds = new Set<string>(conversations.map((c) => c.id));
	for (const c of filteredElsewhere) presentRowIds.add(c.id);
	const keptElsewhere = filteredElsewhere.filter(
		(c) => !c.isSubagent || Boolean(c.parentId && presentRowIds.has(c.parentId)),
	);

	return [...conversations, ...keptElsewhere];
}

export function buildRunningInfoBySession(runningAll: RowConv[]): SessionIdentityIndex<HistoryRunningInfo> {
	const byId = new Map<string, RowConv>();
	const kids = new Map<string, RowConv[]>();
	for (const c of runningAll) {
		byId.set(c.id, c);
	}
	for (const c of runningAll) {
		if (c.parentId && byId.has(c.parentId)) {
			const arr = kids.get(c.parentId) ?? [];
			arr.push(c);
			kids.set(c.parentId, arr);
		}
	}

	const getDescendants = (id: string): RowConv[] => {
		const res: RowConv[] = [];
		const queue = [...(kids.get(id) ?? [])];
		const visited = new Set<string>();
		while (queue.length > 0) {
			const item = queue.shift()!;
			if (visited.has(item.id)) continue;
			visited.add(item.id);
			res.push(item);
			const sub = kids.get(item.id);
			if (sub) queue.push(...sub);
		}
		return res;
	};

	const index = new SessionIdentityIndex<HistoryRunningInfo>();

	for (const c of runningAll) {
		const descendants = getDescendants(c.id);
		const hasStreaming = descendants.some((d) => d.isStreaming || d.completionPending);
		const hasQuestion = descendants.some((d) => Boolean(d.hasQuestion));
		const hasError = descendants.some((d) => Boolean(d.error));

		const isStreaming = Boolean(c.isStreaming || c.completionPending || hasStreaming);
		const question = Boolean(c.hasQuestion || hasQuestion);
		const err = Boolean(c.error || hasError);

		const info: HistoryRunningInfo = {
			conv: c,
			isStreaming,
			hasQuestion: question,
			hasError: err,
			error: c.errorInfo?.summary ?? c.error,
		};

		index.add(c, info, sessionLookupKeys(c));
	}

	return index;
}

export function buildProjectTreeModel({
	effectiveProjects,
	currentCwd,
	runningAll,
	expandedProjects,
	projectSessions,
	sessions,
	loadingProjects,
	activeConversationId,
	collapsedSubagents,
	checkUnread,
	projectVisibleCounts,
	projectSessionsHasMore,
	ready,
}: {
	effectiveProjects: ProjectSummary[];
	currentCwd: string;
	runningAll: RowConv[];
	expandedProjects: Set<string>;
	projectSessions?: Record<string, SessionSummary[]>;
	sessions: SessionSummary[];
	loadingProjects: ReadonlySet<string>;
	activeConversationId: string;
	collapsedSubagents: Set<string>;
	checkUnread: (keys: { id?: string; sessionId?: string; sessionFile?: string; path?: string }) => boolean;
	projectVisibleCounts: Record<string, number>;
	projectSessionsHasMore?: Record<string, boolean>;
	ready: boolean;
}): ProjectTreeEntry[] {
	const curNorm = normalizeSessionPathKey(currentCwd);
	const convsByProject = new Map<string, RowConv[]>();
	const parentIds = new Set<string>();
	for (const group of groupConversations(runningAll, currentCwd, activeConversationId)) {
		const key = normalizeSessionPathKey(group.cwd);
		const prev = convsByProject.get(key);
		convsByProject.set(key, prev ? [...prev, ...group.convs] : group.convs);
	}
	for (const c of runningAll) if (c.parentId) parentIds.add(c.parentId);
	const claimed = new SessionIdentityIndex<true>();
	return effectiveProjects.map((p) => {
		const pNorm = normalizeSessionPathKey(p.path);
		const active = pNorm === curNorm;
		const isCollapsed = !expandedProjects.has(pNorm);

		const pConvsAll = convsByProject.get(pNorm) ?? [];

		const pStateSessions = projectSessions?.[pNorm];
		const propSessionsMatch = Boolean(sessions && sessions.length > 0 && isSessionMatchingProject(sessions[0], p.path));
		const pRawSessions = propSessionsMatch ? sessions : (pStateSessions ?? (active ? sessions : []));
		const isLoadingSessions =
			!active && pStateSessions === undefined && loadingProjects.has(pNorm) && pRawSessions.length === 0;

		let diskIndex: SessionIdentityIndex<true> | null = null;
		const getDiskIndex = (): SessionIdentityIndex<true> => {
			if (diskIndex) return diskIndex;
			const index = new SessionIdentityIndex<true>();
			for (const s of pRawSessions) index.add(s, true);
			diskIndex = index;
			return index;
		};
		/**
		 * 旧服务端兼容分支：不带 `rowKind` 时只能按字段猜。
		 * 删除条件：移动端/桌面端与服务器最低支持版本都发过带 `rowKind` 的版本（新客户端连旧服）。
		 */
		const legacyOwnsRow = (c: RowConv): boolean => {
			if (c.isStreaming || c.completionPending || c.hasQuestion) return true;
			if (c.isSubagent || Boolean(c.parentId)) return true;
			if (parentIds.has(c.id)) return true;
			if (c.pinned || c.nativeCli) return true;
			if (!c.sessionFile) return !getDiskIndex().has(c);
			return false;
		};

		const orderScope = conversationOrderScope("all", p.path);
		conversationOrder.observe(
			orderScope,
			[...pConvsAll, ...pRawSessions],
			Boolean(ready && (!projectSessions || pNorm in projectSessions)),
		);
		const orderedConvs = conversationOrder.sort(orderScope, pConvsAll, (c) => c, false);
		const engineOwnsRows = pConvsAll.some((c) => c.rowKind !== undefined);
		const ownsRow = (c: RowConv): boolean => {
			if (c.elsewhere) return true;
			if (engineOwnsRows) return c.rowKind !== "history";
			return legacyOwnsRow(c);
		};
		const openRowConvs = orderedConvs.filter(ownsRow);

		const pRunningRows = buildConversationRows(openRowConvs, collapsedSubagents);

		for (const c of openRowConvs) claimed.add(c, true);

		const idleSessions = conversationOrder.sort(
			orderScope,
			pRawSessions.filter((s) => {
				if (!isSessionMatchingProject(s, p.path)) return false;
				if (claimed.has(s)) return false;
				claimed.add(s, true);
				return true;
			}),
			(session) => session,
			false,
		);

		const actuallyRunningCount = pRunningRows.filter(
			(r) =>
				r.c.isStreaming ||
				r.hasStreaming ||
				r.c.hasQuestion ||
				r.hasQuestion ||
				r.c.completionPending ||
				Boolean(r.c.nativeCli && nativeCliRowState(r.c.nativeCli, r.c.error) === "busy"),
		).length;
		const unreadRunningCount = openRowConvs.filter(
			(c) =>
				!c.isStreaming &&
				!c.completionPending &&
				checkUnread({ id: c.id, sessionId: c.sessionId, sessionFile: c.sessionFile }),
		).length;
		const unreadHistoryCount = idleSessions.filter((s) =>
			checkUnread({ sessionId: s.sessionId, sessionFile: s.path, path: s.path }),
		).length;

		const maxVisible = projectVisibleCounts[pNorm] ?? SESSION_ROWS_DEFAULT;
		const blocks: (
			| { kind: "conversation"; target: ConversationSummary; rows: ConvRowItem[] }
			| { kind: "session"; target: SessionSummary }
		)[] = [];
		for (const row of pRunningRows) {
			const previous = blocks.at(-1);
			if (row.depth > 0 && previous?.kind === "conversation") previous.rows.push(row);
			else blocks.push({ kind: "conversation", target: row.c, rows: [row] });
		}
		for (const session of idleSessions) blocks.push({ kind: "session", target: session });
		const orderedBlocks = conversationOrder
			.sort(orderScope, blocks, (block) => block.target, false)
			.map((block) => ({
				...block,
				key: conversationOrder.key(orderScope, block.target),
			}));
		const serverHasMore = Boolean(projectSessionsHasMore?.[pNorm]);
		return {
			serverHasMore,
			p,
			pNorm,
			active,
			isCollapsed,
			isLoadingSessions,
			pRunningRows,
			idleSessions,
			orderedBlocks,
			maxVisible,
			hasMore: !isCollapsed && (idleSessions.length > maxVisible || serverHasMore),
			actuallyRunningCount,
			unreadCount: unreadRunningCount + unreadHistoryCount,
		};
	});
}
