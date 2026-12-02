import { useCallback, useEffect, useReducer, useRef } from "react";
import { setAppGlobals, setAppSend, type AppSendContext } from "../../app-globals";
import { useT } from "../../i18n";
import { createOptimisticQueueTracker } from "../../optimistic-queue";
import { resolvePendingQuestion, type QuestionSource } from "../../pending-question";
import type { PendingCwd } from "../../pending-workspace";
import { initialProviderOAuthState } from "../../provider-oauth-state";
import { hasUnconfirmedAnswer } from "../../question-answer-relay";
import { sendClientMessage, isWsOpen } from "../../state/chat/actions/send";
import { readLastCwd, writeLastCwd } from "../../state/chat/client-id";
import { openChatSocket, WS_CLOSED, WS_CLOSING } from "../../state/chat/connection";
import { readCachedProjects, writeCachedProjects } from "../../state/chat/project-removal";
import { DEFAULT_GOAL, reducer } from "../../state/chat/reducer";
import { normalizeSessionPathKey, readCachedSessions, sessionsStorageKey } from "../../state/chat/session-cache";
import type { Notice, TerminalMeta } from "../../state/chat/types";
import { makeTerminalBridge, type TerminalOwnerKind, type TerminalWriter } from "../../terminal-bridge";
import type { ClientMessage, UiPendingQuestion } from "../../types";
import { currentUiLocale, UI_LOCALE_EVENT } from "../../ui-locale.js";
import { recordUsageSample } from "../../usage-history";

function readUiLocale(): string {
	return currentUiLocale();
}

