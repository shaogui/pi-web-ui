import { lazy, Suspense, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import { FiRefreshCw } from "react-icons/fi";
import type { AppSendContext } from "../app-globals";
import { useBgTasks } from "../bg-task-state";
import { BannerContainer } from "../components/BannerContainer";
import { DeferredMount } from "../components/DeferredMount";
import { DesktopSplitResizer } from "../components/DesktopSplitResizer";
import { DirectoryBrowser } from "../components/DirectoryBrowser";
import type { PreviewFile } from "../components/FilePreview";
import { ImageLightbox } from "../components/ImageLightbox";
import { ModelPickerModal } from "../components/ModelPickerModal";
import { PluginFilePreview } from "../components/PluginFilePreview";
import { PluginModal } from "../components/PluginModal";
import { QuickAskPopover } from "../components/QuickAskPopover";
import { RollbackDialog } from "../components/RollbackDialog";
import { SandboxModal } from "../components/SandboxModal";
import { ToolInfoDialog } from "../components/ToolInfoDialog";
import { ToolInspectorModal } from "../components/ToolInspectorModal";
import { isDesktopShell } from "../desktop";
import { useT } from "../i18n";
import type { ImageLightboxTarget } from "../image-lightbox-bridge";
import type { LoadedPluginView } from "../plugin-loader";
import type { SoundSettings } from "../sounds";
import type { TerminalOwnerKind, TerminalWriter } from "../terminal-bridge";
import type { ThemeInfo } from "../theme";
import type { TtsSettings } from "../tts";
import type { ClientMessage } from "../types";
import type { buildUiSlots, UiSlotEntry } from "../ui-slots";
import { getClientId, type ChatState, type TerminalMeta } from "../use-chat";
import { panelCollapsedKey } from "./panel-utils";
import type { PluginPreviewFile } from "./use-preview-open-state";

const FilePreview = lazy(() => import("../components/FilePreview").then((m) => ({ default: m.FilePreview })));
const PiSetupModal = lazy(() => import("../components/PiSetupModal").then((m) => ({ default: m.PiSetupModal })));
const ModelConfigModal = lazy(() =>
	import("../components/ModelConfigModal").then((m) => ({ default: m.ModelConfigModal })),
);
const SettingsModal = lazy(() => import("../components/SettingsModal").then((m) => ({ default: m.SettingsModal })));
const ThemeMarketModal = lazy(() =>
	import("../components/ThemeMarketModal").then((m) => ({ default: m.ThemeMarketModal })),
);
const BgTasksModal = lazy(() => import("../components/BgTasksModal").then((m) => ({ default: m.BgTasksModal })));
const TuiOverlayModal = lazy(() =>
	import("../components/TuiOverlayModal").then((m) => ({ default: m.TuiOverlayModal })),
);
const GlobalSearchModal = lazy(() =>
	import("../components/GlobalSearchModal").then((m) => ({ default: m.GlobalSearchModal })),
);
const DeviceGroupCreateDialog = lazy(() =>
	import("../components/DeviceGroups").then((m) => ({ default: m.DeviceGroupCreateDialog })),
);

export interface AppModalsProps {
	chat: ChatState;
	send: (msg: ClientMessage, context?: AppSendContext) => boolean;
	terminal: {
		create: (meta: TerminalMeta) => void;
		close: (id: string, ownerKind?: TerminalOwnerKind, conversationId?: string) => void;
		register: (conversationId: string, id: string, writer: TerminalWriter, ownerKind?: TerminalOwnerKind) => () => void;
		restart: (id: string, ownerKind?: TerminalOwnerKind, conversationId?: string) => void;
		select: (id: string) => void;
	};
	sharedReadOnly: boolean;
	isNativeCliConversation: boolean;
	setupDismissed: boolean;
	dismissSetup: () => void;
	manageModelsOpen: boolean;
	setManageModelsOpen: (open: boolean) => void;
	settingsOpen: boolean;
	setSettingsOpen: (open: boolean) => void;
	settingsInitialSection?: "plugins";
	setSettingsInitialSection: (section: "plugins" | undefined) => void;
	onOpenIconEdit: () => void;
	onOpenManageModels: () => void;
	openTerminalDrawer: () => void;
	themeMarketOpen: boolean;
	setThemeMarketOpen: (open: boolean) => void;
	bgTasksOpen: boolean;
	setBgTasksOpen: (open: boolean) => void;
	globalSearchOpen: boolean;
	setGlobalSearchOpen: (open: boolean) => void;
	setSearchJump: (jump: { path: string; role: string; timestamp: number } | null) => void;
	deviceGroupCreateOpen: boolean;
	setDeviceGroupCreateOpen: (open: boolean) => void;
	sandboxModalMode: "create" | "promote" | "apply" | null;
	setSandboxModalMode: (mode: "create" | "promote" | "apply" | null) => void;
	previewFile: PreviewFile | null;
	previewFiles: PreviewFile[] | null;
	previewIndex: number;
	setPreviewIndex: (idx: number) => void;
	setPreviewFiles: (files: PreviewFile[] | null) => void;
	pluginFile: PluginPreviewFile | null;
	setPluginFile: (file: PluginPreviewFile | null) => void;
	lightboxImage: ImageLightboxTarget | null;
	setLightboxImage: (target: ImageLightboxTarget | null) => void;
	openFile: (path: string, name: string) => void;
	attach: (
		path: string,
		name: string,
		mode: "canvas" | "inline" | "lines" | "page" | "reference",
		isDir?: boolean,
		lines?: { start: number; end: number },
		silent?: boolean,
	) => void;
	uiSlots: ReturnType<typeof buildUiSlots>;
	uiFilePreviewToolbar: UiSlotEntry[];
	onUiAction: (item: UiSlotEntry, value?: string, target?: { id: string; kind?: string; label?: string }) => void;
	openModalEntry?: UiSlotEntry;
	openModalPluginId: string;
	pluginViews: LoadedPluginView[];
	setOpenModalId: (id: string | null) => void;
	pluginDirPicker: {
		initialPath?: string;
		resolve: (res: { ok: boolean; path?: string; canceled?: boolean }) => void;
	} | null;
	setPluginDirPicker: (
		v: {
			initialPath?: string;
			resolve: (res: { ok: boolean; path?: string; canceled?: boolean }) => void;
		} | null,
	) => void;
	pluginModelPicker: {
		currentModelId?: string | null;
		resolve: (res: { ok: boolean; modelId?: string; name?: string; provider?: string; canceled?: boolean }) => void;
	} | null;
	setPluginModelPicker: (
		v: {
			currentModelId?: string | null;
			resolve: (res: { ok: boolean; modelId?: string; name?: string; provider?: string; canceled?: boolean }) => void;
		} | null,
	) => void;
	pendingPermRequest: ChatState["permRequests"][number] | null;
	answerPermRequest: (id: string, ok: boolean, remember?: boolean) => void;
	pendingPathRequest: ChatState["pathRequests"][number] | null;
	answerPathRequest: (id: string, ok: boolean) => void;
	pluginPathConfirm: { path: string; resolve: (ok: boolean) => void } | null;
	pluginPathConfirmRef: MutableRefObject<{ path: string; resolve: (ok: boolean) => void } | null>;
	setPluginPathConfirm: (v: { path: string; resolve: (ok: boolean) => void } | null) => void;
	permOverlayZIndex: number;
	setRightCollapsed: Dispatch<SetStateAction<boolean>>;
	setDrawer: (d: "left" | "right" | null) => void;
	sound: SoundSettings;
	setSound: (s: SoundSettings) => void;
	tts: TtsSettings;
	setTts: (s: TtsSettings) => void;
	themes: ThemeInfo[];
	theme: string | null;
	switchTheme: (id: string | null) => void;
	reloadThemes: () => void;
}

/** 集中承载 App 级懒加载弹窗、预览层、权限授权门禁与全局浮层。 */
export function AppModals({
	chat,
	send,
	terminal,
	sharedReadOnly,
	isNativeCliConversation,
	setupDismissed,
	dismissSetup,
	manageModelsOpen,
	setManageModelsOpen,
	settingsOpen,
	setSettingsOpen,
	settingsInitialSection,
	setSettingsInitialSection,
	onOpenIconEdit,
	onOpenManageModels,
	openTerminalDrawer,
	themeMarketOpen,
	setThemeMarketOpen,
	bgTasksOpen,
	setBgTasksOpen,
	globalSearchOpen,
	setGlobalSearchOpen,
	setSearchJump,
	deviceGroupCreateOpen,
	setDeviceGroupCreateOpen,
	sandboxModalMode,
	setSandboxModalMode,
	previewFile,
	previewFiles,
	previewIndex,
	setPreviewIndex,
	setPreviewFiles,
	pluginFile,
	setPluginFile,
	lightboxImage,
	setLightboxImage,
	openFile,
	attach,
	uiSlots,
	uiFilePreviewToolbar,
	onUiAction,
	openModalEntry,
	openModalPluginId,
	pluginViews,
	setOpenModalId,
	pluginDirPicker,
	setPluginDirPicker,
	pluginModelPicker,
	setPluginModelPicker,
	pendingPermRequest,
	answerPermRequest,
	pendingPathRequest,
	answerPathRequest,
	pluginPathConfirm,
	pluginPathConfirmRef,
	setPluginPathConfirm,
	permOverlayZIndex,
	setRightCollapsed,
	setDrawer,
	sound,
	setSound,
	tts,
	setTts,
	themes,
	theme,
	switchTheme,
	reloadThemes,
}: AppModalsProps) {
	const t = useT();
	// 对话内后台任务（`pi-background-tasks`）：从转录派生，清除状态是本机展示偏好。
	const bgTasks = useBgTasks(chat.state?.messages, chat.state?.conversationId);

	return (
		<>
			{previewFile && previewFiles && (
				<Suspense fallback={null}>
					<FilePreview
						file={previewFile}
						files={previewFiles}
						activeIndex={previewIndex}
						onSelectFile={setPreviewIndex}
						composerSessionId={chat.state?.sessionId}
						content={chat.fileContent}
						onAddLines={(path, name, start, end) => attach(path, name, "lines", false, { start, end })}
						onAttach={(path, name, mode) => attach(path, name, mode)}
						onClose={() => setPreviewFiles(null)}
						uiFilePreviewToolbar={uiFilePreviewToolbar}
						onUiAction={onUiAction}
					/>
				</Suspense>
			)}
			{pluginFile && (
				<PluginFilePreview
					file={pluginFile.file}
					plugin={pluginFile.plugin}
					declaration={pluginFile.declaration}
					epoch={chat.pluginsEpoch}
					send={send}
					onClose={() => setPluginFile(null)}
					onFallback={() => {
						setPluginFile(null);
						setPreviewFiles([pluginFile.file]);
						setPreviewIndex(0);
					}}
				/>
			)}
			{lightboxImage && (
				<ImageLightbox
					{...lightboxImage}
					composerSessionId={chat.state?.sessionId}
					onClose={() => setLightboxImage(null)}
				/>
			)}
			{chat.ready &&
				chat.state &&
				chat.state.piConfigured === false &&
				!isNativeCliConversation &&
				!setupDismissed &&
				!manageModelsOpen &&
				!isDesktopShell() && (
					<Suspense fallback={null}>
						<PiSetupModal
							piConfigured={chat.state.piConfigured}
							piAgentInstalled={chat.state.piAgentInstalled}
							providers={chat.providers}
							providerOAuthFlows={chat.providerOAuthFlows}
							providerOAuthResults={chat.providerOAuthResults}
							installResult={chat.installResult}
							onClose={dismissSetup}
						/>
					</Suspense>
				)}
			{manageModelsOpen && !sharedReadOnly && (
				<Suspense fallback={null}>
					<ModelConfigModal
						providers={chat.modelsConfig}
						providerStatus={chat.providers}
						providerKeys={chat.providerKeys}
						providerOAuthFlows={chat.providerOAuthFlows}
						providerOAuthResults={chat.providerOAuthResults}
						fetchModelsResult={chat.fetchModelsResult}
						testModelConnectionResult={chat.testModelConnectionResult}
						enrichModelsResult={chat.enrichModelsResult}
						enrichModelsProgress={chat.enrichModelsProgress}
						refreshBuiltinResult={chat.refreshBuiltinResult}
						refreshProviderResult={chat.refreshProviderResult}
						appendBuiltinResult={chat.appendBuiltinResult}
						cloneProviderResult={chat.cloneProviderResult}
						defaultModel={chat.defaultModel}
						onClose={() => setManageModelsOpen(false)}
					/>
				</Suspense>
			)}
			{settingsOpen && !sharedReadOnly && (
				<Suspense fallback={null}>
					<SettingsModal
						chat={chat}
						terminal={terminal}
						initialSection={settingsInitialSection}
						onSwitchToTerminal={() => {
							setSettingsOpen(false);
							openTerminalDrawer();
						}}
						onClose={() => setSettingsOpen(false)}
						onOpenIconEdit={onOpenIconEdit}
						onOpenManageModels={onOpenManageModels}
						sound={sound}
						onSoundChange={setSound}
						tts={tts}
						onTtsChange={setTts}
						themes={themes}
						currentTheme={theme}
						onThemeChange={switchTheme}
						onReloadThemes={reloadThemes}
					/>
				</Suspense>
			)}
			{themeMarketOpen && (
				<Suspense fallback={null}>
					<ThemeMarketModal
						themes={themes}
						currentTheme={theme}
						onThemeChange={switchTheme}
						onReloadThemes={reloadThemes}
						onClose={() => setThemeMarketOpen(false)}
					/>
				</Suspense>
			)}
			{bgTasksOpen && (
				<Suspense fallback={null}>
					<BgTasksModal
						servers={chat.bgServers}
						tasks={bgTasks.tasks}
						onClearFinished={bgTasks.clearFinished}
						onClearTask={bgTasks.clearTask}
						plugins={chat.plugins}
						epoch={chat.pluginsEpoch}
						send={send}
						onUiAction={onUiAction}
						autoCleanupMin={chat.settings?.bgAutoCleanupMin ?? 0}
						onClose={() => setBgTasksOpen(false)}
					/>
				</Suspense>
			)}
			<ToolInfoDialog />
			<ToolInspectorModal />
			<RollbackDialog />
			{chat.tuiOverlay && (
				<Suspense fallback={null}>
					<TuiOverlayModal overlay={chat.tuiOverlay} />
				</Suspense>
			)}
			{openModalEntry && (
				<PluginModal
					entry={openModalEntry}
					pluginView={openModalPluginId ? pluginViews.find((v) => v.info.id === openModalPluginId) : undefined}
					onUiAction={(item, value) => {
						onUiAction(item, value);
						setOpenModalId(null);
					}}
					onClose={() => setOpenModalId(null)}
				/>
			)}
			<DeferredMount active={globalSearchOpen}>
				<GlobalSearchModal
					open={globalSearchOpen}
					projects={chat.projects}
					fileSearch={chat.fileSearch}
					sessionSearch={chat.sessionSearch}
					uiContextSearch={uiSlots["contextmenu.search"]}
					quickAskReferenceMenus={chat.settings?.quickAskReferenceMenus !== false}
					onClose={() => setGlobalSearchOpen(false)}
					onSwitchSession={(path, anchors) => {
						void send({ type: "switch_session", path });
						const a = anchors && anchors[0];
						setSearchJump(a ? { path, role: a.role, timestamp: a.timestamp } : null);
					}}
					onSwitchProject={(path) => {
						void send({ type: "set_cwd", path });
					}}
					onPreviewFile={(path, name) => {
						openFile(path, name);
					}}
					onOpenFolder={(path) => {
						setGlobalSearchOpen(false);
						setRightCollapsed((v) => {
							if (v) {
								try {
									localStorage.setItem(panelCollapsedKey("right"), "0");
								} catch {}
							}
							return false;
						});
						setDrawer(null);
						window.setTimeout(() => {
							window.dispatchEvent(new CustomEvent("pi:open-folder", { detail: { path } }));
						}, 0);
					}}
				/>
			</DeferredMount>
			{pluginDirPicker && (
				<DirectoryBrowser
					currentCwd={pluginDirPicker.initialPath || chat.state?.cwd || ""}
					onClose={() => {
						pluginDirPicker.resolve({ ok: false, canceled: true });
						setPluginDirPicker(null);
					}}
					onSelectDirectory={(path) => {
						pluginDirPicker.resolve({ ok: true, path });
						setPluginDirPicker(null);
					}}
					onCreateProject={(path) => {
						void send({ type: "make_dir", path });
						pluginDirPicker.resolve({ ok: true, path });
						setPluginDirPicker(null);
					}}
					mode="project"
					className="project-picker"
					backdropClassName="project-picker-backdrop"
					role="dialog"
					ariaLabel={t("projectPickerTitle")}
				/>
			)}
			{pluginModelPicker && (
				<ModelPickerModal
					currentModelId={pluginModelPicker.currentModelId}
					models={chat.models}
					modelsLoading={chat.modelsLoading}
					providerKeys={chat.providerKeys}
					providers={chat.providers}
					onManageModels={() => setManageModelsOpen(true)}
					defaultModel={chat.defaultModel}
					onClose={() => {
						pluginModelPicker.resolve({ ok: false, canceled: true });
						setPluginModelPicker(null);
					}}
					onSelect={(modelId, model) => {
						pluginModelPicker.resolve({
							ok: true,
							modelId,
							name: model?.name,
							provider: model?.provider,
						});
						setPluginModelPicker(null);
					}}
				/>
			)}
			{deviceGroupCreateOpen && (
				<Suspense fallback={null}>
					<DeviceGroupCreateDialog onClose={() => setDeviceGroupCreateOpen(false)} />
				</Suspense>
			)}
			{(pendingPermRequest || pendingPathRequest || pluginPathConfirm) &&
				createPortal(
					<div className="modal-backdrop perm-modal-backdrop" style={{ zIndex: permOverlayZIndex }}>
						{pendingPermRequest && (
							<div className="dialog-inline perm-dialog-card" data-dialog-kind="confirm">
								<div className="dialog-head">
									<span className="dialog-badge">{t("pluginRequest")}</span>
									<span className="dialog-title">{t("pluginPermTitle")}</span>
									<button
										type="button"
										className="dialog-dismiss"
										title={t("cancel")}
										onClick={() => answerPermRequest(pendingPermRequest.id, false)}
									>
										✕
									</button>
								</div>
								<div className="dialog-body">
									{pendingPermRequest.family === "net"
										? t("pluginPermBodyNet")
												.replace("{plugin}", pendingPermRequest.pluginId)
												.replace("{hosts}", (pendingPermRequest.hosts ?? []).join(", "))
										: t("pluginPermBodyLlm")
												.replace("{plugin}", pendingPermRequest.pluginId)
												.replace(
													"{models}",
													(pendingPermRequest.models ?? []).length > 0
														? ` ${(pendingPermRequest.models ?? []).join(", ")}`
														: "",
												)}
									{pendingPermRequest.reason && <div className="dialog-hint">{pendingPermRequest.reason}</div>}
									<div className="dialog-actions">
										<button
											type="button"
											className="btn"
											onClick={() => answerPermRequest(pendingPermRequest.id, false)}
										>
											{t("pluginGrantDeny")}
										</button>
										<button
											type="button"
											className="btn"
											onClick={() => answerPermRequest(pendingPermRequest.id, true)}
										>
											{t("pluginPermOnce")}
										</button>
										<button
											type="button"
											className="btn primary"
											onClick={() => answerPermRequest(pendingPermRequest.id, true, true)}
										>
											{t("pluginPermAlways")}
										</button>
									</div>
								</div>
							</div>
						)}
						{pendingPathRequest && (
							<div className="dialog-inline perm-dialog-card" data-dialog-kind="confirm">
								<div className="dialog-head">
									<span className="dialog-badge">{t("pluginRequest")}</span>
									<span className="dialog-title">{t("pluginGrantRequestTitle")}</span>
									<button
										type="button"
										className="dialog-dismiss"
										title={t("cancel")}
										onClick={() => answerPathRequest(pendingPathRequest.id, false)}
									>
										✕
									</button>
								</div>
								<div className="dialog-body">
									{t("pluginGrantRequestBody")
										.replace("{plugin}", pendingPathRequest.pluginId)
										.replace("{path}", pendingPathRequest.path)}
									{pendingPathRequest.reason && <div className="dialog-hint">{pendingPathRequest.reason}</div>}
									<div className="dialog-actions">
										<button
											type="button"
											className="btn"
											onClick={() => answerPathRequest(pendingPathRequest.id, false)}
										>
											{t("pluginGrantDeny")}
										</button>
										<button
											type="button"
											className="btn primary"
											onClick={() => answerPathRequest(pendingPathRequest.id, true)}
										>
											{t("pluginGrantAllow")}
										</button>
									</div>
								</div>
							</div>
						)}
						{pluginPathConfirm && (
							<div className="dialog-inline perm-dialog-card" data-dialog-kind="confirm">
								<div className="dialog-head">
									<span className="dialog-badge">{t("pluginRequest")}</span>
									<span className="dialog-title">{t("pluginSessionGrantTitle")}</span>
									<button
										type="button"
										className="dialog-dismiss"
										title={t("cancel")}
										onClick={() => {
											pluginPathConfirmRef.current = null;
											pluginPathConfirm.resolve(false);
											setPluginPathConfirm(null);
										}}
									>
										✕
									</button>
								</div>
								<div className="dialog-body">
									{t("pluginSessionGrantBody").replace("{path}", pluginPathConfirm.path)}
									<div className="dialog-actions">
										<button
											type="button"
											className="btn"
											onClick={() => {
												pluginPathConfirmRef.current = null;
												pluginPathConfirm.resolve(false);
												setPluginPathConfirm(null);
											}}
										>
											{t("cancel")}
										</button>
										<button
											type="button"
											className="btn primary"
											onClick={() => {
												pluginPathConfirmRef.current = null;
												pluginPathConfirm.resolve(true);
												setPluginPathConfirm(null);
											}}
										>
											{t("ok")}
										</button>
									</div>
								</div>
							</div>
						)}
					</div>,
					document.body,
				)}
			{!settingsOpen && Object.values(chat.pluginJobs ?? {}).some((j) => j.phase !== "done") && (
				<div
					className="active-plugin-jobs-bar"
					onClick={() => {
						setSettingsInitialSection("plugins");
						setSettingsOpen(true);
					}}
					title={t("pluginJobRunning")}
				>
					<FiRefreshCw className="spin" />
					<span className="active-plugin-jobs-title">
						{t("pluginJobRunning")}:{" "}
						{Object.values(chat.pluginJobs ?? {})
							.filter((j) => j.phase !== "done")
							.map((j) => j.pluginId)
							.join(", ")}
					</span>
					{(() => {
						const firstRunning = Object.values(chat.pluginJobs ?? {}).find((j) => j.phase !== "done");
						const lastLine = firstRunning?.lines[firstRunning.lines.length - 1];
						return lastLine ? <span className="active-plugin-jobs-line">{lastLine}</span> : null;
					})()}
				</div>
			)}
			{sandboxModalMode && (
				<SandboxModal
					mode={sandboxModalMode}
					currentCwd={chat.state?.cwd}
					currentSandbox={chat.state?.sandbox}
					sandboxDiff={chat.sandboxDiff}
					projects={chat.projects}
					send={send}
					onClose={() => setSandboxModalMode(null)}
				/>
			)}
			<QuickAskPopover
				settings={chat.settings}
				clientId={getClientId()}
				currentConversation={
					chat.activeConversationId || chat.state?.conversationId
						? {
								kind: "conversation",
								conversationId: chat.activeConversationId || chat.state!.conversationId,
							}
						: undefined
				}
				fallbackModel={chat.state?.model ? `${chat.state.model.provider}/${chat.state.model.id}` : undefined}
			/>
			<DesktopSplitResizer />
			<BannerContainer />
		</>
	);
}
