import { mergeBotDraftSettings, type BotDraftSettings } from "./bot-draft-settings.js";
import {
	normalizeBgCleanupMinutes,
	normalizeDisabledPluginTools,
	normalizeKeepRecentMessages,
	normalizeRetryMaxAttempts,
	normalizeSkillList,
	normalizeSkillsCatalogBudget,
	normalizeSkillsCatalogMaxDesc,
	normalizeSkillsFullTextMaxBytes,
	normalizeSkillsMaxFileBytes,
	normalizeSubagentAutoWakeMaxTurns,
	normalizeToolWatchdogTimeoutMs,
	normalizeUiLayout,
	type ClientSettings,
	type ClientStateStore,
} from "./client-state.js";
import { normalizeNativeCliInheritModel } from "./engine-catalog.js";
import type { ToolBridgeEngineId, ToolBridgeSettingsPatch, UiToolPromptOverride } from "./protocol.js";
import { mergeQuickAskSettings, type QuickAskSettings } from "./quick-ask-settings.js";
import { mergeSettingsPatch } from "./settings-patch.js";
import { normalizeAutoCompactionInstructions, normalizeSoftCapByModel, normalizeSoftCapTokens } from "./soft-cap.js";
import { isToolBridgeEngineId, mergeToolBridgeConfig, resolveToolBridgeConfig } from "./tool-bridge-settings.js";
import {
	deriveLegacy,
	foldLegacyIntoDisabled,
	normalizeDisabledAgentTools,
	normalizeToolOnDemandList,
} from "./tool-manager.js";

export type SettingsCommitInput = Partial<ClientSettings> &
	Partial<QuickAskSettings> &
	Partial<BotDraftSettings> & {
		quickPhrasesSeeded?: boolean;
		toolBridge?: ToolBridgeSettingsPatch;
	};

export interface SettingsCommitResult {
	before: ClientSettings;
	after: ClientSettings;
	patch: Partial<ClientSettings>;
	changed: (...keys: (keyof ClientSettings)[]) => boolean;
}

const DIRECT_ASSIGN_KEYS: readonly (keyof ClientSettings)[] = [
	"promptMode",
	"customSystemPrompt",
	"promptTemplate",
	"disabledSkills",
	"disabledExtensions",
	"disabledPlugins",
	"readDirEnabled",
	"internalMcpEnabled",
	"codemodeMode",
	"codemodeInlineBudget",
	"toolApprovalEnabled",
	"goalModeEnabled",
	"parallelReminderEnabled",
	"devNoCache",
	"autoReload",
	"thinkingWrap",
	"toolsWrap",
	"toolImagesEnabled",
	"chatUploadMaxMb",
	"workspaceUploadMaxMb",
	"folderUploadMaxMb",
	"visionBridgeEnabled",
	"visionBridgePromptMode",
	"visionBridgePrompt",
	"scmCommitMsgPromptMode",
	"scmCommitMsgPrompt",
	"planModePromptMode",
	"planModePrompt",
	"reviewPrompt",
	"reviewDisabledSkills",
	"quickPhrasesEnabled",
	"minimalNewChat",
	"claudePermissionMode",
	"defaultAgentPreset",
	"defaultPermissionPreset",
];

const BOOLEAN_KEYS: readonly (keyof ClientSettings)[] = [
	"reversePagination",
	"retainFinishedConversations",
	"openRecentSessionOnProjectSwitch",
	"showForkedParentSessions",
	"skillsCatalogShowLocation",
	"preserveDraftAcrossConversations",
];

/**
 * 三引擎共用的设置提交单源管线：
 * 1. 读取 `stateStore` 最新快照作为基线；
 * 2. 执行 map 语义合并（`promptOverrides` / `toolPromptOverrides` / `quickAsk` / `botDraft`）；
 * 3. 执行字段归一化与边界校验；
 * 4. 生成最小补丁写入 `stateStore.saveSettings` 并返回前后快照与变更判定。
 */
