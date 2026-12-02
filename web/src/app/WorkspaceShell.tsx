import {
	lazy,
	Suspense,
	useCallback,
	type ComponentProps,
	type CSSProperties,
	type Dispatch,
	type MutableRefObject,
	type ReactNode,
	type RefObject,
	type SetStateAction,
} from "react";
import { FiBookmark, FiCheck, FiCpu, FiFeather, FiRefreshCw, FiTrash2, FiUpload, FiX } from "react-icons/fi";
import { LuFlaskConical } from "react-icons/lu";
import type { AppSendContext } from "../app-globals";
import type { BarHostProps, ViewName } from "../components/BarItem";
import type { BottomDockTab } from "../components/BottomDock";
import { ChatInput } from "../components/ChatInput";
import { ContextMenu } from "../components/ContextMenu";
import { DeferredMount } from "../components/DeferredMount";
import { Dialog } from "../components/Dialog";
import { FooterBar } from "../components/FooterBar";
import { GoalBar } from "../components/GoalBar";
import { IconEditor } from "../components/IconEditor";
import { LeftPanel } from "../components/LeftPanel";
import { MessageList } from "../components/MessageList";
import { NativeCliCreateModal } from "../components/NativeCliCreateModal";
import { PlanBoard } from "../components/PlanBoard";
import { PluginView } from "../components/PluginView";
import { PluginViewFallback } from "../components/PluginViewFallback";
import { ProjectPickerHost } from "../components/ProjectPickerHost";
import { TemplateProvider } from "../components/PromptTemplates";
import { QuestionQueue } from "../components/QuestionQueue";
import { RemoteDesktopWindow } from "../components/RemoteDesktopWindow";
import { RightPanel } from "../components/RightPanel";
import { SideDock } from "../components/SideDock";
import { ToolApprovalDialog } from "../components/ToolApprovalDialog";
import { TopBar } from "../components/TopBar";
import { WorktreeModal } from "../components/WorktreeBanner";
import { useT } from "../i18n";
import { isRasterImage } from "../image-paste";
import { recordModelUsage } from "../model-usage";
import type { LoadedPluginView } from "../plugin-loader";
import { mergeOwnedPending, resolveQuestionQueue } from "../question-queue";
import { renderSlotToolbar } from "../slot-toolbar";
import { saveTerminalDockPrefs, useTerminalDock } from "../terminal-dock";
import type { ClientMessage, UiMessage, UiPluginInfo } from "../types";
import { HIDDEN_FROM_LAYOUT_ITEM_IDS, type buildUiSlots, type UiSlotEntry } from "../ui-slots";
import type { ChatState, Notice, useChat } from "../use-chat";
import { NoticeToast } from "./NoticeToast";
import { PanelRail, ResizeHandle } from "./PanelChrome";
import { RIGHT_TAB_SCM, transitionLabel } from "./panel-utils";
import type { usePluginHostBridge } from "./use-plugin-host-bridge";

const BottomDock = lazy(() => import("../components/BottomDock").then((m) => ({ default: m.BottomDock })));
const NativeCliPanel = lazy(() => import("../components/NativeCliPanel").then((m) => ({ default: m.NativeCliPanel })));
const DeviceCenter = lazy(() => import("../components/DeviceCenter").then((m) => ({ default: m.DeviceCenter })));
const CanvasStudio = lazy(() => import("../components/canvas/CanvasStudio").then((m) => ({ default: m.CanvasStudio })));
const GroupConversation = lazy(() =>
	import("../components/GroupConversation").then((m) => ({ default: m.GroupConversation })),
);

const EMPTY_MESSAGES: UiMessage[] = [];

type PluginBridge = ReturnType<typeof usePluginHostBridge>;