export function useChat() {
	const t = useT();
	const [chat, dispatch] = useReducer(reducer, {
		status: "connecting",
		ready: false,
		state: null,
		hostMetrics: null,
		latencyMs: null,
		liveOutputs: new Map(),
		toolStatuses: new Map(),
		notices: [],
		sessions: [],
		projectSessions: {},
		projectSessionsHasMore: {},
		conversations: [],
		elsewhere: [],
		activeConversationId: "",
		projects: [],
		files: null,

		fileChanged: null,
		fileContent: null,
		models: [],
		modelsLoading: false,
		modelsConfig: [],
		providers: [],
		providerKeys: {},
		defaultModel: null,
		providerOAuthFlows: [],
		providerOAuthResults: initialProviderOAuthState().results,
		installResult: null,
		pathCompletions: [],
		update: null,
		updatesAll: null,
		updatesSdk: null,
		widgets: [],
		statuses: [],
		dialog: null,
		tuiOverlay: null,
		approval: null,
		approvals: [],
		globalQuestions: [],
		globalApprovals: [],
		question: null,
		questionQueue: null,
		remoteQuestion: null,
		commands: [],
		commandsPath: "",
		slashCommands: [],
		terminals: [],
		terminalActiveId: null,
		goal: DEFAULT_GOAL,
		bgServers: [],
		projectScripts: null,
		schedulerTasks: [],
		pluginPanelGroups: [],
		settings: null,
		fetchModelsResult: null,
		testModelConnectionResult: null,
		enrichModelsResult: null,
		enrichModelsProgress: null,
		refreshProviderResult: null,
		refreshBuiltinResult: null,
		appendBuiltinResult: null,
		cloneProviderResult: null,
		scmData: null,
		fileSearch: null,
		sessionSearch: null,
		scmDirty: 0,
		extensionInventoryDirty: 0,
		plugins: [],
		pluginsEpoch: 0,
		extensionInventory: null,
		pluginUpdates: null,
		checkingPluginUpdates: false,
		pluginCatalog: [],
		pluginCatalogEpoch: 0,
		pluginJobs: {},
		catalogSync: null,
		presetExport: null,
		presetImport: null,
		presetCatalog: null,
		presetShare: null,
		installInspect: null,
		pluginGrants: [],
		pluginPermissions: [],
		pathRequests: [],
		permRequests: [],
		mcpOAuthResult: null,
		mcpMarketResult: null,
		skillMarketResult: null,
		skillContentResult: null,
		dshPresets: null,
		dshPermission: null,
		claudePermission: null,
		protocolMismatch: false,
		transition: null,
		reaskConversationId: null,
		sandboxDiff: null,
		optimisticQueue: createOptimisticQueueTracker(),
	});
	const wsRef = useRef<WebSocket | null>(null);
	const bridgeRef = useRef(makeTerminalBridge());
	const retryRef = useRef(0);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const aliveRef = useRef(true);
	const lastBeatRef = useRef(0);
	const noticeId = useRef(0);
	const lastDeltaSeqRef = useRef<Map<string, number>>(new Map());
	const resyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const restoreRef = useRef(false);
	const lastCwdRef = useRef<string | null>(null);

	const answeredQuestionsRef = useRef<Set<string>>(new Set());
	const questionSourceRef = useRef<QuestionSource>("live");
	const serverRunIdRef = useRef<string | null>(null);

	// 带上手上那份快照的 rev：服务端按它补增量，对不上才重发全量（issue #965）。
	const requestState = (ws: WebSocket | null): void => {
		if (!isWsOpen(ws)) return;
		const rev = chatApi.current.chat.state?.rev;
		ws.send(JSON.stringify({ type: "get_state", ...(rev !== undefined ? { rev } : {}) } satisfies ClientMessage));
	};

	const scheduleResync = (): void => {
		if (resyncTimerRef.current) return;
		resyncTimerRef.current = setTimeout(() => {
			resyncTimerRef.current = null;
			requestState(wsRef.current);
		}, 300);
	};

	const noteDeltaSeq = (conversationId: string, seq: number): void => {
		const map = lastDeltaSeqRef.current;
		const last = map.get(conversationId);
		if (last !== undefined && seq !== last + 1) {
			const c = chatApi.current.chat;
			const active = c.activeConversationId || c.state?.conversationId;
			if (conversationId === active) {
				scheduleResync();
			}
		}
		map.set(conversationId, seq);
	};

	const pushNotice = useCallback((level: Notice["level"], text: string) => {
		const id = ++noticeId.current;
		dispatch({ type: "notice", notice: { id, level, text } });
	}, []);

	useEffect(() => {
		if (!chat.transition) return;
		if (chat.transition.phase === "done" || chat.transition.phase === "error") {
			const timer = setTimeout(() => dispatch({ type: "transition_clear" }), 180);
			return () => clearTimeout(timer);
		}
		const cur = chat.state;
		if (cur && chat.ready && chat.transition.kind !== "cwd") {
			const normTarget = (chat.transition.target ?? "").trim().replace(/\\/g, "/").toLowerCase();
			const normSid = (cur.sessionId ?? "").trim().replace(/\\/g, "/").toLowerCase();
			const normFile = (cur.sessionFile ?? "").trim().replace(/\\/g, "/").toLowerCase();
			const normCid = (cur.conversationId ?? "").trim().replace(/\\/g, "/").toLowerCase();
			if (
				normTarget &&
				(normSid === normTarget ||
					normFile === normTarget ||
					normCid === normTarget ||
					(normSid && (normSid.includes(normTarget) || normTarget.includes(normSid))) ||
					(normFile && (normFile.includes(normTarget) || normTarget.includes(normFile))))
			) {
				dispatch({ type: "transition_clear" });
				return;
			}
		}
		const iv = setInterval(() => {
			if (Date.now() - (chat.transition?.startedAt ?? 0) > 20_000) {
				dispatch({ type: "transition_clear" });
				return;
			}
			dispatch({ type: "transition_tick" });
		}, 160);
		return () => clearInterval(iv);
	}, [chat.transition, chat.state, chat.ready]);

	// 「已声明、还没确认」的目标工作目录：让「先切项目再新建对话」的意图跟着消息走（见 pending-workspace）。
	const pendingCwdRef = useRef<PendingCwd>(null);
	const pendingNewChatPromoteRef = useRef<{ prevConvId?: string } | null>(null);

	const send = useCallback((msg: ClientMessage, context?: AppSendContext) => {
		return sendClientMessage(
			{
				wsRef,
				chatApi,
				pendingCwdRef,
				pendingNewChatPromoteRef,
				answeredQuestionsRef,
				questionSourceRef,
				dispatch,
			},
			msg,
			context,
		);
	}, []);

	const syncPendingQuestion = useCallback((p: UiPendingQuestion | null | undefined, activeConversationId: string) => {
		const decision = resolvePendingQuestion({
			current: chatApi.current.chat.question,
			source: questionSourceRef.current,
			snapshot: p,
			answered: answeredQuestionsRef.current,
			activeConversationId,
			pendingDelivery: hasUnconfirmedAnswer,
		});
		if (!decision.changed) return;
		questionSourceRef.current = decision.source;
		dispatch({ type: "question", question: decision.question });
	}, []);

	setAppSend(send);

	const connect = useCallback(() => {
		openChatSocket({
			t,
			wsRef,
			bridgeRef,
			retryRef,
			timerRef,
			aliveRef,
			lastBeatRef,
			noticeId,
			lastDeltaSeqRef,
			pendingCwdRef,
			pendingNewChatPromoteRef,
			answeredQuestionsRef,
			questionSourceRef,
			serverRunIdRef,
			chatApi,
			dispatch,
			send,
			requestState,
			scheduleResync,
			noteDeltaSeq,
			syncPendingQuestion,
			reconnect: connect,
		});
	}, []);

	useEffect(() => {
		const onLocale = (ev: Event) => {
			const locale = (ev as CustomEvent<string>).detail ?? readUiLocale();
			if (locale) send({ type: "set_locale", locale });
		};
		window.addEventListener(UI_LOCALE_EVENT, onLocale);
		return () => window.removeEventListener(UI_LOCALE_EVENT, onLocale);
	}, [send]);

	useEffect(() => {
		const onStorage = (e: StorageEvent) => {
			const cwd = chat.state?.cwd;
			if (!cwd || !e.key) return;
			if (e.key === sessionsStorageKey(cwd, "all") || e.key === sessionsStorageKey(cwd, chat.engine)) {
				dispatch({ type: "sync_cached_sessions", sessions: readCachedSessions(cwd, "all") });
			}
		};
		window.addEventListener("storage", onStorage);
		return () => window.removeEventListener("storage", onStorage);
	}, [chat.state?.cwd, chat.engine]);

	useEffect(() => {
		aliveRef.current = true;
		connect();
		const watchdog = setInterval(() => {
			if (!aliveRef.current) return;
			const ws = wsRef.current;
			if (isWsOpen(ws) && Date.now() - lastBeatRef.current > 30_000) {
				ws.close();
			}
		}, 5_000);

		const onWake = () => {
			if (!aliveRef.current) return;
			if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
			const ws = wsRef.current;
			if (!ws || ws.readyState === WS_CLOSED || ws.readyState === WS_CLOSING) {
				if (timerRef.current) {
					clearTimeout(timerRef.current);
					timerRef.current = null;
				}
				connect();
				return;
			}
			if (isWsOpen(ws)) {
				if (Date.now() - lastBeatRef.current > 15_000 || !chatApi.current.chat.state) requestState(ws);
			}
		};
		if (typeof document !== "undefined") {
			document.addEventListener("visibilitychange", onWake);
		}
		if (typeof window !== "undefined") {
			window.addEventListener("pageshow", onWake);
			window.addEventListener("online", onWake);
		}

		return () => {
			aliveRef.current = false;
			clearInterval(watchdog);
			if (timerRef.current) {
				clearTimeout(timerRef.current);
				timerRef.current = null;
			}
			if (typeof document !== "undefined") {
				document.removeEventListener("visibilitychange", onWake);
			}
			if (typeof window !== "undefined") {
				window.removeEventListener("pageshow", onWake);
				window.removeEventListener("online", onWake);
			}
			wsRef.current?.close();
			wsRef.current = null;
			bridgeRef.current.clear();
		};
	}, [connect]);

	useEffect(() => {
		const cwd = chat.state?.cwd;
		if (!cwd) return;
		if (!restoreRef.current) {
			restoreRef.current = true;
			const remembered = readLastCwd();
			if (remembered && remembered !== cwd) {
				send({ type: "set_cwd", path: remembered });
				return;
			}
		}
		if (lastCwdRef.current !== cwd) {
			lastCwdRef.current = cwd;
			writeLastCwd(cwd);
			if (cwd && cwd !== "@root" && cwd !== "machine-root") {
				const cached = readCachedProjects();
				const normTarget = normalizeSessionPathKey(cwd);
				const next = [
					{ path: cwd, lastUsed: 0 },
					...cached.filter((p) => normalizeSessionPathKey(p.path) !== normTarget),
				];
				writeCachedProjects(next);
			}
		}
	}, [chat.state?.cwd, send]);

	useEffect(() => {
		setAppGlobals({
			ready: chat.ready,
			status: chat.status,
			cwd: chat.state?.cwd ?? "",
			projects: chat.projects,
			workspaceRoots: chat.state?.workspaceRoots ?? [],
			pathCompletions: chat.pathCompletions,
			homeDir: chat.state?.homeDir ?? "",
			desktopDir: chat.state?.desktopDir ?? "",
			chatUploadMaxMb: chat.settings?.chatUploadMaxMb ?? 20,
			workspaceUploadMaxMb: chat.settings?.workspaceUploadMaxMb ?? 100,
			folderUploadMaxMb: chat.settings?.folderUploadMaxMb ?? 32,
			...(chat.state?.engineCapabilities ? { engineCapabilities: chat.state.engineCapabilities } : {}),
		});
	}, [
		chat.ready,
		chat.status,
		chat.state?.cwd,
		chat.projects,
		chat.state?.workspaceRoots,
		chat.pathCompletions,
		chat.state?.homeDir,
		chat.state?.desktopDir,
		chat.settings?.chatUploadMaxMb,
		chat.settings?.workspaceUploadMaxMb,
		chat.settings?.folderUploadMaxMb,
		chat.state?.engineCapabilities,
	]);

	// 用量采样：每帧都调，`recordUsageSample` 自己判「读数没变就不记」，所以只会在真的花钱/涨上下文时落一条。
	useEffect(() => {
		const state = chat.state;
		if (!state) return;
		recordUsageSample({ conversationId: state.conversationId, engine: chat.engine ?? "pi", stats: state.stats });
	}, [chat.state, chat.engine]);

	const dismissNotice = useCallback((id: number) => dispatch({ type: "dismiss_notice", id }), []);

	const terminalCreate = useCallback(
		(meta: TerminalMeta) => {
			const current = chatApi.current.chat;
			if (
				!current.ready ||
				current.terminals.some(
					(t) =>
						t.id === meta.id &&
						(t.ownerKind ?? "client") === (meta.ownerKind ?? "client") &&
						((meta.ownerKind ?? "client") === "client" || t.conversationId === meta.conversationId),
				)
			)
				return;
			const ownerKind = meta.ownerKind ?? "client";
			const route = {
				terminalId: meta.id,
				conversationId: meta.conversationId,
				ownerKind,
				cols: meta.cols,
				rows: meta.rows,
			};
			const sent = meta.command
				? send({ type: "run_command", ...route, command: meta.command })
				: send({
						type: "terminal_create",
						...route,
						ownerKind: "client",
						title: meta.title,
						cwd: meta.cwd,
						agentBash: meta.agentBash,
						nativeCli: meta.nativeCli,
						locale: readUiLocale(),
					});
			if (sent) dispatch({ type: "terminal_add", meta: { ...meta, ownerKind } });
		},
		[send],
	);
	const terminalClose = useCallback(
		(id: string, ownerKind: TerminalOwnerKind = "client", conversationId?: string) =>
			dispatch({ type: "terminal_remove", id, ownerKind, conversationId }),
		[],
	);
	const terminalRestart = useCallback(
		(id: string, ownerKind: TerminalOwnerKind = "client", conversationId?: string) =>
			dispatch({ type: "terminal_restart", terminalId: id, ownerKind, conversationId }),
		[],
	);

	const terminalSelect = useCallback((id: string) => dispatch({ type: "terminal_active", id }), []);
	const terminalRegister = useCallback(
		(conversationId: string, id: string, writer: TerminalWriter, ownerKind: TerminalOwnerKind = "client") =>
			bridgeRef.current.register(conversationId, id, writer, ownerKind),
		[],
	);

	const chatApi = useRef({
		chat,
		send,
		pushNotice,
		dismissNotice,
		terminal: {
			create: terminalCreate,
			close: terminalClose,
			register: terminalRegister,
			restart: terminalRestart,
			select: terminalSelect,
		},
	});
	chatApi.current = {
		chat,
		send,
		pushNotice,
		dismissNotice,
		terminal: {
			create: terminalCreate,
			close: terminalClose,
			register: terminalRegister,
			restart: terminalRestart,
			select: terminalSelect,
		},
	};
	return chatApi.current;
}
