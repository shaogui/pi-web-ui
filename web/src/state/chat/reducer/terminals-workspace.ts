import { readCachedSessions } from "../session-cache";
import type { Action, ChatState, TerminalMeta } from "../types";

export function reduceTerminalsWorkspace(state: ChatState, action: Action): ChatState | undefined {
	switch (action.type) {
		case "sandbox_diff":
			return { ...state, sandboxDiff: action.diff };
		case "files":
			return { ...state, files: action.files };
		case "file_changed":
			return { ...state, fileChanged: { path: action.path } };
		case "file_content":
			return { ...state, fileContent: action.content };
		case "scm_data":
			return { ...state, scmData: action.data };
		case "file_search_result":
			return { ...state, fileSearch: action.result };
		case "scm_changed":
			return { ...state, scmDirty: state.scmDirty + 1 };
		case "path_completions":
			return { ...state, pathCompletions: action.completions };
		case "bg_servers":
			return { ...state, bgServers: action.servers };
		case "project_scripts":
			return {
				...state,
				projectScripts: {
					cwd: action.cwd,
					scripts: action.scripts,
					...(action.packageManager ? { packageManager: action.packageManager } : {}),
					...(action.extraCommands ? { extraCommands: action.extraCommands } : {}),
				},
			};
		case "scheduler_tasks":
			return { ...state, schedulerTasks: action.tasks };
		case "update_status":
			return { ...state, update: action.status };
		case "update_status_all":
			return { ...state, updatesAll: action.items, updatesSdk: action.piSdk ?? null };
		case "updates_check_started":
			return { ...state, updatesAll: null };
		case "terminal_cli_paste_result":
			return { ...state, nativeCliPasteResult: action.result };
		case "terminal_add":
			return { ...state, terminals: [...state.terminals, action.meta] };
		case "terminal_remove":
			return {
				...state,
				terminals: state.terminals.filter(
					(t) =>
						!(
							t.id === action.id &&
							(t.ownerKind ?? "client") === (action.ownerKind ?? "client") &&
							((t.ownerKind ?? "client") === "client" || t.conversationId === action.conversationId)
						),
				),
			};
		case "terminal_exit":
			return {
				...state,
				terminals: state.terminals.map((t) =>
					t.id === action.terminalId &&
					(t.ownerKind ?? "client") === (action.ownerKind ?? "client") &&
					((t.ownerKind ?? "client") === "client" || t.conversationId === action.conversationId)
						? { ...t, running: false, exitCode: action.exitCode }
						: t,
				),
			};
		case "terminal_restart":
			return {
				...state,
				terminals: state.terminals.map((t) =>
					t.id === action.terminalId &&
					(t.ownerKind ?? "client") === (action.ownerKind ?? "client") &&
					((t.ownerKind ?? "client") === "client" || t.conversationId === action.conversationId)
						? { ...t, running: true, exitCode: null }
						: t,
				),
			};
		case "terminal_list": {
			const activeId = state.activeConversationId || state.state?.conversationId || "";
			const listConversationId = action.conversationId ?? activeId;
			if (action.scope === "client") {
				const nextClient: TerminalMeta[] = action.terminals.map((t) => ({
					...t,
					ownerKind: "client",
					conversationId: "",
				}));
				const preservedConv = state.terminals.filter((t) => t.ownerKind === "conversation");
				return { ...state, terminals: [...nextClient, ...preservedConv] };
			}
			if (action.scope === "conversation") {
				const nextConv: TerminalMeta[] = action.terminals.map((t) => ({
					...t,
					ownerKind: "conversation",
					conversationId: listConversationId,
				}));
				const preserved = state.terminals.filter(
					(t) =>
						(t.ownerKind ?? "client") === "client" ||
						(listConversationId !== activeId && t.ownerKind === "conversation" && t.conversationId === activeId),
				);
				return { ...state, terminals: [...preserved, ...nextConv] };
			}
			const terminals: TerminalMeta[] = action.terminals.map((t) => ({
				...t,
				ownerKind: t.ownerKind ?? "client",
				conversationId: listConversationId,
			}));
			if (listConversationId !== activeId) {
				terminals.push(
					...state.terminals.filter((t) => t.ownerKind === "conversation" && t.conversationId === activeId),
				);
			}
			return { ...state, terminals };
		}
		case "terminal_active":
			return { ...state, terminalActiveId: action.id };
		case "transition_start": {
			const cachedTargetSessions = action.kind === "cwd" ? readCachedSessions(action.target, "all") : null;
			return {
				...state,
				reaskConversationId: null,
				...(cachedTargetSessions && cachedTargetSessions.length > 0 ? { sessions: cachedTargetSessions } : {}),
				transition: {
					kind: action.kind,
					target: action.target,
					phase: "start",
					progress: action.progress,
					text: "",
					textEn: "",
					textKey: action.textKey,
					...(action.textVars ? { textVars: action.textVars } : {}),
					startedAt: Date.now(),
				},
			};
		}
		case "transition_progress": {
			const m = action.msg;
			if (m.phase === "done" || m.phase === "error") {
				return {
					...state,
					transition: state.transition
						? {
								...state.transition,
								phase: m.phase,
								progress: 100,
								text: m.text,
								textEn: m.textEn,
							}
						: null,
				};
			}
			const prev = state.transition;
			return {
				...state,
				transition: {
					kind: m.kind,
					target: m.target,
					phase: m.phase,
					progress: Math.max(prev?.target === m.target ? prev.progress : 0, m.progress),
					text: m.text,
					textEn: m.textEn,
					totalMessages: m.totalMessages ?? prev?.totalMessages,
					previewMessages: m.previewMessages ?? prev?.previewMessages,
					previewConversationId:
						m.conversationId ?? (prev?.target === m.target ? prev.previewConversationId : undefined),
					previewSessionFile: m.sessionFile ?? (prev?.target === m.target ? prev.previewSessionFile : undefined),
					startedAt: prev?.startedAt ?? Date.now(),
				},
			};
		}
		case "transition_tick": {
			const cur = state.transition;
			if (!cur || cur.phase === "done" || cur.phase === "error") return state;
			const cap = cur.phase === "start" ? 26 : cur.phase === "fs" ? 56 : 92;
			if (cur.progress >= cap) return state;
			const step = Math.max(1, Math.round((cap - cur.progress) * 0.16));
			return {
				...state,
				transition: {
					...cur,
					progress: Math.min(cap, cur.progress + step),
				},
			};
		}
		case "transition_clear":
			return state.transition ? { ...state, transition: null } : state;
		default:
			return undefined;
	}
}