export interface WorkspaceShellProps {
	chat: ChatState;
	terminal: ReturnType<typeof useChat>["terminal"];
	send: (msg: ClientMessage, context?: AppSendContext) => boolean;
	pushNotice: (level: Notice["level"], text: string) => void;
	dismissNotice: (id: number) => void;
	panelSend: (msg: ClientMessage) => boolean;
	locale: string;
	view: ViewName;
	setView: Dispatch<SetStateAction<ViewName>>;
	/** 工作树浮层开关（入口不再把聊天区换成 `worktrees` 页）。 */
	worktreeOpen: boolean;
	setWorktreeOpen: Dispatch<SetStateAction<boolean>>;
	handleViewChange: (v: ViewName) => void;
	zenMode: boolean;
	toggleZenMode: () => void;
	appDragOver: boolean;
	setAppDragOver: Dispatch<SetStateAction<boolean>>;
	nativeCliViewRef: MutableRefObject<boolean>;
	addNativeCliFiles: (files: File[]) => Promise<void>;
	addImageFiles: (files: File[]) => Promise<void> | void;
	addLocalFiles: (files: File[]) => Promise<void> | void;
	termDrawerOpen: boolean;
	gitDrawerOpen: boolean;
	termCollapsed: boolean;
	setTermCollapsed: Dispatch<SetStateAction<boolean>>;
	enabledPlugins: UiPluginInfo[];
	uiSlots: ReturnType<typeof buildUiSlots>;
	uiPrimary: UiSlotEntry[];
	uiOverflow: UiSlotEntry[];
	uiNoticeActions: UiSlotEntry[];
	uiSidebarLeft: UiSlotEntry[];
	uiSidebarRight: UiSlotEntry[];
	uiLeftSessions: UiSlotEntry[];
	uiLeftProjectsActions: UiSlotEntry[];
	uiLeftProject: UiSlotEntry[];
	uiLeftRunningActions: UiSlotEntry[];
	uiLeftHistoryActions: UiSlotEntry[];
	uiLeftSections: UiSlotEntry[];
	uiLeftRunning: UiSlotEntry[];
	uiLeftHistory: UiSlotEntry[];
	uiChatHeader: UiSlotEntry[];
	uiChatEmpty: UiSlotEntry[];
	uiGoalbarActions: UiSlotEntry[];
	sidebarBarProps: Omit<BarHostProps, "item">;
	onUiAction: PluginBridge["onUiAction"];
	renderLeftPluginSectionBody: PluginBridge["renderLeftPluginSectionBody"];
	onPluginRunningAction: PluginBridge["onPluginRunningAction"];
	openNativeCliCreate: () => void;
	nativeCliCreateCwd: string | null;
	nativeCliCreating: boolean;
	setNativeCliCreateCwd: Dispatch<SetStateAction<string | null>>;
	createNativeCliConversation: ComponentProps<typeof NativeCliCreateModal>["onCreate"];
	drawer: "left" | "right" | null;
	setDrawer: Dispatch<SetStateAction<"left" | "right" | null>>;
	closeDrawer: (which: "terminal" | "git") => void;
	setSettingsInitialSection: Dispatch<SetStateAction<"plugins" | undefined>>;
	setSettingsOpen: (open: boolean) => void;
	setBgTasksOpen: (open: boolean) => void;
	setGlobalSearchOpen: (open: boolean) => void;
	iconEditOpen: boolean;
	setIconEditOpen: (open: boolean) => void;
	setSandboxModalMode: (mode: "create" | "apply" | "promote" | null) => void;
	openSandboxCreateModal: () => void;
	openProjectPicker: () => void;
	projectPickerOpen: boolean;
	setProjectPickerOpen: (open: boolean) => void;
	themes: ComponentProps<typeof TopBar>["themes"];
	theme: ComponentProps<typeof TopBar>["theme"];
	switchTheme: ComponentProps<typeof TopBar>["onThemeChange"];
	reloadThemes: ComponentProps<typeof TopBar>["reloadThemes"];
	setThemeMarketOpen: (open: boolean) => void;
	pluginNotify: PluginBridge["pluginNotify"];
	pluginNotifyRef: PluginBridge["pluginNotifyRef"];
	setPluginNotify: PluginBridge["setPluginNotify"];
	pluginDialog: PluginBridge["pluginDialog"];
	pluginDialogRef: PluginBridge["pluginDialogRef"];
	setPluginDialog: PluginBridge["setPluginDialog"];
	pluginDialogSel: PluginBridge["pluginDialogSel"];
	setPluginDialogSel: PluginBridge["setPluginDialogSel"];
	pluginDialogInput: PluginBridge["pluginDialogInput"];
	setPluginDialogInput: PluginBridge["setPluginDialogInput"];
	model: NonNullable<ChatState["state"]>["model"] | undefined;
	layoutRef: RefObject<HTMLDivElement | null>;
	leftWidth: number;
	rightWidth: number;
	isMobile: boolean;
	leftCollapsed: boolean;
	rightCollapsed: boolean;
	toggleLeft: () => void;
	toggleRight: () => void;
	resizeLeft: (dx: number) => void;
	resizeRight: (dx: number) => void;
	wide: boolean;
	hideModelRow: boolean;
	isMinimalEmpty: boolean;
	unreadConvKeys: ReadonlySet<string>;
	activeGroupId: string | null;
	setActiveGroupId: Dispatch<SetStateAction<string | null>>;
	presetNames: Record<string, string>;
	leftPanelTransition: ComponentProps<typeof LeftPanel>["transition"];
	cachedNativeClis: Record<
		string,
		{ nativeCli: NonNullable<NonNullable<ChatState["state"]>["nativeCli"]>; cwd: string }
	>;
	isNativeCliConversation: boolean;
	chatPaneVisible: boolean;
	sharedReadOnly: boolean;
	activeConvId: string;
	onEditMessage: ComponentProps<typeof MessageList>["onEdit"];
	onRemoveQueued: ComponentProps<typeof MessageList>["onRemoveQueued"];
	onRecallQueued: ComponentProps<typeof MessageList>["onRecallQueued"];
	searchJump: ComponentProps<typeof MessageList>["jumpTarget"];
	setSearchJump: Dispatch<SetStateAction<{ path: string; role: string; timestamp: number } | null>>;
	urlJump: { sessionId: string; messageId: string } | null;
	setUrlJump: Dispatch<SetStateAction<{ sessionId: string; messageId: string } | null>>;
	userPromptNonce: number;
	attachmentProgress: Record<string, { name: string; percent?: number }>;
	handleAbort: () => void;
	modelState: ComponentProps<typeof ChatInput>["modelState"];
	attachments: ComponentProps<typeof ChatInput>["attachments"];
	removeAttachmentCb: ComponentProps<typeof ChatInput>["onRemoveAttachment"];
	annotateImageCb: ComponentProps<typeof ChatInput>["onAnnotateImage"];
	addImageFilesCb: ComponentProps<typeof ChatInput>["onAddImageFiles"];
	addLocalFilesCb: ComponentProps<typeof ChatInput>["onAddLocalFiles"];
	addPathAttachmentCb: ComponentProps<typeof ChatInput>["onAddPathAttachment"];
	searchFilesCb: ComponentProps<typeof ChatInput>["onSearchFiles"];
	openManageModels: ComponentProps<typeof ChatInput>["onManageModels"];
	handleSent: ComponentProps<typeof ChatInput>["onSent"];
	recallDrafts: ComponentProps<typeof ChatInput>["recallDrafts"];
	attach: ComponentProps<typeof RightPanel>["onAttach"];
	openFile: ComponentProps<typeof RightPanel>["onPreview"];
	openInVscodeEditor: (path: string) => void;
	scmTab: ReactNode;
	setRightTab: Dispatch<SetStateAction<string>>;
	refreshWorktrees: () => void;
	pendingWorktreeSwitch: MutableRefObject<{ source: string; target: string } | null>;
	pluginViews: LoadedPluginView[];
	failedPluginViews: string[];
	bottomDockTabs: BottomDockTab[];
	bottomTab: string;
	setBottomTab: (id: string) => void;
	children?: ReactNode;
}

