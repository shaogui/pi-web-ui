import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWorktreeRefresh } from "./components/WorktreeBanner";
import { useOverlayZIndex } from "./overlay-stack";
import "./native-cli.css";
import { AppModals } from "./app/AppModals";
import { WorkspaceShell } from "./app/WorkspaceShell";
import { useAppNotificationsAndTts } from "./app/use-app-notifications-tts";
import { useAppUiSlots } from "./app/use-app-ui-slots";
import { useChatAttachments, type PendingAttachment } from "./app/use-chat-attachments";
import { useDeepLink } from "./app/use-deep-link";
import { usePanelLayout } from "./app/use-panel-layout";
import { usePluginHostBridge } from "./app/use-plugin-host-bridge";
import { usePreviewOpenState } from "./app/use-preview-open-state";
import { useWorkspaceNavigation } from "./app/use-workspace-navigation";
export type { PendingAttachment };
import { emitPluginHostLocale, emitPluginHostTheme, emitPluginHostView, emitPluginHostModel } from "./plugin-host";
import { getDesktopBrowserReferenceBridge, notifyDesktopBrowserReferenceReady } from "./desktop";
import { browserReferenceAttachments } from "./browser-tab-reference";
import { useChat } from "./use-chat";
import { openDeviceGroup } from "./device-group-navigation";
import type { ClientMessage, NativeCliConversation } from "./types";
import { useT, useI18n } from "./i18n";
import { quickPhraseDefaults } from "./quick-phrases";
import { loadSoundSettings, type SoundSettings } from "./sounds";
import { loadTtsSettings, type TtsSettings } from "./tts";
import { useWideChat, useHideModelRow } from "./chat-width-settings";
import { resolveProjectDisplayName, useProjectTitle } from "./title-settings";
import { useFaviconSettings, resolveInstanceName, syncServerFaviconConfig } from "./favicon-settings";
import { useUnreadConversationKeys } from "./unread-conversations";
import { useTheme } from "./theme";
import { useWallpaperEffect } from "./wallpaper";
import { showBanner, dismissBanner, dismissBannersWhere } from "./banner-notice";
import { registerAttachmentSink, registerSessionSwitchSink, composeToComposer, focusComposer } from "./composer-bridge";
import { appendDraftAttachments } from "./composer-draft";

