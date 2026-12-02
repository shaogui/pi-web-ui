import type { SoundSettings } from "../../sounds";
import type { ThemeInfo } from "../../theme";
import type { TtsSettings } from "../../tts";
import type {
	CommandDef,
	DshPermissionOption,
	RemoteMcpServer,
	RemoteSkillSummary,
	SchedulerTaskView,
	ServerMessage,
	ToolBridgeSettingsPatch,
	UiAgentPreset,
	UiLayoutPrefs,
	UiPluginCatalogEntry,
	UiPluginInfo,
	UiPluginUpdateInfo,
	UiSettingsState,
	UiToolPromptOverride,
} from "../../types";
import type {
	CatalogSyncState,
	PluginInstallInspectState,
	PluginJobState,
	PresetCatalogState,
	PresetExportState,
	PresetImportState,
	PresetShareState,
} from "../../use-chat";
import type { BotDraftPatch } from "../BotDraftSettings";
import type { QuickAskPatch } from "../QuickAskSettings";

export interface SettingsTerminalBridge {
	create: (meta: {
		id: string;
		conversationId: string;
		title: string;
		cwd: string;
		cols: number;
		rows: number;
		running: boolean;
		exitCode: number | null;
		command?: CommandDef;
	}) => void;
	restart: (id: string) => void;
	select: (id: string) => void;
}

export interface SettingsModalProps {
	initialSection?: "plugins";
	chat: {
		settings: UiSettingsState | null;
		plugins: UiPluginInfo[];
		pluginCatalog: UiPluginCatalogEntry[];
		pluginUpdates?: Record<string, UiPluginUpdateInfo> | null;
		checkingPluginUpdates?: boolean;
		pluginJobs: Record<string, PluginJobState>;
		catalogSync: CatalogSyncState | null;
		presetExport: PresetExportState | null;
		presetImport: PresetImportState | null;
		presetCatalog: PresetCatalogState | null;
		presetShare: PresetShareState | null;
		installInspect: PluginInstallInspectState | null;
		pluginsEpoch: number;
		pluginGrants: { pluginId: string; paths: string[] }[];
		pluginPermissions: {
			pluginId: string;
			family: "net" | "llm";
			hosts?: string[];
			models?: string[];
			reason?: string;
			grantedAt: number;
			session?: boolean;
		}[];
		dshPresets: { presets: UiAgentPreset[]; defaultPreset: string } | null;
		dshPermission: { options: DshPermissionOption[]; defaultPreset: string } | null;
		terminals: {
			id: string;
			title: string;
			conversationId: string;
			running: boolean;
			exitCode: number | null;
			command?: CommandDef;
		}[];
		state?: { cwd: string; conversationId: string; delegateMode?: boolean } | null;
		activeConversationId?: string | null;
		schedulerTasks: SchedulerTaskView[];
		mcpOAuthResult?: Extract<ServerMessage, { type: "mcp_oauth_result" }> | null;
		mcpMarketResult?: {
			ok: boolean;
			servers: RemoteMcpServer[];
			total?: number;
			source: string;
			error?: string;
		} | null;
		skillMarketResult?: {
			ok: boolean;
			skills: RemoteSkillSummary[];
			repo: string;
			error?: string;
		} | null;
		skillContentResult?: {
			ok: boolean;
			skillId: string;
			content: string;
			error?: string;
		} | null;
	};
	terminal: SettingsTerminalBridge;
	onSwitchToTerminal: () => void;
	onClose: () => void;
	onOpenIconEdit?: () => void;
	onOpenManageModels?: () => void;
	sound: SoundSettings;
	onSoundChange: (settings: SoundSettings) => void;
	tts: TtsSettings;
	onTtsChange: (settings: TtsSettings) => void;
	themes?: ThemeInfo[];
	currentTheme?: string | null;
	onThemeChange?: (id: string | null) => void;
	onReloadThemes?: () => void;
}

export type SettingsTab =
	| "models"
	| "prompt"
	| "quick-ask"
	| "bots"
	| "prompt-history"
	| "scheduler"
	| "tools"
	| "approval-rules"
	| "question"
	| "display"
	| "sound"
	| "quick"
	| "markers"
	| "skills"
	| "plugins"
	| "mcp"
	| "layout"
	| "review"
	| "vision"
	| "presets"
	| "subagent-templates"
	| "device-collab"
	| "desktop";

export interface SettingsPatch extends QuickAskPatch, BotDraftPatch {
	nativeCliInheritModel?: UiSettingsState["nativeCliInheritModel"];
	chatUploadMaxMb?: number;
	workspaceUploadMaxMb?: number;
	folderUploadMaxMb?: number;
	promptMode?: "append" | "replace";
	customSystemPrompt?: string;
	promptTemplate?: string;
	promptOverrides?: Record<string, string>;
	promptDisabled?: string[];
	toolPromptOverrides?: Record<string, UiToolPromptOverride>;
	toolBridge?: ToolBridgeSettingsPatch;
	disabledSkills?: string[];
	disabledExtensions?: string[];
	disabledPlugins?: string[];
	uiLayout?: UiLayoutPrefs;
	disabledAgentTools?: string[];
	toolOnDemandTools?: string[];
	disabledPluginTools?: string[];
	terminalToolsEnabled?: boolean;
	terminalBash?: boolean;
	terminalBashIdleMs?: number;
	terminalBashMaxForegroundMs?: number;
	toolWatchdogTimeoutMs?: number;
	readDirEnabled?: boolean;
	toolLazyLoading?: boolean;
	internalMcpEnabled?: boolean;
	codemodeMode?: "on" | "only";
	codemodeInlineBudget?: number;
	toolApprovalEnabled?: boolean;
	questionnaireEnabled?: boolean;
	questionPresentation?: "queue" | "all" | "manual";
	toolApprovalPresentation?: "queue" | "all" | "manual";
	questionTimeoutSeconds?: number;
	goalModeEnabled?: boolean;
	parallelReminderEnabled?: boolean;
	thinkingWrap?: boolean;
	toolsWrap?: boolean;
	toolImagesEnabled?: boolean;
	keepRecentMessages?: number;
	reversePagination?: boolean;
	showForkedParentSessions?: boolean;
	retainFinishedConversations?: boolean;
	openRecentSessionOnProjectSwitch?: boolean;
	devNoCache?: boolean;
	autoReload?: boolean;
	skillsFullText?: string[];
	skillsCatalogMaxDesc?: number;
	skillsCatalogShowLocation?: boolean;
	skillsCatalogBudget?: number;
	skillsMaxFileBytes?: number;
	skillsFullTextMaxBytes?: number;
	quickPhrases?: string[];
	quickPhrasesEnabled?: boolean;
	minimalNewChat?: boolean;
	preserveDraftAcrossConversations?: boolean;
	visionBridgeEnabled?: boolean;
	visionBridgeModel?: string | null;
	visionBridgePromptMode?: "append" | "replace";
	visionBridgePrompt?: string;
	scmCommitMsgPromptMode?: "append" | "replace";
	scmCommitMsgPrompt?: string;
	planModePromptMode?: "append" | "replace";
	planModePrompt?: string;
	planModeDefaultPrompt?: string;
	subagentDefaultModel?: string | null;
	subagentMaxDepth?: number;
	subagentAutoWakeMaxTurns?: number;
	retryMaxAttempts?: number;
	steeringMode?: "all" | "one-at-a-time";
	followUpMode?: "all" | "one-at-a-time";
	softCapTokens?: number;
	softCapByModel?: Record<string, number>;
	reviewPrompt?: string;
	reviewDisabledSkills?: string[];
	disabledMarkers?: string[];
}