/** 主工作区布局壳：TopBar、通知栏、左右侧栏、主对话/画布/设备/插件视图、底栏与底部停靠区。 */
export function WorkspaceShell({
	chat,
	terminal,
	send,
	pushNotice,
	dismissNotice,
	panelSend,
	locale,
	view,
	setView,
	worktreeOpen,
	setWorktreeOpen,
	handleViewChange,
	zenMode,
	toggleZenMode,
	appDragOver,
	setAppDragOver,
	nativeCliViewRef,
	addNativeCliFiles,
	addImageFiles,
	addLocalFiles,
	termDrawerOpen,
	gitDrawerOpen,
	termCollapsed,
	setTermCollapsed,
	enabledPlugins,
	uiSlots,
	uiPrimary,
	uiOverflow,
	uiNoticeActions,
	uiSidebarLeft,
	uiSidebarRight,
	uiLeftSessions,
	uiLeftProjectsActions,
	uiLeftProject,
	uiLeftRunningActions,
	uiLeftHistoryActions,
	uiLeftSections,
	uiLeftRunning,
	uiLeftHistory,
	uiChatHeader,
	uiChatEmpty,
	uiGoalbarActions,
	sidebarBarProps,
	onUiAction,
	renderLeftPluginSectionBody,
	onPluginRunningAction,
	openNativeCliCreate,
	nativeCliCreateCwd,
	nativeCliCreating,
	setNativeCliCreateCwd,
	createNativeCliConversation,
	drawer,
	setDrawer,
	closeDrawer,
	setSettingsInitialSection,
	setSettingsOpen,
	setBgTasksOpen,
	setGlobalSearchOpen,
	iconEditOpen,
	setIconEditOpen,
	setSandboxModalMode,
	openSandboxCreateModal,
	openProjectPicker,
	projectPickerOpen,
	setProjectPickerOpen,
	themes,
	theme,
	switchTheme,
	reloadThemes,
	setThemeMarketOpen,
	pluginNotify,
	pluginNotifyRef,
	setPluginNotify,
	pluginDialog,
	pluginDialogRef,
	setPluginDialog,
	pluginDialogSel,
	setPluginDialogSel,
	pluginDialogInput,
	setPluginDialogInput,
	model,
	layoutRef,
	leftWidth,
	rightWidth,
	isMobile,
	leftCollapsed,
	rightCollapsed,
	toggleLeft,
	toggleRight,
	resizeLeft,
	resizeRight,
	wide,
	hideModelRow,
	isMinimalEmpty,
	unreadConvKeys,
	activeGroupId,
	setActiveGroupId,
	presetNames,
	leftPanelTransition,
	cachedNativeClis,
	isNativeCliConversation,
	chatPaneVisible,
	sharedReadOnly,
	activeConvId,
	onEditMessage,
	onRemoveQueued,
	onRecallQueued,
	searchJump,
	setSearchJump,
	urlJump,
	setUrlJump,
	userPromptNonce,
	attachmentProgress,
	handleAbort,
	modelState,
	attachments,
	removeAttachmentCb,
	annotateImageCb,
	addImageFilesCb,
	addLocalFilesCb,
	addPathAttachmentCb,
	searchFilesCb,
	openManageModels,
	handleSent,
	recallDrafts,
	attach,
	openFile,
	openInVscodeEditor,
	scmTab,
	setRightTab,
	refreshWorktrees,
	pendingWorktreeSwitch,
	pluginViews,
	failedPluginViews,
	bottomDockTabs,
	bottomTab,
	setBottomTab,
	children,
}: WorkspaceShellProps) {
	const t = useT();
	const terminalDock = useTerminalDock();
	const terminalSide = isMobile ? "bottom" : terminalDock.side;

	// 心跳每 2s 会换新 ChatState 顶层对象；这两个回调若写成内联箭头，
	// 会让 MessageList → Message → 数百个 ToolCallBlock 的 memo 全部失配（issue #1070）。
	const onKillBash = useCallback(() => {
		const conversationId = chat.state?.conversationId;
		if (conversationId && !chat.transition) send({ type: "abort_bash", conversationId });
	}, [chat.state?.conversationId, chat.transition, send]);
	const onRetry = useCallback(() => {
		if (send({ type: "retry_last" })) {
			const m = chat.state?.model;
			if (m) recordModelUsage(`${m.provider}/${m.id}`);
		}
	}, [chat.state?.model, send]);
	const onJumpDone = useCallback(() => setSearchJump(null), [setSearchJump]);
	const onUrlJumpDone = useCallback(() => setUrlJump(null), [setUrlJump]);

	return (
		<div
			className={`app${zenMode ? " zen-mode" : ""}`}
			data-pi-anchor="app"
			onDragOver={(e) => {
				if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
				e.preventDefault();
				setAppDragOver(true);
			}}
			onDragLeave={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget as Node)) setAppDragOver(false);
			}}
			onDrop={(e) => {
				setAppDragOver(false);
				if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
				e.preventDefault();
				const files = Array.from(e.dataTransfer?.files ?? []);
				if (files.length === 0) {
					pushNotice("warning", t("foldersNotSupported"));
					return;
				}
				if (nativeCliViewRef.current) {
					void addNativeCliFiles(files);
					return;
				}
				const images = files.filter((f) => isRasterImage(f.type));
				const others = files.filter((f) => !isRasterImage(f.type));
				if (images.length > 0) void addImageFiles(images);
				if (others.length > 0) void addLocalFiles(others);
			}}
		>
			<RemoteDesktopWindow />
			{zenMode && (
				<button
					type="button"
					className="zen-exit-pill"
					onClick={toggleZenMode}
					title={t("zenModeExitTip")}
					aria-label={t("zenModeExit")}
				>
					<FiFeather />
					<span>{t("zenModeExit")}</span>
				</button>
			)}
			{appDragOver && (
				<div className="app-drop-overlay" aria-hidden>
					<span>📎 {t("dropHereToAttach")}</span>
				</div>
			)}
			<TopBar
				chat={chat}
				terminal={terminal}
				view={view}
				termOpen={termDrawerOpen && !sharedReadOnly}
				gitOpen={gitDrawerOpen}
				worktreesOpen={worktreeOpen}
				plugins={enabledPlugins}
				uiPrimary={uiPrimary}
				uiOverflow={uiOverflow}
				uiContextTopbar={uiSlots["contextmenu.topbar"]}
				onCreateCli={openNativeCliCreate}
				onUiAction={onUiAction}
				zenMode={zenMode}
				onToggleZenMode={toggleZenMode}
				onViewChange={handleViewChange}
				onOpenPanel={setDrawer}
				onOpenSettings={() => {
					setSettingsInitialSection(undefined);
					setSettingsOpen(true);
				}}
				onManagePlugins={() => {
					setSettingsInitialSection("plugins");
					setSettingsOpen(true);
				}}
				onOpenBgTasks={() => setBgTasksOpen(true)}
				onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
				onOpenIconEdit={() => setIconEditOpen(true)}
				onOpenSandboxModal={() => setSandboxModalMode("create")}
				onOpenProjectPicker={openProjectPicker}
				isProjectPickerOpen={projectPickerOpen}
				themes={themes}
				theme={theme}
				onThemeChange={switchTheme}
				reloadThemes={reloadThemes}
				onOpenThemeMarket={() => setThemeMarketOpen(true)}
			/>
			{nativeCliCreateCwd !== null && (
				<NativeCliCreateModal
					cwd={nativeCliCreateCwd}
					disabled={nativeCliCreating}
					onClose={() => {
						if (!nativeCliCreating) setNativeCliCreateCwd(null);
					}}
					onCreate={createNativeCliConversation}
				/>
			)}
			<ProjectPickerHost open={projectPickerOpen} onClose={() => setProjectPickerOpen(false)} />
			{iconEditOpen && (
				<IconEditor
					slots={uiSlots}
					layout={chat.settings?.uiLayout}
					exclude={HIDDEN_FROM_LAYOUT_ITEM_IDS}
					onClose={() => setIconEditOpen(false)}
				/>
			)}
			{chat.protocolMismatch && <div className="protocol-banner">⚠ {t("protocolMismatch")}</div>}
			<div className="notices">
				{chat.notices.map((n) => (
					<NoticeToast key={n.id} notice={n} onDismiss={dismissNotice} />
				))}
				{pluginNotify && (
					<div className="notice notice-info" role="status">
						<span className="notice-text">{pluginNotify.text}</span>
						{pluginNotify.actions.map((a) => (
							<button
								key={a.id}
								type="button"
								className="btn"
								onClick={() => {
									const cur = pluginNotifyRef.current;
									pluginNotifyRef.current = null;
									setPluginNotify(null);
									try {
										cur?.resolve(a.id);
									} catch {}
								}}
							>
								{a.label}
							</button>
						))}
						<button
							type="button"
							className="notice-close"
							title={t("close")}
							onClick={() => {
								const cur = pluginNotifyRef.current;
								pluginNotifyRef.current = null;
								setPluginNotify(null);
								try {
									cur?.resolve(null);
								} catch {}
							}}
						>
							<FiX />
						</button>
					</div>
				)}
				{uiNoticeActions.length > 0 && (
					<div className="notice-actions" role="toolbar">
						{uiNoticeActions.map((entry) =>
							entry.kind === "select" && entry.options?.length ? (
								<select
									key={entry.id}
									className="btn btn-slot notice-select"
									title={entry.hint ?? entry.label}
									aria-label={entry.label}
									value={
										entry.options.some((o) => o.value === entry.value)
											? (entry.value as string)
											: entry.options[0]!.value
									}
									onChange={(e) => onUiAction(entry, e.target.value)}
								>
									{entry.options.map((o) => (
										<option key={o.value} value={o.value}>
											{o.label}
										</option>
									))}
								</select>
							) : (
								<button
									key={entry.id}
									type="button"
									className="btn btn-slot"
									title={entry.hint ?? entry.label}
									onClick={() => onUiAction(entry)}
								>
									{entry.icon ? `${entry.icon} ` : ""}
									{entry.badge ?? entry.label}
								</button>
							),
						)}
					</div>
				)}
			</div>
			<TemplateProvider currentModelId={model ? `${model.provider}/${model.id}` : null}>
				<ContextMenu onAction={(entry, target, value) => onUiAction(entry, value, target)} />
				<div className={`terminal-workspace terminal-workspace-${terminalSide}`}>
					<div
						ref={layoutRef}
						className="layout"
						style={{ "--left-w": `${leftWidth}px`, "--right-w": `${rightWidth}px` } as CSSProperties}
					>
						{isMobile ? (
							<div className={`drawer-backdrop persistent${drawer ? " on" : ""}`} onClick={() => setDrawer(null)} />
						) : (
							drawer && <div className="drawer-backdrop" onClick={() => setDrawer(null)} />
						)}
						<SideDock side="left" items={uiSidebarLeft} barProps={sidebarBarProps} />
						<div className={`view-pane ${view === "chat" || view === "terminal" || view === "git" ? "" : "hidden"}`}>
							{!isMobile && leftCollapsed && <PanelRail side="left" onClick={toggleLeft} />}
							<div
								className={`panel-drawer drawer-left ${drawer === "left" ? "open" : ""}${
									isMobile ? "" : leftCollapsed ? " hidden" : ""
								}`}
							>
								<LeftPanel
									quickAskReferenceMenus={chat.settings?.quickAskReferenceMenus !== false}
									botDraftPrompt={chat.settings?.botDraftPrompt}
									botDraftDefaultPrompt={chat.settings?.botDraftDefaultPrompt}
									collapsible={!isMobile}
									onToggleCollapse={toggleLeft}
									panelSend={panelSend}
									onCreateCli={openNativeCliCreate}
									active={!isMobile || drawer === "left"}
									unreadConvKeys={unreadConvKeys}
									sessionFile={
										activeGroupId ||
										(chat.activeConversationId && chat.state?.conversationId !== chat.activeConversationId)
											? null
											: (chat.state?.sessionFile ?? null)
									}
									conversations={chat.conversations}
									elsewhere={chat.elsewhere}
									sessions={chat.sessions}
									projects={chat.projects}
									projectSessions={chat.projectSessions}
									projectSessionsHasMore={chat.projectSessionsHasMore}
									engine={chat.engine}
									connectionEpoch={chat.connectionEpoch}
									pathCompletions={chat.pathCompletions}
									activeConversationId={activeGroupId ? "" : chat.activeConversationId}
									sharedConversationOwner={chat.state?.sharedConversation?.owner}
									activeGroupId={activeGroupId}
									activeBotId={activeGroupId ? null : (chat.state?.bot?.id ?? null)}
									uiContextSession={uiSlots["contextmenu.session"]}
									uiLeftSessions={uiLeftSessions}
									uiContextProject={uiSlots["contextmenu.project"]}
									uiProjectsActions={uiLeftProjectsActions}
									uiLeftProject={uiLeftProject}
									uiRunningActions={uiLeftRunningActions}
									uiHistoryActions={uiLeftHistoryActions}
									uiSections={uiLeftSections}
									renderPluginSectionBody={renderLeftPluginSectionBody}
									uiLeftRunning={uiLeftRunning}
									uiLeftHistory={uiLeftHistory}
									uiPluginRunning={chat.pluginPanelGroups}
									onPluginRunningAction={onPluginRunningAction}
									onUiAction={onUiAction}
									presetNames={presetNames}
									transition={leftPanelTransition}
									onOpenSandboxModal={openSandboxCreateModal}
								/>
							</div>
							{!isMobile && !leftCollapsed && <ResizeHandle side="left" width={leftWidth} onResize={resizeLeft} />}
							<main
								className={`${wide ? "main wide-chat" : "main"}${hideModelRow ? " hide-model-row" : ""}${
									chat.transition && !chat.transition.previewMessages?.length ? " main-transitioning" : ""
								}${isMinimalEmpty ? " main-minimal-empty" : ""}`}
							>
								{Object.entries(cachedNativeClis).map(([id, info]) => {
									const isCurrent = isNativeCliConversation && chat.state?.conversationId === id;
									const active = isCurrent && chatPaneVisible && !chat.transition;
									return (
										<Suspense key={id} fallback={null}>
											<div className={`native-cli-main ${isCurrent ? "" : "hidden"}`}>
												<NativeCliPanel
													chat={chat}
													terminal={terminal}
													send={send}
													conversationId={id}
													nativeCli={isCurrent && chat.state?.nativeCli ? chat.state.nativeCli : info.nativeCli}
													active={active}
													cwd={info.cwd}
													onAddFiles={addNativeCliFiles}
													pushNotice={pushNotice}
												/>
											</div>
										</Suspense>
									);
								})}
								{isNativeCliConversation && chat.state?.nativeCli && !cachedNativeClis[chat.state.conversationId] && (
									<Suspense fallback={null}>
										<div className="native-cli-main">
											<NativeCliPanel
												chat={chat}
												terminal={terminal}
												send={send}
												conversationId={chat.state.conversationId}
												nativeCli={chat.state.nativeCli}
												active={chatPaneVisible && !chat.transition}
												cwd={chat.state.cwd}
												onAddFiles={addNativeCliFiles}
												pushNotice={pushNotice}
											/>
										</div>
									</Suspense>
								)}
								{!isNativeCliConversation && (
									<div className="native-cli-chat-content">
										{activeGroupId ? (
											<Suspense fallback={null}>
												<GroupConversation
													key={activeGroupId}
													roomId={activeGroupId}
													active={chatPaneVisible}
													onBack={() => setActiveGroupId(null)}
												/>
											</Suspense>
										) : (
											<>
												{chat.transition && (
													<div
														className={`workspace-transition-bar phase-${chat.transition.phase}`}
														role="status"
														aria-live="polite"
													>
														<div className="workspace-transition-track">
															<div
																className="workspace-transition-fill"
																style={{ width: `${Math.min(100, Math.max(8, chat.transition.progress))}%` }}
															/>
														</div>
														<div className="workspace-transition-pill">
															<span className="workspace-transition-spinner" aria-hidden="true" />
															<span className="workspace-transition-text">
																{transitionLabel(chat.transition, locale, t)}
															</span>
															<span className="workspace-transition-pct">{chat.transition.progress}%</span>
														</div>
													</div>
												)}
												{uiChatHeader.length > 0 && (
													<div className="chat-header" role="toolbar">
														{renderSlotToolbar(uiChatHeader, onUiAction)}
													</div>
												)}
												{chat.state ? (
													<>
														{!sharedReadOnly && chat.state.bot && (
															<div className="bot-chat-bar" role="status">
																<FiCpu aria-hidden />
																<span>{t("botChatWith", { name: chat.state.bot.name })}</span>
															</div>
														)}
														{!sharedReadOnly && chat.state.sandbox && (
															<div className="sandbox-banner" role="region" aria-label={chat.state.sandbox.name}>
																<div className="sandbox-banner-info">
																	<span className="sandbox-banner-title">
																		<LuFlaskConical className="sandbox-banner-icon" aria-hidden />
																		{t("sandboxBannerTitle", { name: chat.state.sandbox.name })}
																		<span
																			className={`lp-sandbox-badge ${chat.state.sandbox.ephemeral ? "ephemeral" : "permanent"}`}
																		>
																			{chat.state.sandbox.ephemeral
																				? t("sandboxBadgeEphemeral")
																				: t("sandboxBadgePermanent")}
																		</span>
																	</span>
																	<span className="sandbox-banner-desc">
																		{chat.state.sandbox.sourcePath
																			? t("sandboxBannerSourceDesc", { source: chat.state.sandbox.sourcePath })
																			: t("sandboxBannerBlankDesc")}
																	</span>
																</div>
																<div className="sandbox-banner-actions">
																	{chat.state.sandbox.ephemeral && (
																		<button
																			type="button"
																			className="sandbox-banner-btn"
																			title={t("sandboxActionPersistTip")}
																			onClick={() => send({ type: "persist_sandbox", path: chat.state?.sandbox?.path })}
																		>
																			<FiBookmark aria-hidden /> {t("sandboxActionPersist")}
																		</button>
																	)}
																	{chat.state.sandbox.sourcePath && (
																		<button
																			type="button"
																			className="sandbox-banner-btn primary"
																			title={t("sandboxActionApplySourceTip")}
																			onClick={() => setSandboxModalMode("apply")}
																		>
																			<FiCheck aria-hidden /> {t("sandboxActionApplySource")}
																		</button>
																	)}
																	<button
																		type="button"
																		className="sandbox-banner-btn"
																		title={t("sandboxActionPromoteTip")}
																		onClick={() => setSandboxModalMode("promote")}
																	>
																		<FiUpload aria-hidden /> {t("sandboxActionPromote")}
																	</button>
																	<button
																		type="button"
																		className="sandbox-banner-btn"
																		title={t("sandboxActionResetTip")}
																		onClick={() => {
																			const sbx = chat.state?.sandbox;
																			if (!sbx) return;
																			if (window.confirm(t("sandboxActionResetConfirm", { name: sbx.name }))) {
																				send({ type: "reset_sandbox", path: sbx.path });
																			}
																		}}
																	>
																		<FiRefreshCw aria-hidden /> {t("sandboxActionReset")}
																	</button>
																	<button
																		type="button"
																		className="sandbox-banner-btn danger"
																		title={t("sandboxActionDestroyTip")}
																		onClick={() => {
																			const sbx = chat.state?.sandbox;
																			if (!sbx) return;
																			if (window.confirm(t("sandboxActionDestroyConfirm", { name: sbx.name }))) {
																				send({ type: "destroy_sandbox", path: sbx.path });
																			}
																		}}
																	>
																		<FiTrash2 aria-hidden /> {t("sandboxActionDestroy")}
																	</button>
																</div>
															</div>
														)}

														{chat.state.isEphemeral && (
															<div className="ephemeral-banner">
																<span>🎭 {t("ephemeralBannerText")}</span>
																<button
																	type="button"
																	className="ephemeral-save"
																	onClick={() => send({ type: "persist_conversation", id: activeConvId })}
																>
																	💾 {t("saveEphemeral")}
																</button>
															</div>
														)}
														<MessageList
															quickAskTranslateEnabled={chat.settings?.quickAskTranslateEnabled !== false}
															uiMessageActions={uiSlots["message.actions"]}
															uiContextMessage={uiSlots["contextmenu.message"]}
															uiContextToolCall={uiSlots["contextmenu.toolcall"]}
															uiToolCardFooter={uiSlots["tool.card.footer"]}
															uiChatEmpty={uiChatEmpty}
															onUiAction={onUiAction}
															key={
																chat.transition?.previewMessages?.length
																	? (chat.transition.previewConversationId ?? chat.transition.target)
																	: (chat.state.conversationId ?? "boot")
															}
															preview={Boolean(chat.transition?.previewMessages?.length)}
															state={
																chat.transition?.previewMessages?.length
																	? {
																			...chat.state,
																			conversationId: chat.transition.previewConversationId ?? chat.transition.target,
																			sessionFile: chat.transition.previewSessionFile,
																			historyStart: 0,
																			historyTotal: chat.transition.previewMessages.length,
																			messages: chat.transition.previewMessages,
																			streamingMessage: null,
																			isStreaming: false,
																			pendingQuestion: null,
																			pendingApproval: null,
																		}
																	: chat.state
															}
															liveOutputs={chat.liveOutputs}
															toolStatuses={chat.toolStatuses}
															onEdit={onEditMessage}
															onKillBash={onKillBash}
															onRetry={onRetry}
															onRemoveQueued={onRemoveQueued}
															onRecallQueued={onRecallQueued}
															thinkingWrap={chat.settings?.thinkingWrap ?? true}
															toolsWrap={chat.settings?.toolsWrap ?? true}
															toolImages={chat.settings?.toolImagesEnabled ?? true}
															keepRecent={chat.settings?.keepRecentMessages}
															reversePagination={chat.settings?.reversePagination ?? false}
															minimalNewChat={chat.settings?.minimalNewChat ?? false}
															reasking={
																!!chat.reaskConversationId && chat.reaskConversationId === chat.state?.conversationId
															}
															jumpTarget={searchJump}
															onJumpDone={onJumpDone}
															urlJumpMessageId={
																urlJump && urlJump.sessionId === chat.state.sessionId ? urlJump.messageId : null
															}
															onUrlJumpDone={onUrlJumpDone}
															userPromptNonce={userPromptNonce}
														/>
													</>
												) : (
													<div className="boot-wait">{chat.ready ? t("loadingSession") : t("connectingServer")}</div>
												)}

												{chat.settings?.goalModeEnabled !== false && (
													<div className="goalbar-slot">
														<GoalBar
															goal={chat.goal}
															models={chat.models}
															modelsLoading={chat.modelsLoading}
															activeConversationId={chat.activeConversationId}
															uiGoalbarActions={uiGoalbarActions}
															onUiAction={onUiAction}
														/>
													</div>
												)}
												{chat.dialog && <Dialog dialog={chat.dialog} />}
												{pluginDialog && (
													<div className="dialog-inline" data-dialog-kind={pluginDialog.kind}>
														<div className="dialog-head">
															<span className="dialog-badge">{t("pluginRequest")}</span>
															{pluginDialog.title && <span className="dialog-title">{pluginDialog.title}</span>}
															<button
																type="button"
																className="dialog-dismiss"
																title={t("cancel")}
																onClick={() => {
																	const cur = pluginDialogRef.current;
																	pluginDialogRef.current = null;
																	setPluginDialog(null);
																	try {
																		if (cur?.kind === "confirm") cur.resolve(false);
																		else cur?.resolve({ ok: false });
																	} catch {}
																}}
															>
																✕
															</button>
														</div>
														{pluginDialog.kind === "select" && (
															<div className="dialog-options">
																{(pluginDialog.options ?? []).map((opt, i) => {
																	const sel = pluginDialog.multi ? pluginDialogSel.includes(i) : false;
																	return (
																		<button
																			type="button"
																			key={i}
																			className={`dialog-option ${sel ? "sel" : ""}`}
																			title={opt.description}
																			onClick={() => {
																				if (pluginDialog.multi) {
																					setPluginDialogSel((prev) =>
																						prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i],
																					);
																					return;
																				}
																				const cur = pluginDialogRef.current;
																				pluginDialogRef.current = null;
																				setPluginDialog(null);
																				try {
																					cur?.resolve({ ok: true, selected: [opt.label] });
																				} catch {}
																			}}
																		>
																			{opt.label}
																			{opt.description && <span className="dialog-hint">{opt.description}</span>}
																		</button>
																	);
																})}
																{(pluginDialog.options ?? []).length === 0 && (
																	<div className="dialog-hint">{t("noOptions")}</div>
																)}
																{pluginDialog.multi && (
																	<div className="dialog-actions">
																		<button
																			type="button"
																			className="btn primary"
																			onClick={() => {
																				const cur = pluginDialogRef.current;
																				const labels = (cur?.options ?? [])
																					.filter((_, idx) => pluginDialogSel.includes(idx))
																					.map((o) => o.label);
																				pluginDialogRef.current = null;
																				setPluginDialog(null);
																				try {
																					cur?.resolve({ ok: true, selected: labels });
																				} catch {}
																			}}
																		>
																			{t("ok")}
																		</button>
																	</div>
																)}
															</div>
														)}
														{pluginDialog.kind === "confirm" && (
															<div className="dialog-body">
																<div className="dialog-actions">
																	<button
																		type="button"
																		className="btn"
																		onClick={() => {
																			const cur = pluginDialogRef.current;
																			pluginDialogRef.current = null;
																			setPluginDialog(null);
																			try {
																				cur?.resolve(false);
																			} catch {}
																		}}
																	>
																		{t("cancel")}
																	</button>
																	<button
																		type="button"
																		className="btn primary"
																		onClick={() => {
																			const cur = pluginDialogRef.current;
																			pluginDialogRef.current = null;
																			setPluginDialog(null);
																			try {
																				cur?.resolve(true);
																			} catch {}
																		}}
																	>
																		{t("ok")}
																	</button>
																</div>
															</div>
														)}
														{pluginDialog.kind === "input" && (
															<div className="dialog-body">
																<input
																	className="dialog-input"
																	value={pluginDialogInput}
																	placeholder={pluginDialog.placeholder || t("inputPlaceholder")}
																	autoFocus
																	onChange={(e) => setPluginDialogInput(e.target.value)}
																	onKeyDown={(e) => {
																		if (e.key === "Enter" && !e.nativeEvent.isComposing) {
																			const cur = pluginDialogRef.current;
																			pluginDialogRef.current = null;
																			setPluginDialog(null);
																			try {
																				cur?.resolve({ ok: true, value: pluginDialogInput });
																			} catch {}
																		}
																	}}
																/>
																<div className="dialog-actions">
																	<button
																		type="button"
																		className="btn"
																		onClick={() => {
																			const cur = pluginDialogRef.current;
																			pluginDialogRef.current = null;
																			setPluginDialog(null);
																			try {
																				cur?.resolve({ ok: false });
																			} catch {}
																		}}
																	>
																		{t("cancel")}
																	</button>
																	<button
																		type="button"
																		className="btn primary"
																		onClick={() => {
																			const cur = pluginDialogRef.current;
																			pluginDialogRef.current = null;
																			setPluginDialog(null);
																			try {
																				cur?.resolve({ ok: true, value: pluginDialogInput });
																			} catch {}
																		}}
																	>
																		{t("ok")}
																	</button>
																</div>
															</div>
														)}
													</div>
												)}
												<QuestionQueue
													questions={resolveQuestionQueue(
														chat.questionQueue,
														chat.question,
														chat.remoteQuestion,
														chat.globalQuestions,
														chat.state?.sharedConversation?.owner,
													)}
													activeConversationId={activeConvId}
													currentCwd={chat.state?.cwd}
													mode={chat.settings?.questionPresentation ?? "queue"}
												/>
												<ToolApprovalDialog
													approvals={mergeOwnedPending(
														chat.approvals,
														chat.globalApprovals,
														chat.state?.sharedConversation?.owner,
													)}
													activeConversationId={activeConvId}
													mode={chat.settings?.toolApprovalPresentation ?? "all"}
												/>
												<PlanBoard
													plan={
														chat.activeConversationId && chat.state?.conversationId !== chat.activeConversationId
															? null
															: chat.state?.plan
													}
												/>
												{Object.entries(attachmentProgress).map(([id, item]) => (
													<div key={id} role="status">
														{item.percent === undefined
															? t("uploadPreparing", { name: item.name })
															: t("uploadReading", { name: item.name, percent: item.percent })}
														<progress max={100} value={item.percent} aria-label={item.name} />
													</div>
												))}
												{sharedReadOnly ? (
													<div className="sound-hint" role="status">
														Read-only conversation. Questions and approvals remain available above.
													</div>
												) : chat.state && !chat.state.cwd ? (
													<div className="inputbar" style={{ flexShrink: 0 }} role="status">
														<div
															style={{
																display: "flex",
																alignItems: "center",
																justifyContent: "space-between",
																gap: "12px",
																padding: "12px 16px",
																borderRadius: "16px",
																border: "1px solid var(--border)",
																background: "var(--bg-elev2)",
																color: "var(--text-muted)",
																fontSize: "13px",
															}}
														>
															<span>请先打开一个项目再开始对话</span>
															<button
																type="button"
																className="btn primary"
																style={{ whiteSpace: "nowrap", flexShrink: 0 }}
																onClick={openProjectPicker}
															>
																{t("openProject")}
															</button>
														</div>
													</div>
												) : (
													<ChatInput
														composerLeading={uiSlots["composer.leading"]}
														composerActions={uiSlots["composer.actions"]}
														onUiAction={onUiAction}
														streaming={chat.state?.isStreaming ?? false}
														onAbort={handleAbort}
														planMode={chat.state?.planMode ?? false}
														messages={chat.state?.messages ?? EMPTY_MESSAGES}
														slashCommands={chat.slashCommands}
														modelState={modelState}
														models={chat.models}
														modelsLoading={chat.modelsLoading}
														providerKeys={chat.providerKeys}
														providers={chat.providers}
														defaultModel={chat.defaultModel}
														attachments={attachments}
														onRemoveAttachment={removeAttachmentCb}
														onAnnotateImage={annotateImageCb}
														onAddImageFiles={addImageFilesCb}
														onAddLocalFiles={addLocalFilesCb}
														onAddPathAttachment={addPathAttachmentCb}
														fileSearch={chat.fileSearch}
														onSearchFiles={searchFilesCb}
														onNotice={pushNotice}
														onManageModels={openManageModels}
														onSent={handleSent}
														quickPhrases={chat.settings?.quickPhrases ?? []}
														quickPhrasesEnabled={
															zenMode
																? false
																: (chat.settings?.quickPhrasesEnabled ?? true) &&
																	(!chat.settings?.minimalNewChat ||
																		(chat.state?.messages?.length ?? 0) > 0 ||
																		!!chat.state?.streamingMessage ||
																		!!chat.state?.isStreaming ||
																		(!!chat.reaskConversationId &&
																			chat.reaskConversationId === chat.state?.conversationId))
														}
														recallDrafts={recallDrafts}
														dshPermCurrent={chat.state?.permission ?? null}
														claudePermCurrent={chat.claudePermission?.current ?? null}
														claudePermModes={chat.claudePermission?.modes}
														dshPermOptions={chat.dshPermission?.options ?? undefined}
														dshPermDefault={chat.dshPermission?.defaultPreset}
														dshPreset={chat.state?.agentPreset ?? null}
														dshPresets={chat.dshPresets?.presets ?? undefined}
														dshPresetDefault={chat.dshPresets?.defaultPreset}
														dshBlank={(chat.state?.messages?.length ?? 0) === 0}
														conversationId={chat.activeConversationId || chat.state?.conversationId || ""}
														sessionDraft={chat.state?.draft ?? null}
														sessionId={chat.state?.sessionId ?? ""}
														preserveDraftAcrossConversations={chat.settings?.preserveDraftAcrossConversations ?? false}
														botDraftPrompt={chat.settings?.botDraftPrompt}
														botDraftDefaultPrompt={chat.settings?.botDraftDefaultPrompt}
														activeBotId={chat.state?.bot?.id ?? null}
														goal={chat.goal}
														goalModeEnabled={chat.settings?.goalModeEnabled !== false}
													/>
												)}
											</>
										)}
									</div>
								)}
							</main>
							{!isMobile && !rightCollapsed && <ResizeHandle side="right" width={rightWidth} onResize={resizeRight} />}
							<div
								className={`panel-drawer drawer-right ${drawer === "right" ? "open" : ""}${
									isMobile ? "" : rightCollapsed ? " hidden" : ""
								}`}
							>
								<RightPanel
									desktopVisible={chatPaneVisible && (isMobile ? drawer === "right" : !rightCollapsed)}
									quickAskReferenceMenus={chat.settings?.quickAskReferenceMenus !== false}
									collapsible={!isMobile}
									onToggleCollapse={toggleRight}
									panelSend={panelSend}
									files={chat.files}
									fileSearch={chat.fileSearch}
									fileChanged={chat.fileChanged}
									widgets={chat.widgets}
									onAttach={(path, name, mode, isDir) => {
										setDrawer(null);
										attach(path, name, mode, isDir);
									}}
									onPreview={(path, name) => {
										setDrawer(null);
										openFile(path, name);
									}}
									onOpenInEditor={
										enabledPlugins.some((p) => p.id === "vscode-editor")
											? (path) => {
													setDrawer(null);
													openInVscodeEditor(path);
												}
											: undefined
									}
									onNotice={(level, text) => pushNotice(level, text)}
									uiRightPanelTabs={uiSlots["rightpanel.tabs"]}
									uiContextFile={uiSlots["contextmenu.file"]}
									plugins={enabledPlugins}
									pluginsEpoch={chat.pluginsEpoch}
									send={send}
									scmTab={scmTab}
									onActiveTabChange={(id) => {
										setRightTab(id);
										if (rightCollapsed) return;
										setView((prev) => {
											if (id === RIGHT_TAB_SCM) return prev === "terminal" ? prev : "git";
											return prev === "git" ? (termDrawerOpen ? "terminal" : "chat") : prev;
										});
									}}
								/>
							</div>
							{!isMobile && rightCollapsed && <PanelRail side="right" onClick={toggleRight} />}
						</div>
						<div className={`view-pane ${view === "canvas" ? "" : "hidden"}`}>
							<DeferredMount active={view === "canvas"}>
								<CanvasStudio
									send={send}
									active={view === "canvas"}
									models={chat.models}
									defaultModel={chat.defaultModel}
									installedSkills={chat.settings?.skills}
									projects={chat.projects}
									workspaceRoots={chat.state?.workspaceRoots ?? []}
									pathCompletions={chat.pathCompletions}
									currentCwd={chat.state?.cwd || "."}
								/>
							</DeferredMount>
						</div>
						<WorktreeModal
							open={worktreeOpen}
							worktree={chat.state?.worktree}
							onRefresh={refreshWorktrees}
							onSwitch={(path) => {
								pendingWorktreeSwitch.current = { source: chat.state?.cwd ?? "", target: path };
								send({ type: "switch_worktree", path });
							}}
							onRemove={(path) => send({ type: "remove_worktree", path })}
							onClose={() => setWorktreeOpen(false)}
						/>
						<div className={`view-pane ${view === "devices" ? "" : "hidden"}`}>
							<DeferredMount active={view === "devices"}>
								<DeviceCenter
									pathCompletions={chat.pathCompletions}
									plugins={chat.plugins}
									pluginsEpoch={chat.pluginsEpoch}
								/>
							</DeferredMount>
						</div>
						{pluginViews.map((entry) => {
							const name = `plugin:${entry.info.id}` as ViewName;
							return (
								<div key={entry.info.id} className={`view-pane ${view === name ? "" : "hidden"}`}>
									<PluginView entry={entry} />
								</div>
							);
						})}
						{view.startsWith("plugin:") && !pluginViews.some((v) => `plugin:${v.info.id}` === view) && (
							<PluginViewFallback
								pluginId={view.slice("plugin:".length)}
								info={chat.plugins.find((p) => `plugin:${p.id}` === view)}
								epoch={chat.pluginsEpoch}
								failed={failedPluginViews.includes(view.slice("plugin:".length))}
							/>
						)}
						<SideDock side="right" items={uiSidebarRight} barProps={sidebarBarProps} />
					</div>
					<Suspense fallback={null}>
						<BottomDock
							open={termDrawerOpen && !sharedReadOnly}
							collapsed={termCollapsed}
							onToggleCollapse={() => setTermCollapsed((v) => !v)}
							onHide={() => closeDrawer("terminal")}
							tabs={sharedReadOnly ? [] : bottomDockTabs}
							activeId={bottomTab}
							onSelectTab={setBottomTab}
							side={terminalSide}
							onSideChange={(side) => saveTerminalDockPrefs({ side })}
						/>
					</Suspense>
				</div>
			</TemplateProvider>
			<FooterBar
				onCreateCli={openNativeCliCreate}
				chat={chat}
				bottombarItems={uiSlots["bottombar"]}
				onUiAction={onUiAction}
				onOpenSettings={() => {
					setSettingsInitialSection(undefined);
					setSettingsOpen(true);
				}}
				onViewChange={handleViewChange}
				worktreesOpen={worktreeOpen}
				onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
				onOpenBgTasks={() => setBgTasksOpen(true)}
			/>
			{children}
		</div>
	);
}
