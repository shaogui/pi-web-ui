import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { FiChevronLeft, FiSearch, FiSettings, FiX } from "react-icons/fi";
import { excludeBuiltinModules, isBuiltinModule } from "../../../server/builtin-modules";
import { AGENT_TOOL_CATALOG, filterToolsByPreset } from "../../../server/tool-manager.js";
import { appSend, useAppGlobals, useEngineStatuses } from "../app-globals";
import { isDesktopShell } from "../desktop";
import { useI18n, useT } from "../i18n";
import { useSettingsSync } from "../settings-sync";
import { useEscapeKey } from "../shortcut-stack";
import type { CommandDef, UiSettingsState, UiSkillInfo } from "../types";
import { buildUiSlots, withPluginViewItems, type UiDiagnostic } from "../ui-slots";
import { randomUuid } from "../uuid";
import { presetText, sortAgentPresets } from "./DshPresetBar";
import { HintTip } from "./HintTip";
import type { PresetShareTab } from "./PresetShareModal";
import { SettingsMobileHome } from "./settings-mobile/SettingsMobileHome";
import "./settings-mobile/settings-mobile.css";
import { useNarrowLayout } from "./settings-mobile/use-narrow-layout";
import { OFFICIAL_PLUGINS_REPO_URL, pluginOfficialUrl } from "./settings/plugin-links";
import type { SettingsModalProps, SettingsPatch, SettingsTab } from "./settings/types";
import { GROUP_KEYS, TAB_GROUPS, useSettingsNav } from "./settings/use-settings-nav";
import { usePromptHistoryCount } from "./settings/use-prompt-history-count";

export { OFFICIAL_PLUGINS_REPO_URL, pluginOfficialUrl };

const ModelsTab = lazy(() => import("./settings/ModelsTab").then((m) => ({ default: m.ModelsTab })));
const PromptTab = lazy(() => import("./settings/PromptTab").then((m) => ({ default: m.PromptTab })));
const QuickAskSettings = lazy(() => import("./QuickAskSettings").then((m) => ({ default: m.QuickAskSettings })));
const BotDraftSettings = lazy(() => import("./BotDraftSettings").then((m) => ({ default: m.BotDraftSettings })));
const SchedulerPanel = lazy(() => import("./SchedulerPanel").then((m) => ({ default: m.SchedulerPanel })));
const PromptHistoryTab = lazy(() =>
	import("./settings/PromptHistoryTab").then((m) => ({ default: m.PromptHistoryTab })),
);
const ToolsTab = lazy(() => import("./settings/ToolsTab").then((m) => ({ default: m.ToolsTab })));
const ToolBridgeSettings = lazy(() =>
	import("./settings/ToolBridgeSettings").then((m) => ({ default: m.ToolBridgeSettings })),
);
const QuestionTab = lazy(() => import("./settings/QuestionTab").then((m) => ({ default: m.QuestionTab })));
const DisplayTab = lazy(() => import("./settings/DisplayTab").then((m) => ({ default: m.DisplayTab })));
const SoundTab = lazy(() => import("./settings/SoundTab").then((m) => ({ default: m.SoundTab })));
const QuickTab = lazy(() => import("./settings/QuickTab").then((m) => ({ default: m.QuickTab })));
const SkillsTab = lazy(() => import("./settings/SkillsTab").then((m) => ({ default: m.SkillsTab })));
const LayoutTab = lazy(() => import("./settings/LayoutTab").then((m) => ({ default: m.LayoutTab })));
const PluginsTab = lazy(() => import("./settings/PluginsTab").then((m) => ({ default: m.PluginsTab })));
const ReviewTab = lazy(() => import("./settings/ReviewTab").then((m) => ({ default: m.ReviewTab })));
const VisionTab = lazy(() => import("./settings/VisionTab").then((m) => ({ default: m.VisionTab })));
const PresetsTab = lazy(() => import("./settings/PresetsTab").then((m) => ({ default: m.PresetsTab })));
const McpServersPanel = lazy(() => import("./McpServersPanel").then((m) => ({ default: m.McpServersPanel })));
const SubagentTemplatesTab = lazy(() =>
	import("./settings/SubagentTemplatesTab").then((m) => ({ default: m.SubagentTemplatesTab })),
);
const DeviceExecutionSettings = lazy(() =>
	import("./DeviceExecutionSettings").then((m) => ({ default: m.DeviceExecutionSettings })),
);
const DesktopAppSettings = lazy(() => import("./DesktopAppSettings").then((m) => ({ default: m.DesktopAppSettings })));
const ApprovalRulesTab = lazy(() =>
	import("./settings/ApprovalRulesTab").then((m) => ({ default: m.ApprovalRulesTab })),
);
const PresetShareModal = lazy(() => import("./PresetShareModal").then((m) => ({ default: m.PresetShareModal })));

