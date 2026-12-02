import type { SessionSummary } from "../../../types";
import { writeCachedProjects } from "../project-removal";
import {
	clearCachedSession,
	clearCachedSessionsForProject,
	normalizeSessionPathKey,
	writeCachedConversations,
	writeCachedSessions,
} from "../session-cache";
import type { Action, ChatState } from "../types";

export function reduceSessions(state: ChatState, action: Action): ChatState | undefined {
	switch (action.type) {
		case "sync_cached_sessions":
			return { ...state, sessions: action.sessions };
		case "optimistic_delete_session": {
			const target = normalizeSessionPathKey(action.path);
			if (!target) return state;
			clearCachedSession(action.path, state.state?.cwd, "all");
			const nextSessions = state.sessions.filter((s) => normalizeSessionPathKey(s.path) !== target);
			let nextProjectSessions = state.projectSessions;
			if (state.projectSessions) {
				let changed = false;
				const updated: Record<string, SessionSummary[]> = {};
				for (const [projKey, list] of Object.entries(state.projectSessions)) {
					const filtered = list.filter((s) => normalizeSessionPathKey(s.path) !== target);
					if (filtered.length !== list.length) {
						changed = true;
						clearCachedSession(action.path, projKey, "all");
					}
					updated[projKey] = filtered;
				}
				if (changed) nextProjectSessions = updated;
			}
			return {
				...state,
				sessions: nextSessions,
				projectSessions: nextProjectSessions,
			};
		}
		case "optimistic_delete_project_sessions": {
			const normTarget = normalizeSessionPathKey(action.cwd);
			if (!normTarget) return state;
			clearCachedSessionsForProject(action.cwd);
			const isCurrent = normalizeSessionPathKey(state.state?.cwd) === normTarget;
			return {
				...state,
				...(isCurrent ? { sessions: [] } : {}),
				projectSessions: {
					...state.projectSessions,
					[normTarget]: [],
				},
			};
		}
		case "sessions": {
			const targetCwd = action.cwd ?? (action as { targetCwd?: string }).targetCwd;
			const isCurrent = !targetCwd || normalizeSessionPathKey(targetCwd) === normalizeSessionPathKey(state.state?.cwd);
			const withHasMore = (key: string) => {
				const prev = state.projectSessionsHasMore ?? {};
				if (Boolean(prev[key]) === Boolean(action.hasMore)) return state.projectSessionsHasMore;
				const next = { ...prev };
				if (action.hasMore) next[key] = true;
				else delete next[key];
				return next;
			};
			if (isCurrent) {
				writeCachedSessions(state.state?.cwd, action.sessions, "all");
				const normCurrent = normalizeSessionPathKey(state.state?.cwd);
				return {
					...state,
					sessions: action.sessions,
					projectSessions: normCurrent
						? {
								...state.projectSessions,
								[normCurrent]: action.sessions,
							}
						: state.projectSessions,
					projectSessionsHasMore: normCurrent ? withHasMore(normCurrent) : state.projectSessionsHasMore,
				};
			}
			writeCachedSessions(targetCwd, action.sessions, "all");
			const normTarget = normalizeSessionPathKey(targetCwd);
			return {
				...state,
				projectSessions: {
					...state.projectSessions,
					[normTarget]: action.sessions,
				},
				projectSessionsHasMore: withHasMore(normTarget),
			};
		}
		case "conversations":
			writeCachedConversations({
				conversations: action.conversations,
				elsewhere: action.elsewhere ?? [],
				activeConversationId: action.activeId,
			});
			return {
				...state,
				conversations: action.conversations,
				elsewhere: action.elsewhere ?? [],
				activeConversationId: action.activeId,
			};
		case "projects": {
			writeCachedProjects(action.projects);
			return { ...state, projects: action.projects };
		}
		case "session_search_result":
			return { ...state, sessionSearch: action.result };
		default:
			return undefined;
	}
}