export function commitSettingsPatch(
	stateStore: Pick<ClientStateStore, "getSettings" | "saveSettings" | "markQuickPhrasesSeeded">,
	clientId: string,
	partial: SettingsCommitInput,
	options?: {
		save?: (patch: Partial<ClientSettings>) => ClientSettings;
		engine?: ToolBridgeEngineId;
	},
): SettingsCommitResult {
	if (partial.quickPhrasesSeeded) stateStore.markQuickPhrasesSeeded();
	const before = stateStore.getSettings(clientId);
	const next = structuredClone(before);

	if (partial.toolBridge !== undefined) {
		const engine = options?.engine;
		if (!isToolBridgeEngineId(engine)) throw new Error("Tool bridge settings require a non-pi engine");
		if (partial.toolBridge.engine !== engine) throw new Error("Tool bridge engine mismatch");
		const current = resolveToolBridgeConfig(next, engine);
		next.toolBridgeByEngine = {
			...next.toolBridgeByEngine,
			[engine]: mergeToolBridgeConfig(current, partial.toolBridge),
		};
	}

	const mapPatch = mergeSettingsPatch(next, partial);
	if (partial.promptOverrides !== undefined) {
		next.promptOverrides = (mapPatch.promptOverrides as Record<string, string> | undefined) ?? {};
	}
	if (partial.toolPromptOverrides !== undefined) {
		next.toolPromptOverrides = (mapPatch.toolPromptOverrides as Record<string, UiToolPromptOverride> | undefined) ?? {};
	}
	if (partial.promptDisabled !== undefined) {
		next.promptDisabled = [...partial.promptDisabled];
	}

	for (const key of DIRECT_ASSIGN_KEYS) {
		if (partial[key] !== undefined) {
			(next as unknown as Record<string, unknown>)[key] = partial[key];
		}
	}
	for (const key of BOOLEAN_KEYS) {
		if (partial[key] !== undefined) {
			(next as unknown as Record<string, unknown>)[key] = Boolean(partial[key]);
		}
	}

	if (partial.uiLayout !== undefined) next.uiLayout = normalizeUiLayout(partial.uiLayout);
	if (partial.disabledAgentTools !== undefined) {
		next.disabledAgentTools = normalizeDisabledAgentTools(partial.disabledAgentTools);
	}
	if (partial.toolOnDemandTools !== undefined) {
		next.toolOnDemandTools = normalizeToolOnDemandList(partial.toolOnDemandTools);
	}
	if (partial.disabledPluginTools !== undefined) {
		next.disabledPluginTools = normalizeDisabledPluginTools(partial.disabledPluginTools);
	}
	if (partial.terminalToolsEnabled !== undefined || partial.questionnaireEnabled !== undefined) {
		next.disabledAgentTools = foldLegacyIntoDisabled(next.disabledAgentTools ?? [], {
			terminalToolsEnabled: partial.terminalToolsEnabled,
			questionnaireEnabled: partial.questionnaireEnabled,
		});
	}
	{
		const legacy = deriveLegacy(next.disabledAgentTools ?? []);
		next.terminalToolsEnabled = legacy.terminalToolsEnabled;
		next.questionnaireEnabled = legacy.questionnaireEnabled;
	}

	if (partial.nativeCliInheritModel !== undefined) {
		next.nativeCliInheritModel = {
			...before.nativeCliInheritModel,
			...normalizeNativeCliInheritModel(partial.nativeCliInheritModel),
		};
	}
	if (partial.terminalBash !== undefined) next.terminalBash = partial.terminalBash;
	if (partial.terminalBashIdleMs !== undefined) {
		next.terminalBashIdleMs = Math.max(0, Math.floor(partial.terminalBashIdleMs) || 0);
	}
	if (partial.terminalBashMaxForegroundMs !== undefined) {
		next.terminalBashMaxForegroundMs = Math.max(0, Math.floor(partial.terminalBashMaxForegroundMs) || 0);
	}
	if (partial.toolWatchdogTimeoutMs !== undefined) {
		next.toolWatchdogTimeoutMs = normalizeToolWatchdogTimeoutMs(partial.toolWatchdogTimeoutMs);
	}
	if (partial.bgAutoCleanupMin !== undefined) {
		next.bgAutoCleanupMin = normalizeBgCleanupMinutes(partial.bgAutoCleanupMin);
	}
	if (partial.toolLazyLoading !== undefined) {
		next.toolLazyLoading = partial.toolLazyLoading === true;
	}
	if (partial.keepRecentMessages !== undefined) {
		next.keepRecentMessages = normalizeKeepRecentMessages(partial.keepRecentMessages);
	}
	if (partial.skillsFullText !== undefined) next.skillsFullText = normalizeSkillList(partial.skillsFullText);
	if (partial.skillsCatalogMaxDesc !== undefined) {
		next.skillsCatalogMaxDesc = normalizeSkillsCatalogMaxDesc(partial.skillsCatalogMaxDesc);
	}
	if (partial.skillsCatalogBudget !== undefined) {
		next.skillsCatalogBudget = normalizeSkillsCatalogBudget(partial.skillsCatalogBudget);
	}
	if (partial.skillsMaxFileBytes !== undefined) {
		next.skillsMaxFileBytes = normalizeSkillsMaxFileBytes(partial.skillsMaxFileBytes);
	}
	if (partial.skillsFullTextMaxBytes !== undefined) {
		next.skillsFullTextMaxBytes = normalizeSkillsFullTextMaxBytes(partial.skillsFullTextMaxBytes);
	}

	if (partial.visionBridgeModel !== undefined) {
		next.visionBridgeModel = partial.visionBridgeModel ?? null;
	}
	if (partial.subagentDefaultModel !== undefined) {
		const m = partial.subagentDefaultModel?.trim() ?? "";
		next.subagentDefaultModel = m ? m : null;
	}
	if (partial.subagentMaxDepth !== undefined) {
		const n = Math.floor(Number(partial.subagentMaxDepth));
		next.subagentMaxDepth = Number.isFinite(n) && n > 0 ? n : 0;
	}
	if (partial.subagentAutoWakeMaxTurns !== undefined) {
		next.subagentAutoWakeMaxTurns = normalizeSubagentAutoWakeMaxTurns(partial.subagentAutoWakeMaxTurns);
	}

	Object.assign(next, mergeQuickAskSettings(before, partial));
	Object.assign(next, mergeBotDraftSettings(before, partial));

	if (partial.questionPresentation !== undefined) {
		if (!["queue", "all", "manual"].includes(partial.questionPresentation)) {
			throw new Error("Invalid questionnaire presentation");
		}
		next.questionPresentation = partial.questionPresentation;
	}
	if (partial.toolApprovalPresentation !== undefined) {
		if (!["queue", "all", "manual"].includes(partial.toolApprovalPresentation)) {
			throw new Error("Invalid tool approval presentation");
		}
		next.toolApprovalPresentation = partial.toolApprovalPresentation;
	}
	if (partial.questionTimeoutSeconds !== undefined) {
		const seconds = partial.questionTimeoutSeconds;
		if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 86400) {
			throw new Error("Question timeout must be 0–86400 seconds");
		}
		next.questionTimeoutSeconds = seconds;
	}
	for (const key of ["steeringMode", "followUpMode"] as const) {
		const mode = partial[key];
		if (mode === undefined) continue;
		if (mode !== "all" && mode !== "one-at-a-time") throw new Error(`Invalid ${key}`);
		next[key] = mode;
	}
	if (partial.retryMaxAttempts !== undefined) {
		next.retryMaxAttempts = normalizeRetryMaxAttempts(partial.retryMaxAttempts);
	}
	if (partial.autoCompactionInstructions !== undefined) {
		next.autoCompactionInstructions = normalizeAutoCompactionInstructions(partial.autoCompactionInstructions);
	}
	if (partial.softCapTokens !== undefined) {
		next.softCapTokens = normalizeSoftCapTokens(partial.softCapTokens);
	}
	if (partial.softCapByModel !== undefined) {
		next.softCapByModel = normalizeSoftCapByModel(partial.softCapByModel);
	}
	if (partial.quickPhrases !== undefined) {
		const seen = new Set<string>();
		next.quickPhrases = (Array.isArray(partial.quickPhrases) ? partial.quickPhrases : [])
			.map((p) => String(p).trim().slice(0, 200))
			.filter((p) => p && !seen.has(p) && (seen.add(p), true))
			.slice(0, 30);
	}

	const patch: Partial<ClientSettings> = {};
	for (const key of Object.keys(partial) as (keyof ClientSettings)[]) {
		if (key in next && partial[key as keyof typeof partial] !== undefined) {
			Object.assign(patch, { [key]: next[key] });
		}
	}
	if (partial.toolBridge !== undefined) patch.toolBridgeByEngine = next.toolBridgeByEngine;
	if (
		partial.disabledAgentTools !== undefined ||
		partial.terminalToolsEnabled !== undefined ||
		partial.questionnaireEnabled !== undefined
	) {
		patch.disabledAgentTools = next.disabledAgentTools;
		Object.assign(patch, deriveLegacy(next.disabledAgentTools ?? []));
	}

	const saved = options?.save ? options.save(patch) : stateStore.saveSettings(clientId, patch);
	const after = saved ?? next;
	const changed = (...keys: (keyof ClientSettings)[]) =>
		keys.some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));

	return { before, after, patch, changed };
}
