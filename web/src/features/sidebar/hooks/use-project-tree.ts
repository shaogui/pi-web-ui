import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { groupConversations } from "../../../conv-groups";
import {
	loadProjectOrder,
	loadProjectOrderManual,
	projectFirstSeen,
	saveProjectOrder,
	saveProjectOrderManual,
	useProjectOrderManual,
} from "../../../project-order-settings";
import type { ConversationSummary, ElsewhereRunning, ProjectSummary, SessionSummary } from "../../../types";
import { isProjectPendingRemoval, normalizeSessionPathKey, readRemovedProjectKeys } from "../../../use-chat";
import { useSessionListRequests } from "../../../use-session-list-requests";
import { SESSION_LIST_FIRST_PAGE, SESSION_ROWS_DEFAULT, SESSION_ROWS_STEP } from "../model";

/** 管理左栏项目去重、手动/自动排序、拖拽重排、展开记忆与按项目分页拉取历史会话。 */
export function useProjectTree({
	projects,
	currentCwd,
	conversations,
	elsewhere,
	activeConversationId,
	removedProjectsVersion,
	panelSend,
	ready,
	status,
	engine,
	connectionEpoch,
	sessions,
	projectSessions,
}: {
	projects: ProjectSummary[];
	currentCwd: string;
	conversations: ConversationSummary[];
	elsewhere: ElsewhereRunning[];
	activeConversationId: string;
	removedProjectsVersion: number;
	panelSend: (msg: { type: "list_sessions"; path?: string; limit?: number }) => boolean;
	ready: boolean;
	status: "connecting" | "open" | "closed";
	engine?: string;
	/** 每次成功握手 +1：变化 = 断线重连过，展开中的项目要重新拉一次历史（#1041）。 */
	connectionEpoch?: number;
	sessions: SessionSummary[];
	projectSessions?: Record<string, SessionSummary[]>;
}) {
	const deduplicatedProjects = useMemo(() => {
		const removedKeys = readRemovedProjectKeys();
		const seen = new Set<string>();
		const list: ProjectSummary[] = [];
		for (const p of projects) {
			const normP = normalizeSessionPathKey(p.path);
			if (seen.has(normP) || isProjectPendingRemoval(p.path) || removedKeys.has(normP)) continue;
			seen.add(normP);
			list.push(p);
		}
		if (currentCwd && currentCwd !== "@root" && currentCwd !== "machine-root") {
			const normCur = normalizeSessionPathKey(currentCwd);
			if (!seen.has(normCur) && !removedKeys.has(normCur)) {
				seen.add(normCur);
				list.push({ path: currentCwd, lastUsed: 0 });
			}
		}
		for (const group of groupConversations(conversations, currentCwd, activeConversationId)) {
			if (!group.cwd) continue;
			const normC = normalizeSessionPathKey(group.cwd);
			if (!seen.has(normC) && !removedKeys.has(normC)) {
				seen.add(normC);
				list.push({ path: group.cwd, lastUsed: 0 });
			}
		}
		for (const e of elsewhere) {
			if (!e.cwd) continue;
			const normC = normalizeSessionPathKey(e.cwd);
			if (!seen.has(normC) && !removedKeys.has(normC)) {
				seen.add(normC);
				list.push({ path: e.cwd, lastUsed: 0 });
			}
		}
		return list;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [projects, currentCwd, conversations, elsewhere, activeConversationId, removedProjectsVersion]);

	const projectOrderManual = useProjectOrderManual();
	const [projectOrderVersion, setProjectOrderVersion] = useState(0);

	const stableProjects = useMemo(() => {
		const keyOf = (p: ProjectSummary) => normalizeSessionPathKey(p.path);
		const firstSeen = projectFirstSeen(deduplicatedProjects.map(keyOf));
		const sortKey = (p: ProjectSummary) => {
			return p.lastUsed > 0 ? p.lastUsed : (firstSeen.get(keyOf(p)) ?? 0);
		};
		let ordered: ProjectSummary[];
		if (projectOrderManual) {
			const byKey = new Map(deduplicatedProjects.map((p) => [keyOf(p), p]));
			const known: ProjectSummary[] = [];
			for (const key of loadProjectOrder()) {
				const project = byKey.get(key);
				if (!project) continue;
				known.push(project);
				byKey.delete(key);
			}
			ordered = [...byKey.values(), ...known];
		} else {
			ordered = [...deduplicatedProjects].sort((a, b) => sortKey(b) - sortKey(a) || keyOf(a).localeCompare(keyOf(b)));
		}
		saveProjectOrder(ordered.map(keyOf));
		return ordered;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [deduplicatedProjects, projectOrderManual, projectOrderVersion]);

	const moveProject = useCallback(
		(fromPath: string, toPath: string, after: boolean) => {
			const from = normalizeSessionPathKey(fromPath);
			const to = normalizeSessionPathKey(toPath);
			if (from === to) return;
			const keys = stableProjects.map((p) => normalizeSessionPathKey(p.path)).filter((k) => k !== from);
			const idx = keys.indexOf(to);
			if (idx < 0) return;
			keys.splice(after ? idx + 1 : idx, 0, from);
			saveProjectOrder(keys);
			if (!loadProjectOrderManual()) saveProjectOrderManual(true);
			setProjectOrderVersion((v) => v + 1);
		},
		[stableProjects],
	);
	const [dragProject, setDragProject] = useState<string | null>(null);
	const [dropHint, setDropHint] = useState<{ path: string; after: boolean } | null>(null);

	const effectiveProjects = stableProjects;

	const persistedExpandedRef = useRef<Set<string> | null>(null);
	const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => {
		try {
			const raw = localStorage.getItem("pi-web-ui:lp-expanded-projects");
			if (raw) {
				const arr = JSON.parse(raw);
				if (Array.isArray(arr)) {
					persistedExpandedRef.current = new Set<string>(arr);
					return persistedExpandedRef.current;
				}
			}
		} catch {}
		return new Set<string>();
	});

	useEffect(() => {
		try {
			localStorage.setItem("pi-web-ui:lp-expanded-projects", JSON.stringify([...expandedProjects]));
		} catch {}
	}, [expandedProjects]);

	const [projectVisibleCounts, setProjectVisibleCounts] = useState<Record<string, number>>(() => {
		try {
			const raw = sessionStorage.getItem("pi-web-ui:lp-visible-counts");
			if (raw) {
				const parsed = JSON.parse(raw);
				if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
			}
		} catch {}
		return {};
	});

	useEffect(() => {
		try {
			sessionStorage.setItem("pi-web-ui:lp-visible-counts", JSON.stringify(projectVisibleCounts));
		} catch {}
	}, [projectVisibleCounts]);
	const serverListLimit = useCallback(
		(projectPath: string): number => {
			const visible = projectVisibleCounts[normalizeSessionPathKey(projectPath)] ?? SESSION_ROWS_DEFAULT;
			return Math.max(SESSION_LIST_FIRST_PAGE, visible + SESSION_ROWS_STEP);
		},
		[projectVisibleCounts],
	);
	const {
		request: requestSessions,
		pending: loadingProjects,
		failed: failedProjects,
	} = useSessionListRequests({
		send: panelSend,
		ready,
		status,
		engine,
		connectionEpoch,
		cwd: currentCwd,
		sessions,
		projectSessions,
	});
	const loadingMore = loadingProjects;

	const expandedSeededRef = useRef(false);
	useEffect(() => {
		const normCur = normalizeSessionPathKey(currentCwd);
		if (normCur) {
			if (!expandedSeededRef.current) {
				expandedSeededRef.current = true;
				if (persistedExpandedRef.current) return;
			}
			setExpandedProjects((prev) => {
				if (prev.has(normCur)) return prev;
				const next = new Set(prev);
				next.add(normCur);
				return next;
			});
		}
	}, [currentCwd]);

	const initialRequestedRef = useRef<Set<string>>(new Set());
	const requestedEngine = useRef(engine);
	const requestedEpoch = useRef(connectionEpoch ?? 0);
	useEffect(() => {
		if (requestedEngine.current !== engine) initialRequestedRef.current.clear();
		requestedEngine.current = engine;
		// 重连（服务重启 / 掉线）后，展开中的项目必须重新拉一次：
		// 只清请求记忆还不够——旧的在飞请求会占着位置，所以两者一起复位（#1041）。
		if (requestedEpoch.current !== (connectionEpoch ?? 0)) {
			requestedEpoch.current = connectionEpoch ?? 0;
			initialRequestedRef.current.clear();
		}
	}, [engine, connectionEpoch]);

	const toggleProjectExpand = useCallback(
		(projectPath: string) => {
			const normP = normalizeSessionPathKey(projectPath);
			const willExpand = !expandedProjects.has(normP);
			setExpandedProjects((prev) => {
				const next = new Set(prev);
				if (willExpand) next.add(normP);
				else next.delete(normP);
				return next;
			});
			if (willExpand) {
				const limit = serverListLimit(projectPath);
				if (requestSessions({ type: "list_sessions", path: projectPath, limit })) {
					initialRequestedRef.current.add(normP);
				}
			}
		},
		[requestSessions, expandedProjects, serverListLimit],
	);

	useEffect(() => {
		if (!ready || status !== "open") {
			initialRequestedRef.current.clear();
			return;
		}
		if (effectiveProjects.length === 0) return;
		const curNorm = normalizeSessionPathKey(currentCwd);
		for (const p of effectiveProjects) {
			const pNorm = normalizeSessionPathKey(p.path);
			if (pNorm === curNorm) continue;
			if (expandedProjects.has(pNorm) && !initialRequestedRef.current.has(pNorm)) {
				const limit = serverListLimit(p.path);
				const sent = requestSessions({ type: "list_sessions", path: p.path, limit });
				if (sent) {
					initialRequestedRef.current.add(pNorm);
				}
			}
		}
	}, [effectiveProjects, expandedProjects, currentCwd, requestSessions, serverListLimit, ready, status, engine]);

	return {
		effectiveProjects,
		moveProject,
		dragProject,
		setDragProject,
		dropHint,
		setDropHint,
		expandedProjects,
		setExpandedProjects,
		projectVisibleCounts,
		setProjectVisibleCounts,
		serverListLimit,
		requestSessions,
		loadingProjects,
		failedProjects,
		loadingMore,
		toggleProjectExpand,
	};
}