type ViewName = import("./components/BarItem").ViewName;
export function App() {
	const t = useT();
	const { locale } = useI18n();
	const { chat, send, dismissNotice, pushNotice, terminal } = useChat();
	const sharedReadOnly = chat.state?.sharedConversation?.readOnly === true || chat.state?.readOnly === true;
	const quickSeedRef = useRef(false);
	// 插件通用 toast：plugin-host 会在无 notifyAction 依赖时 dispatch "pi-web-ui:toast"，接到全局 NoticeToast
	useEffect(() => {
		const onPluginToast = (event: Event) => {
			const detail = (event as CustomEvent).detail as { text?: unknown; level?: unknown } | undefined;
			const text = typeof detail?.text === "string" ? detail.text.trim() : "";
			if (!text) return;
			const level = detail?.level === "warning" || detail?.level === "error" ? detail.level : "info";
			pushNotice(level, text);
		};
		window.addEventListener("pi-web-ui:toast", onPluginToast);
		return () => window.removeEventListener("pi-web-ui:toast", onPluginToast);
	}, [pushNotice]);
	useEffect(() => {
		if (!chat.ready || !chat.settings) return;
		if (quickSeedRef.current || chat.settings.quickPhrasesSeeded) return;
		quickSeedRef.current = true;
		if (chat.settings.quickPhrases.length === 0) {
			send({
				type: "set_settings",
				quickPhrases: quickPhraseDefaults(t),
				quickPhrasesSeeded: true,
			});
		}
	}, [chat.ready, chat.settings, send, t]);
	const cwd = chat.state?.cwd ?? "";
	const projectTitle = useProjectTitle();
	const faviconSettings = useFaviconSettings();
	const instanceName = resolveInstanceName(faviconSettings);

	useEffect(() => {
		void syncServerFaviconConfig();
	}, []);

	useEffect(() => {
		const name = projectTitle ? resolveProjectDisplayName(cwd, chat.projects) : "";
		const base = name ? `${name} — keel` : t("docTitle");
		document.title = instanceName ? `[${instanceName}] ${base}` : base;
	}, [cwd, chat.projects, projectTitle, instanceName, t]);
	const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
	useEffect(() => {
		registerAttachmentSink((items) => setAttachments((prev) => appendDraftAttachments(prev, items)));
		return () => registerAttachmentSink(null);
	}, []);
	const [viewChosen, setView] = useState<ViewName>(() =>
		new URLSearchParams(window.location.search).get("view") === "devices" ? "devices" : "chat",
	);
	const {
		previewFiles,
		setPreviewFiles,
		previewIndex,
		setPreviewIndex,
		previewFile,
		pluginFile,
		setPluginFile,
		lightboxImage,
		setLightboxImage,
		openFile,
		openInVscodeEditor,
	} = usePreviewOpenState(setView);
	// 内置浏览器的标签页右键「引用到输入框」→ 主进程转一手推过来，插成「页面 chip」（和面板里引用 / @页面 同一种）
	useEffect(() => {
		const subscribe = getDesktopBrowserReferenceBridge();
		if (!subscribe) return;
		// 订阅成功就报一声：壳拿它区分「页面加载完了」与「界面真能收」（界面由内核提供，可能是旧版）
		notifyDesktopBrowserReferenceReady();
		return subscribe((payload) => {
			const attachments = browserReferenceAttachments(payload);
			if (!attachments.length) return;
			// 输入框可能还没挂好（应用刚起来就右键）：隔一拍重试，别把用户这一次引用丢掉
			let attempts = 3;
			const deliver = () => {
				if (composeToComposer({ attachments })) return;
				if (--attempts > 0) window.setTimeout(deliver, 400);
			};
			deliver();
		});
	}, []);
	const [appDragOver, setAppDragOver] = useState(false);
	useEffect(() => {
		const clear = () => setAppDragOver(false);
		window.addEventListener("drop", clear, true);
		return () => window.removeEventListener("drop", clear, true);
	}, []);
	const [nativeCliCreateCwd, setNativeCliCreateCwd] = useState<string | null>(null);
	const [nativeCliCreating, setNativeCliCreating] = useState(false);
	const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
	const [deviceGroupCreateOpen, setDeviceGroupCreateOpen] = useState(false);
	useEffect(() => {
		registerSessionSwitchSink(() => {
			setActiveGroupId(null);
			setView("chat");
		});
		return () => registerSessionSwitchSink(null);
	}, []);
	useEffect(() => {
		const open = (event: Event) => {
			const detail = (event as CustomEvent).detail;
			if (!detail || typeof detail !== "object") return;
			if (detail.create === true) {
				setDeviceGroupCreateOpen(true);
				return;
			}
			openDeviceGroup({
				roomId: typeof detail.roomId === "string" ? detail.roomId : undefined,
				create: detail.create === true,
				manage: detail.manage === true,
			});
			if (typeof detail.roomId === "string" && !detail.manage && !detail.create) {
				setActiveGroupId(detail.roomId);
				setView("chat");
			} else {
				setActiveGroupId(null);
				setView("devices");
			}
		};
		window.addEventListener("pi-web-ui:device-group-open", open);
		return () => window.removeEventListener("pi-web-ui:device-group-open", open);
	}, []);
	const tabOn = (tab: string) =>
		!chat.tabs || tab === "chat" || tab === "devices" || tab === "worktrees" || chat.tabs.includes(tab);
	const viewTab = viewChosen.startsWith("plugin:") ? "plugins" : viewChosen;
	const view: ViewName =
		tabOn(viewTab) &&
		viewChosen !== "native-cli" &&
		(!sharedReadOnly || viewChosen === "chat" || viewChosen === "devices")
			? viewChosen
			: "chat";
	const isNativeCliConversation = Boolean(chat.state?.nativeCli) && !activeGroupId && !sharedReadOnly;
	// 终端 / Git 抽屉不遮住聊天区，所以这三个 view 下聊天主体仍算“可见”。
	const chatPaneVisible = view === "chat" || view === "terminal" || view === "git";
	const [cachedNativeClis, setCachedNativeClis] = useState<
		Record<string, { nativeCli: NativeCliConversation; cwd: string }>
	>({});

	useEffect(() => {
		if (isNativeCliConversation && chat.state?.nativeCli && chat.state.conversationId) {
			const id = chat.state.conversationId;
			const nativeCli = chat.state.nativeCli;
			const cwd = chat.state.cwd;
			setCachedNativeClis((prev) => {
				const current = prev[id];
				if (current && current.nativeCli === nativeCli && current.cwd === cwd) return prev;
				return { ...prev, [id]: { nativeCli, cwd } };
			});
		}
	}, [isNativeCliConversation, chat.state?.nativeCli, chat.state?.conversationId, chat.state?.cwd]);

	useEffect(() => {
		const liveConvIds = new Set(chat.conversations.map((c) => c.id));
		setCachedNativeClis((prev) => {
			let changed = false;
			const next: typeof prev = {};
			for (const [id, val] of Object.entries(prev)) {
				if (liveConvIds.has(id)) {
					next[id] = val;
				} else {
					changed = true;
				}
			}
			return changed ? next : prev;
		});
	}, [chat.conversations]);

	const nativeCliViewRef = useRef(false);
	nativeCliViewRef.current = view === "chat" && isNativeCliConversation;
	const refreshWorktrees = useCallback(() => send({ type: "refresh_worktrees" }), [send]);
	useWorktreeRefresh(chat.state?.worktree?.mainPath, refreshWorktrees);
	// 工作树是浮层而不是换页视图：view 保持 chat，只有这个开关决定窗口在不在。
	const [worktreeOpen, setWorktreeOpen] = useState(false);
	const pendingWorktreeSwitch = useRef<{ source: string; target: string } | null>(null);
	useEffect(() => {
		const pending = pendingWorktreeSwitch.current;
		if (!pending || !chat.state?.cwd) return;
		if (!worktreeOpen) {
			pendingWorktreeSwitch.current = null;
			return;
		}
		if (chat.state.cwd === pending.target || chat.state.worktree?.currentPath === pending.target) {
			pendingWorktreeSwitch.current = null;
			setWorktreeOpen(false);
			focusComposer();
		} else if (chat.state.cwd !== pending.source) {
			pendingWorktreeSwitch.current = null;
		}
	}, [chat.state?.cwd, chat.state?.worktree?.currentPath, worktreeOpen]);
	const {
		enabledPlugins,
		uiSlots,
		uiPrimary,
		uiOverflow,
		uiLeftSessions,
		uiLeftProjectsActions,
		uiLeftProject,
		uiLeftRunningActions,
		uiLeftHistoryActions,
		uiLeftSections,
		uiLeftRunning,
		uiLeftHistory,
		uiTerminalToolbar,
		uiScmToolbar,
		uiGoalbarActions,
		uiChatHeader,
		uiChatEmpty,
		uiFilePreviewToolbar,
		presetNames,
		uiNoticeActions,
		uiSidebarLeft,
		uiSidebarRight,
	} = useAppUiSlots(chat, locale);
	const {
		pluginViews,
		failedPluginViews,
		setOpenModalId,
		openModalEntry,
		openModalPluginId,
		pluginDirPicker,
		setPluginDirPicker,
		pluginModelPicker,
		setPluginModelPicker,
		pluginPathConfirm,
		setPluginPathConfirm,
		pluginPathConfirmRef,
		pluginDialog,
		setPluginDialog,
		pluginDialogRef,
		pluginDialogSel,
		setPluginDialogSel,
		pluginDialogInput,
		setPluginDialogInput,
		pluginNotify,
		setPluginNotify,
		pluginNotifyRef,
		onUiAction,
		renderLeftPluginSectionBody,
		onPluginRunningAction,
	} = usePluginHostBridge({
		chat,
		enabledPlugins,
		uiSlots,
		send,
		pushNotice,
		setView,
		openInVscodeEditor,
	});
	const {
		termDrawerOpen,
		setTermDrawerOpen,
		termCollapsed,
		setTermCollapsed,
		bottomTab,
		setBottomTab,
		setRightTab,
		leftWidth,
		rightWidth,
		setRightWidth,
		resizeLeft,
		resizeRight,
		leftCollapsed,
		rightCollapsed,
		setRightCollapsed,
		gitDrawerOpen,
		toggleLeft,
		toggleRight,
		drawer,
		setDrawer,
		layoutRef,
		isMobile,
	} = usePanelLayout(view, setView);
	const unreadConvKeys = useUnreadConversationKeys();
	const [setupDismissed, setSetupDismissed] = useState(() => {
		try {
			return localStorage.getItem("pi_web_setup_dismissed") === "1";
		} catch {
			return false;
		}
	});
	const dismissSetup = () => {
		setSetupDismissed(true);
		try {
			localStorage.setItem("pi_web_setup_dismissed", "1");
		} catch {}
	};
	const [manageModelsOpen, setManageModelsOpen] = useState(false);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [settingsInitialSection, setSettingsInitialSection] = useState<"plugins" | undefined>();
	const [sandboxModalMode, setSandboxModalMode] = useState<"create" | "promote" | "apply" | null>(null);
	const openSandboxCreateModal = useCallback(() => setSandboxModalMode("create"), []);
	// 项目选择器由 App 单实例持有：顶栏 chip、侧栏停靠栏、cwd chip 都能打开同一个。
	const [projectPickerOpen, setProjectPickerOpen] = useState(false);
	const openProjectPicker = useCallback(() => setProjectPickerOpen(true), []);
	const transitionKind = chat.transition?.kind;
	const transitionTarget = chat.transition?.target;
	const transitionProgress = chat.transition?.progress;
	const leftPanelTransition = useMemo(
		() =>
			transitionKind && transitionTarget !== undefined
				? { kind: transitionKind, target: transitionTarget, progress: transitionProgress ?? 0 }
				: null,
		[transitionKind, transitionTarget, transitionProgress],
	);
	const [answeredPathRequests, setAnsweredPathRequests] = useState<Set<string>>(() => new Set());
	const answerPathRequest = (id: string, ok: boolean) => {
		send({ type: "plugin_path_response", id, ok });
		setAnsweredPathRequests((prev) => new Set(prev).add(id));
	};
	const pendingPathRequest = chat.pathRequests.find((r) => !answeredPathRequests.has(r.id)) ?? null;
	const [answeredPermRequests, setAnsweredPermRequests] = useState<Set<string>>(() => new Set());
	const answerPermRequest = (id: string, ok: boolean, remember = false) => {
		send({ type: "plugin_permission_response", id, ok, ...(remember ? { remember: true } : {}) });
		setAnsweredPermRequests((prev) => new Set(prev).add(id));
	};
	const pendingPermRequest = chat.permRequests.find((r) => !answeredPermRequests.has(r.id)) ?? null;
	// 插件授权/路径请求是打断式浮层：层级跟着叠栈走，才能盖住已打开的预览/详情
	const permOverlayZIndex = useOverlayZIndex(!!(pendingPermRequest || pendingPathRequest || pluginPathConfirm));
	const wide = useWideChat();
	const hideModelRow = useHideModelRow();
	const reasking = !!chat.reaskConversationId && chat.reaskConversationId === chat.state?.conversationId;
	const isMinimalEmpty =
		!isNativeCliConversation &&
		!!chat.settings?.minimalNewChat &&
		(chat.state?.messages?.length ?? 0) === 0 &&
		!chat.state?.streamingMessage &&
		!chat.state?.isStreaming &&
		!reasking;
	const [bgTasksOpen, setBgTasksOpen] = useState(false);
	// Global search panel (sessions / projects / workspace files).
	const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
	const [iconEditOpen, setIconEditOpen] = useState(false);
	const [searchJump, setSearchJump] = useState<{
		path: string;
		role: string;
		timestamp: number;
	} | null>(null);
	useEffect(() => {
		if (!searchJump) return;
		const t = setTimeout(() => setSearchJump(null), 15_000);
		return () => clearTimeout(t);
	}, [searchJump]);

	const activeSessionId = chat.state?.sessionId ?? "";
	const { urlJump, setUrlJump } = useDeepLink({
		ready: chat.ready,
		activeSessionId,
		notices: chat.notices,
		send,
		pushNotice,
		setView,
		setActiveGroupId,
	});
	// Ctrl+K / Cmd+K opens global search (also reachable via the topbar button).
	const [sound, setSound] = useState<SoundSettings>(loadSoundSettings);
	const [tts, setTts] = useState<TtsSettings>(loadTtsSettings);
	const { themes, theme, switchTheme, reloadThemes } = useTheme();
	const [themeMarketOpen, setThemeMarketOpen] = useState(false);
	useWallpaperEffect();
	useEffect(() => {
		try {
			if (typeof emitPluginHostTheme === "function") emitPluginHostTheme(theme ?? "");
		} catch {}
	}, [theme]);
	useEffect(() => {
		try {
			if (typeof emitPluginHostLocale === "function") emitPluginHostLocale(locale);
		} catch {}
	}, [locale]);
	useEffect(() => {
		try {
			if (typeof emitPluginHostView === "function") emitPluginHostView(view);
		} catch {}
	}, [view]);
	useEffect(() => {
		try {
			const m = chat.state?.model;
			const mid = m ? `${m.provider}/${m.id}` : null;
			if (typeof emitPluginHostModel === "function") emitPluginHostModel(mid);
		} catch {}
	}, [chat.state?.model?.provider, chat.state?.model?.id]);
	useAppNotificationsAndTts({ chat, activeSessionId, sound, tts, send, pushNotice });

	const panelSend = useCallback(
		(msg: ClientMessage) => {
			if (!msg.type.startsWith("list_") && !msg.type.startsWith("get_")) {
				setDrawer(null);
			}
			return send(msg);
		},
		[send],
	);

	const dismissedQuestionIdsRef = useRef<Set<string>>(new Set());
	const activeConvId = chat.activeConversationId || chat.state?.conversationId || "";

	useEffect(() => {
		const convsWithQuestion = chat.conversations.filter((c) => c.hasQuestion);
		const currentQuestionConvIds = new Set(convsWithQuestion.map((c) => c.id));
		const currentQuestionIds = new Set(convsWithQuestion.map((c) => c.questionId).filter(Boolean) as string[]);

		for (const qid of dismissedQuestionIdsRef.current) {
			if (!currentQuestionIds.has(qid)) {
				dismissedQuestionIdsRef.current.delete(qid);
			}
		}

		for (const c of convsWithQuestion) {
			const bannerId = `question-${c.id}`;
			if (c.id === activeConvId) {
				dismissBanner(bannerId, { silent: true });
				continue;
			}
			if (c.questionId && dismissedQuestionIdsRef.current.has(c.questionId)) {
				continue;
			}
			showBanner({
				id: bannerId,
				type: "question",
				title: c.title || t("chat"),
				message: c.questionTitle || t("waitingQuestionBadge"),
				persistent: true,
				dismissible: true,
				data: { conversationId: c.id, questionId: c.questionId },
				onClose: () => {
					if (c.questionId) dismissedQuestionIdsRef.current.add(c.questionId);
				},
				onClick: () => {
					panelSend({ type: "switch_conversation", id: c.id });
					dismissBanner(bannerId, { silent: true });
				},
			});
		}

		dismissBannersWhere(
			(b) => {
				const convId = b.data?.conversationId as string | undefined;
				if (!convId) return false;
				return !currentQuestionConvIds.has(convId) || convId === activeConvId;
			},
			{ silent: true },
		);
	}, [chat.conversations, activeConvId, panelSend, t]);

	const openManageModels = useCallback(() => setManageModelsOpen(true), []);
	const {
		attach,
		attachmentProgress,
		addImageFiles,
		addLocalFiles,
		addNativeCliFiles,
		onEditMessage,
		onRemoveQueued,
		recallDrafts,
		onRecallQueued,
		userPromptNonce,
		handleSent,
		handleAbort,
		removeAttachmentCb,
		annotateImageCb,
		addImageFilesCb,
		addLocalFilesCb,
		searchFilesCb,
		addPathAttachmentCb,
	} = useChatAttachments({
		chat,
		send,
		pushNotice,
		setAttachments,
		nativeCliViewRef,
	});

	const model = chat.state?.model;
	const thinkingLevel = chat.state?.thinkingLevel;
	const availableThinkingLevels = chat.state?.availableThinkingLevels;
	const modelState = useMemo(
		() =>
			model
				? {
						model,
						thinkingLevel: thinkingLevel ?? "off",
						availableThinkingLevels: availableThinkingLevels ?? [],
					}
				: null,
		[model, thinkingLevel, availableThinkingLevels],
	);

	const {
		openTerminalDrawer,
		closeDrawer,
		handleViewChange,
		zenMode,
		toggleZenMode,
		openNativeCliCreate,
		bottomDockTabs,
		scmTab,
		createNativeCliConversation,
		sidebarBarProps,
	} = useWorkspaceNavigation({
		chat,
		terminal,
		send,
		pushNotice,
		cwd,
		sharedReadOnly,
		view,
		setView,
		worktreeOpen,
		setWorktreeOpen,
		isMobile,
		drawer,
		setDrawer,
		termDrawerOpen,
		setTermDrawerOpen,
		gitDrawerOpen,
		termCollapsed,
		setTermCollapsed,
		setBottomTab,
		rightCollapsed,
		setRightCollapsed,
		setRightTab,
		setRightWidth,
		enabledPlugins,
		uiSlots,
		uiTerminalToolbar,
		uiScmToolbar,
		onUiAction,
		setGlobalSearchOpen,
		setSettingsInitialSection,
		setSettingsOpen,
		setBgTasksOpen,
		openSandboxCreateModal,
		openProjectPicker,
		projectPickerOpen,
		nativeCliCreateCwd,
		setNativeCliCreateCwd,
		nativeCliCreating,
		setNativeCliCreating,
		theme,
		themes,
		switchTheme,
		reloadThemes,
		setThemeMarketOpen,
	});

	return (
		<WorkspaceShell
			chat={chat}
			terminal={terminal}
			send={send}
			pushNotice={pushNotice}
			dismissNotice={dismissNotice}
			panelSend={panelSend}
			locale={locale}
			view={view}
			setView={setView}
			worktreeOpen={worktreeOpen}
			setWorktreeOpen={setWorktreeOpen}
			handleViewChange={handleViewChange}
			zenMode={zenMode}
			toggleZenMode={toggleZenMode}
			appDragOver={appDragOver}
			setAppDragOver={setAppDragOver}
			nativeCliViewRef={nativeCliViewRef}
			addNativeCliFiles={addNativeCliFiles}
			addImageFiles={addImageFiles}
			addLocalFiles={addLocalFiles}
			termDrawerOpen={termDrawerOpen}
			gitDrawerOpen={gitDrawerOpen}
			termCollapsed={termCollapsed}
			setTermCollapsed={setTermCollapsed}
			enabledPlugins={enabledPlugins}
			uiSlots={uiSlots}
			uiPrimary={uiPrimary}
			uiOverflow={uiOverflow}
			uiNoticeActions={uiNoticeActions}
			uiSidebarLeft={uiSidebarLeft}
			uiSidebarRight={uiSidebarRight}
			uiLeftSessions={uiLeftSessions}
			uiLeftProjectsActions={uiLeftProjectsActions}
			uiLeftProject={uiLeftProject}
			uiLeftRunningActions={uiLeftRunningActions}
			uiLeftHistoryActions={uiLeftHistoryActions}
			uiLeftSections={uiLeftSections}
			uiLeftRunning={uiLeftRunning}
			uiLeftHistory={uiLeftHistory}
			uiChatHeader={uiChatHeader}
			uiChatEmpty={uiChatEmpty}
			uiGoalbarActions={uiGoalbarActions}
			sidebarBarProps={sidebarBarProps}
			onUiAction={onUiAction}
			renderLeftPluginSectionBody={renderLeftPluginSectionBody}
			onPluginRunningAction={onPluginRunningAction}
			openNativeCliCreate={openNativeCliCreate}
			nativeCliCreateCwd={nativeCliCreateCwd}
			nativeCliCreating={nativeCliCreating}
			setNativeCliCreateCwd={setNativeCliCreateCwd}
			createNativeCliConversation={createNativeCliConversation}
			drawer={drawer}
			setDrawer={setDrawer}
			closeDrawer={closeDrawer}
			setSettingsInitialSection={setSettingsInitialSection}
			setSettingsOpen={setSettingsOpen}
			setBgTasksOpen={setBgTasksOpen}
			setGlobalSearchOpen={setGlobalSearchOpen}
			iconEditOpen={iconEditOpen}
			setIconEditOpen={setIconEditOpen}
			setSandboxModalMode={setSandboxModalMode}
			openSandboxCreateModal={openSandboxCreateModal}
			openProjectPicker={openProjectPicker}
			projectPickerOpen={projectPickerOpen}
			setProjectPickerOpen={setProjectPickerOpen}
			themes={themes}
			theme={theme}
			switchTheme={switchTheme}
			reloadThemes={reloadThemes}
			setThemeMarketOpen={setThemeMarketOpen}
			pluginNotify={pluginNotify}
			pluginNotifyRef={pluginNotifyRef}
			setPluginNotify={setPluginNotify}
			pluginDialog={pluginDialog}
			pluginDialogRef={pluginDialogRef}
			setPluginDialog={setPluginDialog}
			pluginDialogSel={pluginDialogSel}
			setPluginDialogSel={setPluginDialogSel}
			pluginDialogInput={pluginDialogInput}
			setPluginDialogInput={setPluginDialogInput}
			model={model}
			layoutRef={layoutRef}
			leftWidth={leftWidth}
			rightWidth={rightWidth}
			isMobile={isMobile}
			leftCollapsed={leftCollapsed}
			rightCollapsed={rightCollapsed}
			toggleLeft={toggleLeft}
			toggleRight={toggleRight}
			resizeLeft={resizeLeft}
			resizeRight={resizeRight}
			wide={wide}
			hideModelRow={hideModelRow}
			isMinimalEmpty={isMinimalEmpty}
			unreadConvKeys={unreadConvKeys}
			activeGroupId={activeGroupId}
			setActiveGroupId={setActiveGroupId}
			presetNames={presetNames}
			leftPanelTransition={leftPanelTransition}
			cachedNativeClis={cachedNativeClis}
			isNativeCliConversation={isNativeCliConversation}
			chatPaneVisible={chatPaneVisible}
			sharedReadOnly={sharedReadOnly}
			activeConvId={activeConvId}
			onEditMessage={onEditMessage}
			onRemoveQueued={onRemoveQueued}
			onRecallQueued={onRecallQueued}
			searchJump={searchJump}
			setSearchJump={setSearchJump}
			urlJump={urlJump}
			setUrlJump={setUrlJump}
			userPromptNonce={userPromptNonce}
			attachmentProgress={attachmentProgress}
			handleAbort={handleAbort}
			modelState={modelState}
			attachments={attachments}
			removeAttachmentCb={removeAttachmentCb}
			annotateImageCb={annotateImageCb}
			addImageFilesCb={addImageFilesCb}
			addLocalFilesCb={addLocalFilesCb}
			addPathAttachmentCb={addPathAttachmentCb}
			searchFilesCb={searchFilesCb}
			openManageModels={openManageModels}
			handleSent={handleSent}
			recallDrafts={recallDrafts}
			attach={attach}
			openFile={openFile}
			openInVscodeEditor={openInVscodeEditor}
			scmTab={scmTab}
			setRightTab={setRightTab}
			refreshWorktrees={refreshWorktrees}
			pendingWorktreeSwitch={pendingWorktreeSwitch}
			pluginViews={pluginViews}
			failedPluginViews={failedPluginViews}
			bottomDockTabs={bottomDockTabs}
			bottomTab={bottomTab}
			setBottomTab={setBottomTab}
		>
			<AppModals
				chat={chat}
				send={send}
				terminal={terminal}
				sharedReadOnly={sharedReadOnly}
				isNativeCliConversation={isNativeCliConversation}
				setupDismissed={setupDismissed}
				dismissSetup={dismissSetup}
				manageModelsOpen={manageModelsOpen}
				setManageModelsOpen={setManageModelsOpen}
				settingsOpen={settingsOpen}
				setSettingsOpen={setSettingsOpen}
				settingsInitialSection={settingsInitialSection}
				setSettingsInitialSection={setSettingsInitialSection}
				onOpenIconEdit={() => setIconEditOpen(true)}
				onOpenManageModels={() => {
					setSettingsOpen(false);
					setManageModelsOpen(true);
				}}
				openTerminalDrawer={openTerminalDrawer}
				themeMarketOpen={themeMarketOpen}
				setThemeMarketOpen={setThemeMarketOpen}
				bgTasksOpen={bgTasksOpen}
				setBgTasksOpen={setBgTasksOpen}
				globalSearchOpen={globalSearchOpen}
				setGlobalSearchOpen={setGlobalSearchOpen}
				setSearchJump={setSearchJump}
				deviceGroupCreateOpen={deviceGroupCreateOpen}
				setDeviceGroupCreateOpen={setDeviceGroupCreateOpen}
				sandboxModalMode={sandboxModalMode}
				setSandboxModalMode={setSandboxModalMode}
				previewFile={previewFile}
				previewFiles={previewFiles}
				previewIndex={previewIndex}
				setPreviewIndex={setPreviewIndex}
				setPreviewFiles={setPreviewFiles}
				pluginFile={pluginFile}
				setPluginFile={setPluginFile}
				lightboxImage={lightboxImage}
				setLightboxImage={setLightboxImage}
				openFile={openFile}
				attach={attach}
				uiSlots={uiSlots}
				uiFilePreviewToolbar={uiFilePreviewToolbar}
				onUiAction={onUiAction}
				openModalEntry={openModalEntry}
				openModalPluginId={openModalPluginId}
				pluginViews={pluginViews}
				setOpenModalId={setOpenModalId}
				pluginDirPicker={pluginDirPicker}
				setPluginDirPicker={setPluginDirPicker}
				pluginModelPicker={pluginModelPicker}
				setPluginModelPicker={setPluginModelPicker}
				pendingPermRequest={pendingPermRequest}
				answerPermRequest={answerPermRequest}
				pendingPathRequest={pendingPathRequest}
				answerPathRequest={answerPathRequest}
				pluginPathConfirm={pluginPathConfirm}
				pluginPathConfirmRef={pluginPathConfirmRef}
				setPluginPathConfirm={setPluginPathConfirm}
				permOverlayZIndex={permOverlayZIndex}
				setRightCollapsed={setRightCollapsed}
				setDrawer={setDrawer}
				sound={sound}
				setSound={setSound}
				tts={tts}
				setTts={setTts}
				themes={themes}
				theme={theme}
				switchTheme={switchTheme}
				reloadThemes={reloadThemes}
			/>
		</WorkspaceShell>
	);
}