export function SettingsModal({ chat, ...props }: SettingsModalProps) {
	const managedChat = useMemo(
		() => ({
			...chat,
			plugins: excludeBuiltinModules(chat.plugins ?? []),
			pluginCatalog: excludeBuiltinModules(chat.pluginCatalog ?? []),
			pluginGrants: (chat.pluginGrants ?? []).filter((entry) => !isBuiltinModule(entry.pluginId)),
			pluginPermissions: (chat.pluginPermissions ?? []).filter((entry) => !isBuiltinModule(entry.pluginId)),
			pluginUpdates: chat.pluginUpdates
				? Object.fromEntries(Object.entries(chat.pluginUpdates).filter(([id]) => !isBuiltinModule(id)))
				: chat.pluginUpdates,
			pluginJobs: Object.fromEntries(
				Object.entries(chat.pluginJobs ?? {}).filter(([, job]) => !isBuiltinModule(job.pluginId ?? "")),
			),
		}),
		[chat],
	);
	useEffect(() => {
		appSend({ type: "get_settings" });
	}, [chat.state?.cwd, chat.activeConversationId]);
	if (!chat.settings) return null;
	return <LoadedSettingsModal {...props} chat={managedChat} serverSettings={chat.settings} />;
}

function LoadedSettingsModal({
	chat,
	serverSettings,
	terminal,
	initialSection,
	onSwitchToTerminal,
	onClose,
	onOpenIconEdit,
	onOpenManageModels,
	sound,
	onSoundChange,
	tts,
	onTtsChange,
	themes,
	currentTheme,
	onThemeChange,
	onReloadThemes,
}: SettingsModalProps & { serverSettings: UiSettingsState }) {
	const t = useT();
	const { locale } = useI18n();
	const {
		settings,
		status: saveStatus,
		failedKeys: failedSaveKeys,
		patch: sendSettingsPatch,
		retry: retryFailedSave,
		pulse: pulseSaved,
	} = useSettingsSync(serverSettings, (patch) => appSend({ type: "set_settings", ...patch } as never));
	const { engine, managed } = useAppGlobals();
	const engines = useEngineStatuses();
	const isClaude = engine === "claude";
	const isCodex = engine === "codex";
	const isPi = engine === "pi";
	const defaultTab: SettingsTab = isPi ? "prompt" : "models";
	const [tab, setTab] = useState<SettingsTab>(initialSection ?? defaultTab);

	const narrow = useNarrowLayout();
	const [mobileHome, setMobileHome] = useState(() => !initialSection);
	const wasNarrow = useRef(narrow);
	useEffect(() => {
		if (narrow && !wasNarrow.current) setMobileHome(true);
		wasNarrow.current = narrow;
	}, [narrow]);

	const bodyRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		bodyRef.current?.scrollTo({ top: 0 });
	}, [tab]);
	const railRef = useRef<HTMLElement>(null);
	useEffect(() => {
		railRef.current?.querySelector(".settings-tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [tab]);

	const [presetShareFor, setPresetShareFor] = useState<{ name: string; tab: PresetShareTab } | null>(null);
	const { count: phCount, refresh: refreshPhCount } = usePromptHistoryCount(tab);

	const uiDiagnostics: UiDiagnostic[] = [];
	const uiSlots = buildUiSlots(withPluginViewItems(chat.plugins), {
		locale,
		t: (key: string) => t(key as Parameters<typeof t>[0]),
		disabledPlugins: settings.disabledPlugins ?? [],
		layout: settings.uiLayout,
		diagnostics: uiDiagnostics,
	});

	const disabledToolsCount = isPi
		? (settings.disabledAgentTools ?? []).length
		: (settings.toolBridge?.disabledHostTools.length ?? 0) + (settings.toolBridge?.disabledPluginTools.length ?? 0);

	const piPresetId = chat.dshPresets?.defaultPreset ?? null;
	const piPresetFiltering = !!piPresetId && piPresetId !== "standard";
	const piPresetAllowed: Set<string> = piPresetFiltering
		? new Set(
				filterToolsByPreset(
					[...AGENT_TOOL_CATALOG.map((e) => e.name), "bash", "read", "edit", "write"],
					piPresetId ?? undefined,
				),
			)
		: new Set(AGENT_TOOL_CATALOG.map((e) => e.name));
	const piPresetName = presetText(
		chat.dshPresets?.presets.find((pp) => pp.id === piPresetId) ?? {
			id: piPresetId ?? "",
			trust: "system",
			isDefault: false,
		},
		locale,
		t,
	).name;
	const isBlockedByPreset = (name: string) => piPresetFiltering && !piPresetAllowed.has(name);
	const blockedPresetCount = piPresetFiltering
		? AGENT_TOOL_CATALOG.filter((e) => !piPresetAllowed.has(e.name)).length
		: 0;
	const blockedPluginCount = piPresetFiltering
		? chat.plugins
				.flatMap((pp) => pp.agentTools ?? [])
				.filter((pt) => !(settings.disabledPluginTools ?? []).includes(pt.name)).length
		: 0;

	const defaultAgentPreset = chat.dshPresets
		? sortAgentPresets(chat.dshPresets.presets).find((p) => p.id === chat.dshPresets!.defaultPreset)
		: undefined;
	const defaultAgentPresetDesc = defaultAgentPreset
		? (defaultAgentPreset.broken ?? presetText(defaultAgentPreset, locale, t).description)
		: undefined;
	const hasUserAgentPreset = !!chat.dshPresets?.presets.some((p) => p.trust === "user");
	const showPresetConfig =
		!!(chat.dshPresets && chat.dshPresets.presets.length > 0) ||
		!!(chat.dshPermission && chat.dshPermission.options.length > 0);

	const pluginUpdates = chat.pluginUpdates;
	const hasBuiltinPluginUpdate = Object.values(pluginUpdates ?? {}).some((u) => u.updatable && (u.builtin ?? false));
	const hasAnyPluginUpdate = Object.values(pluginUpdates ?? {}).some((u) => u.updatable);
	const inDesktopShell = isDesktopShell();

	const [tabSearchQuery, setTabSearchQuery] = useState("");
	const searchInputRef = useRef<HTMLInputElement>(null);
	const triggerSyncState = pulseSaved;

	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
				e.preventDefault();
				searchInputRef.current?.focus();
				searchInputRef.current?.select();
			} else if (
				e.key === "/" &&
				document.activeElement?.tagName !== "INPUT" &&
				document.activeElement?.tagName !== "TEXTAREA"
			) {
				e.preventDefault();
				searchInputRef.current?.focus();
				searchInputRef.current?.select();
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, []);

	const { tabs, filteredTabs, mobileGroups, mobileResults, groupLabels } = useSettingsNav({
		engine,
		isPi,
		isClaude,
		isCodex,
		inDesktopShell,
		hasManageModels: Boolean(onOpenManageModels),
		settings,
		chat,
		phCount,
		disabledToolsCount,
		hasPluginUpdate: hasBuiltinPluginUpdate || hasAnyPluginUpdate,
		tabSearchQuery,
	});

	useEffect(() => {
		if (!tabSearchQuery.trim()) return;
		if (filteredTabs.length > 0 && !filteredTabs.some((item) => item.id === tab)) {
			setTab(filteredTabs[0].id);
		}
	}, [filteredTabs, tab, tabSearchQuery]);

	const showMobileHome = narrow && mobileHome;

	const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "Escape") {
			if (tabSearchQuery) {
				e.preventDefault();
				e.stopPropagation();
				setTabSearchQuery("");
			}
		} else if (e.key === "Enter") {
			if (filteredTabs.length > 0) {
				e.preventDefault();
				handleTabChange(filteredTabs[0].id);
			}
		}
	};

	useEffect(() => {
		if (tabs.length === 0) return;
		if (!tabs.some((item) => item.id === tab)) {
			setTab(tabs[0].id);
		}
	}, [tabs, tab]);

	const setPartial = (patch: SettingsPatch) => sendSettingsPatch(patch as unknown as Record<string, unknown>);

	const runTerminalCommand = (title: string, command: string) => {
		const cmd: CommandDef = {
			name: title,
			command,
			cwd: "${pwd}",
		};
		let targetId: string;
		const existing = chat.terminals.find((tm) => tm.title === title);
		if (existing) {
			terminal.restart(existing.id);
			appSend({
				type: "run_command",
				terminalId: existing.id,
				conversationId: existing.conversationId,
				command: cmd,
				cols: 80,
				rows: 24,
			});
			targetId = existing.id;
		} else {
			targetId = randomUuid();
			terminal.create({
				id: targetId,
				conversationId: chat.activeConversationId || chat.state?.conversationId || "",
				title,
				cwd: chat.state?.cwd ?? "",
				cols: 80,
				rows: 24,
				running: true,
				exitCode: null,
				command: cmd,
			});
		}
		terminal.select(targetId);
		onSwitchToTerminal();
		onClose();
	};

	const toggleReviewSkill = (s: UiSkillInfo) => {
		const disabled = new Set(settings.reviewSkills.filter((x) => !x.enabled).map((x) => x.name));
		if (disabled.has(s.name)) disabled.delete(s.name);
		else disabled.add(s.name);
		setPartial({ reviewDisabledSkills: [...disabled] });
	};

	const handleClose = () => {
		onClose();
	};

	const handleTabChange = (nextTab: SettingsTab) => {
		setTab(nextTab);
		if (narrow) setMobileHome(false);
	};

	useEscapeKey(handleClose, !presetShareFor);

	const tabFallback = <div className="set-empty">{t("loading")}...</div>;

	return (
		<div className={`modal-backdrop${narrow ? " settings-mobile-backdrop" : ""}`} onClick={handleClose}>
			<div
				className={`modal settings-modal${narrow ? " is-mobile" : ""}${showMobileHome ? " is-mobile-home" : ""}`}
				onClick={(e) => e.stopPropagation()}
			>
				<div className="modal-head settings-cmd-head">
					<div className="settings-head-brand">
						{narrow && (
							<button
								type="button"
								className="settings-mobile-back"
								onClick={() => setMobileHome(true)}
								aria-label={t("settingsTitle")}
								title={t("settingsTitle")}
							>
								<FiChevronLeft aria-hidden="true" />
							</button>
						)}
						<FiSettings className="modal-head-icon" />
						<h2>{narrow ? (tabs.find((item) => item.id === tab)?.label ?? t("settingsTitle")) : t("settingsTitle")}</h2>
						<HintTip text={t("settingsDesc")} />
					</div>

					<div className="settings-cmd-wrap">
						<FiSearch className="settings-cmd-icon" />
						<input
							ref={searchInputRef}
							type="text"
							className="settings-cmd-input"
							placeholder={t("settingsSearchPlaceholder")}
							value={tabSearchQuery}
							onChange={(e) => setTabSearchQuery(e.target.value)}
							onKeyDown={handleSearchKeyDown}
						/>
						{tabSearchQuery ? (
							<button
								type="button"
								className="settings-cmd-clear"
								aria-label="Clear search"
								onClick={() => setTabSearchQuery("")}
							>
								<FiX />
							</button>
						) : (
							<span className="settings-kbd-chip">
								{typeof navigator !== "undefined" && /mac/i.test(navigator.userAgent) ? "⌘K" : "Ctrl K"}
							</span>
						)}
					</div>

					<div className="settings-head-actions">
						<button
							type="button"
							className={`settings-live-pill${saveStatus === "saving" ? " syncing" : ""}${
								saveStatus === "failed" ? " failed" : ""
							}`}
							title={
								saveStatus === "failed"
									? failedSaveKeys.length > 0
										? `${t("settingsSaveFailed")} · ${failedSaveKeys.join(", ")}`
										: t("settingsSaveFailed")
									: t("settingsAutoSavedTip")
							}
							onClick={saveStatus === "failed" ? retryFailedSave : undefined}
						>
							<span className="settings-live-dot" />
							<span className="settings-live-text">
								{saveStatus === "saving"
									? t("settingsSaveSaving")
									: saveStatus === "failed"
										? t("settingsSaveFailed")
										: t("settingsSaveSaved")}
							</span>
						</button>
						<button
							type="button"
							className="modal-close settings-modal-close"
							aria-label={t("close")}
							onClick={handleClose}
						>
							<FiX />
						</button>
					</div>
				</div>

				<div className="settings-layout">
					<nav className="settings-rail" aria-label={t("settingsTitle")} ref={railRef}>
						{tabSearchQuery.trim() ? (
							filteredTabs.length > 0 ? (
								filteredTabs.map((tb) => (
									<button
										key={tb.id}
										type="button"
										data-tab={tb.id}
										className={`settings-tab${tab === tb.id ? " active" : ""}`}
										aria-current={tab === tb.id ? "true" : undefined}
										title={tb.hint ?? tb.label}
										onClick={() => handleTabChange(tb.id)}
									>
										<span className="settings-tab-icon">{tb.icon}</span>
										<span className="settings-tab-label">{tb.label}</span>
										{tb.count !== undefined && <span className="set-count">{tb.count}</span>}
										{tb.dot && <span className="update-dot" style={{ marginLeft: 4 }} />}
									</button>
								))
							) : (
								<div className="settings-search-empty">{t("settingsSearchEmpty")}</div>
							)
						) : (
							GROUP_KEYS.map((grpKey) => {
								const grpTabs = tabs.filter((tb) => (TAB_GROUPS[tb.id] ?? "ui") === grpKey);
								if (grpTabs.length === 0) return null;
								return (
									<div key={grpKey} className="settings-group">
										<div className="settings-group-title">{groupLabels[grpKey]}</div>
										{grpTabs.map((tb) => (
											<button
												key={tb.id}
												type="button"
												data-tab={tb.id}
												className={`settings-tab${tab === tb.id ? " active" : ""}`}
												aria-current={tab === tb.id ? "true" : undefined}
												title={tb.hint ?? tb.label}
												onClick={() => handleTabChange(tb.id)}
											>
												<span className="settings-tab-icon">{tb.icon}</span>
												<span className="settings-tab-label">{tb.label}</span>
												{tb.count !== undefined && <span className="set-count">{tb.count}</span>}
												{tb.dot && <span className="update-dot" style={{ marginLeft: 4 }} />}
											</button>
										))}
									</div>
								);
							})
						)}
					</nav>
					{showMobileHome && (
						<SettingsMobileHome
							groups={mobileGroups}
							results={mobileResults}
							query={tabSearchQuery}
							onQueryChange={setTabSearchQuery}
							onOpen={(id) => handleTabChange(id as SettingsTab)}
							onClose={handleClose}
							saveStatus={saveStatus}
							onRetrySave={retryFailedSave}
						/>
					)}
					<div className="modal-body" ref={bodyRef}>
						<Suspense fallback={tabFallback}>
							{tab === "models" && (
								<ModelsTab
									engine={engine}
									engines={engines}
									isClaude={isClaude}
									isCodex={isCodex}
									nativeCliInheritModel={settings.nativeCliInheritModel}
									onPatchInheritModel={(nativeCliInheritModel) => setPartial({ nativeCliInheritModel })}
									onOpenManageModels={onOpenManageModels}
									onRunTerminalCommand={runTerminalCommand}
								/>
							)}
							{tab === "prompt" && (
								<PromptTab
									settings={settings}
									serverSettings={serverSettings}
									onPatch={setPartial}
									onJumpToModels={() => handleTabChange("models")}
									onOpenPresetShare={setPresetShareFor}
								/>
							)}
							{tab === "quick-ask" && <QuickAskSettings settings={settings} onChange={setPartial} />}
							{tab === "bots" && <BotDraftSettings settings={settings} onChange={setPartial} />}
							{tab === "scheduler" && (
								<SchedulerPanel
									tasks={chat.schedulerTasks}
									cwd={chat.state?.cwd ?? ""}
									models={settings.subagentModels}
								/>
							)}
							{tab === "prompt-history" && <PromptHistoryTab phCount={phCount} onRefreshCount={refreshPhCount} />}
							{tab === "tools" && isPi && (
								<ToolsTab
									settings={settings}
									plugins={chat.plugins}
									dshPermission={chat.dshPermission}
									isClaude={isClaude}
									isCodex={isCodex}
									piPresetFiltering={piPresetFiltering}
									piPresetName={piPresetName}
									blockedPresetCount={blockedPresetCount}
									blockedPluginCount={blockedPluginCount}
									isBlockedByPreset={isBlockedByPreset}
									onPatch={setPartial}
									onOpenApprovalRules={() => setTab("approval-rules")}
								/>
							)}
							{tab === "tools" && !isPi && settings.toolBridge && (
								<ToolBridgeSettings state={settings.toolBridge} onPatch={(toolBridge) => setPartial({ toolBridge })} />
							)}
							{tab === "question" && (
								<QuestionTab
									questionnaireEnabled={settings.questionnaireEnabled}
									onToggle={() => setPartial({ questionnaireEnabled: !settings.questionnaireEnabled })}
								/>
							)}
							{tab === "display" && (
								<DisplayTab
									settings={settings}
									onPatch={setPartial}
									themes={themes}
									currentTheme={currentTheme}
									onThemeChange={onThemeChange}
									onReloadThemes={onReloadThemes}
								/>
							)}
							{tab === "sound" && (
								<SoundTab sound={sound} onSoundChange={onSoundChange} tts={tts} onTtsChange={onTtsChange} />
							)}
							{tab === "quick" && <QuickTab settings={settings} onPatch={setPartial} />}
							{tab === "skills" && (
								<SkillsTab
									settings={settings}
									piPresetFiltering={piPresetFiltering}
									piPresetId={piPresetId}
									piPresetName={piPresetName}
									skillContentResult={chat.skillContentResult}
									onPatch={setPartial}
								/>
							)}
							{tab === "layout" && (
								<LayoutTab
									layout={settings.uiLayout}
									uiSlots={uiSlots}
									uiDiagnostics={uiDiagnostics}
									onUpdateLayout={(uiLayout) => setPartial({ uiLayout })}
									onOpenIconEdit={onOpenIconEdit}
								/>
							)}
							{tab === "plugins" && (
								<PluginsTab
									settings={settings}
									chat={chat}
									managed={managed}
									hasPluginUpdate={hasBuiltinPluginUpdate || hasAnyPluginUpdate}
									pageEntries={uiSlots["settings.pages"]}
									onPatch={setPartial}
									onRunTerminalCommand={runTerminalCommand}
									onScrollTop={() => bodyRef.current?.scrollTo({ top: 0 })}
								/>
							)}
							{tab === "review" && (
								<ReviewTab
									settings={settings}
									delegateMode={chat.state?.delegateMode === true}
									onPatch={setPartial}
									onToggleReviewSkill={toggleReviewSkill}
								/>
							)}
							{tab === "vision" && <VisionTab settings={settings} onPatch={setPartial} />}
							{tab === "presets" && isPi && <PresetsTab presets={settings.presets} onSharePreset={setPresetShareFor} />}
							{tab === "mcp" && <McpServersPanel settings={settings} chat={chat} />}
							{tab === "subagent-templates" && (
								<SubagentTemplatesTab settings={settings} engine={engine} onPatch={setPartial} />
							)}
							{tab === "device-collab" && isPi && <DeviceExecutionSettings onNotice={() => triggerSyncState()} />}
							{tab === "desktop" && inDesktopShell && <DesktopAppSettings plugins={chat.plugins} />}
							{tab === "approval-rules" && <ApprovalRulesTab approvalRules={settings.approvalRules} />}
						</Suspense>
					</div>
				</div>
			</div>

			{presetShareFor !== null && (
				<Suspense fallback={null}>
					<PresetShareModal
						presets={settings.presets}
						plugins={chat.plugins}
						pluginCatalog={chat.pluginCatalog}
						pluginJobs={chat.pluginJobs}
						disabledPlugins={settings.disabledPlugins}
						presetExport={chat.presetExport}
						presetImport={chat.presetImport}
						presetCatalog={chat.presetCatalog}
						presetShare={chat.presetShare}
						initialPreset={presetShareFor.name}
						initialTab={presetShareFor.tab}
						onClose={() => setPresetShareFor(null)}
					/>
				</Suspense>
			)}
		</div>
	);
}
