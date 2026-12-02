import { useEffect, useMemo, useRef } from "react";
import { presetText } from "../components/DshPresetBar";
import { useT } from "../i18n";
import { useChatDecorations } from "../plugin-decorations";
import { buildUiSlots, withPluginViewItems, type UiDiagnostic } from "../ui-slots";
import type { ChatState } from "../use-chat";

/** 计算启用插件、UI 插槽分发、预设名称与插槽诊断日志。 */
export function useAppUiSlots(chat: ChatState, locale: string) {
	const t = useT();

	const enabledPlugins = useMemo(
		() => chat.plugins.filter((p) => !chat.settings?.disabledPlugins?.includes(p.id)),
		[chat.plugins, chat.settings?.disabledPlugins],
	);
	useChatDecorations(enabledPlugins);

	const [uiSlots, uiDiagnostics] = useMemo(() => {
		const diagnostics: UiDiagnostic[] = [];
		const slots = buildUiSlots(withPluginViewItems(chat.plugins), {
			locale,
			t: (key: string) => t(key as Parameters<typeof t>[0]),
			disabledPlugins: chat.settings?.disabledPlugins ?? [],
			layout: chat.settings?.uiLayout,
			diagnostics,
		});
		return [slots, diagnostics] as const;
	}, [chat.plugins, chat.settings?.disabledPlugins, chat.settings?.uiLayout, locale, t]);

	const lastUiDiagFingerprintRef = useRef("");
	useEffect(() => {
		const fp = uiDiagnostics.map((d) => `${d.level}:${d.pluginId ?? ""}:${d.entryId ?? ""}:${d.message}`).join("\n");
		if (fp === lastUiDiagFingerprintRef.current) return;
		lastUiDiagFingerprintRef.current = fp;
		for (const d of uiDiagnostics) {
			const prefix = `[ui-slot] ${d.pluginId ? `[${d.pluginId}] ` : ""}`;
			if (d.level === "error") console.error(`${prefix}${d.message}`);
			else if (d.level === "warn") console.warn(`${prefix}${d.message}`);
			else console.debug(`${prefix}${d.message}`);
		}
	}, [uiDiagnostics]);

	const uiPrimary = useMemo(() => uiSlots["topbar.primary"].filter((e) => !e.hidden), [uiSlots]);
	const uiOverflow = useMemo(
		() => [...uiSlots["topbar.primary"].filter((e) => e.hidden), ...uiSlots["topbar.overflow"]],
		[uiSlots],
	);
	const uiLeftSessions = useMemo(() => uiSlots["leftpanel.sessions"].filter((e) => !e.hidden), [uiSlots]);
	const uiLeftProjectsActions = useMemo(
		() => uiSlots["leftpanel.projects.actions"].filter((e) => !e.hidden),
		[uiSlots],
	);
	const uiLeftProject = useMemo(() => uiSlots["leftpanel.project"].filter((e) => !e.hidden), [uiSlots]);
	const uiLeftRunningActions = useMemo(() => uiSlots["leftpanel.running.actions"].filter((e) => !e.hidden), [uiSlots]);
	const uiLeftHistoryActions = useMemo(() => uiSlots["leftpanel.history.actions"].filter((e) => !e.hidden), [uiSlots]);
	const uiLeftSections = uiSlots["leftpanel.sections"];
	const uiLeftRunning = useMemo(() => uiSlots["leftpanel.running"].filter((e) => !e.hidden), [uiSlots]);
	const uiLeftHistory = useMemo(() => uiSlots["leftpanel.history"].filter((e) => !e.hidden), [uiSlots]);
	const uiTerminalToolbar = useMemo(() => uiSlots["terminal.toolbar"].filter((e) => !e.hidden), [uiSlots]);
	const uiScmToolbar = useMemo(() => uiSlots["scm.toolbar"].filter((e) => !e.hidden), [uiSlots]);
	const uiGoalbarActions = useMemo(() => uiSlots["goalbar.actions"].filter((e) => !e.hidden), [uiSlots]);
	const uiChatHeader = useMemo(() => uiSlots["chat.header"].filter((e) => !e.hidden), [uiSlots]);
	const uiChatEmpty = useMemo(() => uiSlots["chat.empty"].filter((e) => !e.hidden), [uiSlots]);
	const uiFilePreviewToolbar = useMemo(() => uiSlots["file.preview.toolbar"].filter((e) => !e.hidden), [uiSlots]);
	const presetNames = useMemo(
		() => Object.fromEntries((chat.dshPresets?.presets ?? []).map((p) => [p.id, presetText(p, locale, t).name])),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[chat.dshPresets, locale],
	);
	const uiNoticeActions = useMemo(() => uiSlots["notice.actions"].filter((e) => !e.hidden), [uiSlots]);
	const uiSidebarLeft = useMemo(() => uiSlots["sidebar.left"] ?? [], [uiSlots]);
	const uiSidebarRight = useMemo(() => uiSlots["sidebar.right"] ?? [], [uiSlots]);

	return {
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
	};
}
