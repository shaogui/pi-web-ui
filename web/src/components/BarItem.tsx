import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import {
	FiActivity,
	FiBox,
	FiCommand,
	FiEye,
	FiFeather,
	FiFolder,
	FiFolderPlus,
	FiGitBranch,
	FiGithub,
	FiLayers,
	FiMenu,
	FiMessageSquare,
	FiPlus,
	FiSearch,
	FiSettings,
	FiTerminal,
} from "react-icons/fi";
import {
	LuFlaskConical,
	LuFolderTree,
	LuFolders,
	LuMessageSquareDashed,
	LuMonitorSmartphone,
	LuWorkflow,
} from "react-icons/lu";
import { BROWSER_PAGE_TOOL_NAME } from "../../../server/tool-manager.js";
import { appSend, useAppGlobals } from "../app-globals";
import { useBgTasks } from "../bg-task-state";
import { focusComposer } from "../composer-bridge";
import { isDesktopShell } from "../desktop";
import { openBarItemContextMenu } from "../features/bar/bar-context-menu";
import { resolvePluginBarButton } from "../features/bar/bar-plugin-button";
import { BarLanguageMenu, BarThemeMenu, BarUpdateChip } from "../features/bar/BarMenus";
import {
	BarCacheItem,
	BarConnItem,
	BarCostItem,
	BarCtxItem,
	BarDelegateItem,
	BarHostMetricsItem,
	BarMsgCountItem,
	BarWorkingItem,
} from "../features/bar/BarStatusItems";
import type { BarButtonDescriptor, BarHostProps, BarItemProps, BarItemTheme, ViewName } from "../features/bar/types";
import { useT } from "../i18n";
import { saveQuietModeSettings, useQuietMode } from "../quiet-mode";
import { resolveProjectDisplayName } from "../title-settings";
import { BrandDeviceMenu } from "./BrandDeviceMenu";
import { BrowserControl } from "./BrowserControl";
import { EnginePicker } from "./EnginePicker";

export type { BarHostProps, BarItemProps, BarItemTheme, ViewName };

export function BarItem({
	entry,
	bar,
	chat,
	view,
	termOpen,
	gitOpen,
	worktreesOpen,
	plugins,
	onViewChange,
	onOpenPanel,
	onOpenSettings,
	onOpenGlobalSearch,
	onOpenBgTasks,
	onOpenProjectPicker,
	onOpenPluginMenu,
	isPluginMenuOpen,
	isProjectPickerOpen,
	onUiAction,
	uiContextEntries,
	dropdownProps,
	zenMode,
	onToggleZenMode,
	onOpenSandboxModal,
	onCreateCli,
}: BarItemProps) {
	const t = useT();
	const { tabs } = useAppGlobals();
	const quietMode = useQuietMode();
	const bgTasks = useBgTasks(chat.state?.messages, chat.state?.conversationId);
	const layout = chat.settings?.uiLayout;
	const state = chat.state;

	const cwdClickTimerRef = useRef<number | null>(null);
	useEffect(() => {
		return () => {
			if (cwdClickTimerRef.current !== null) {
				window.clearTimeout(cwdClickTimerRef.current);
			}
		};
	}, []);

	const handleContextMenu = (event: ReactMouseEvent) => {
		openBarItemContextMenu({ event, entry, bar, layout, uiContextEntries, t });
	};

	const id = entry.id;
	const custom = entry.labelExplicit ? entry.label : "";
	const named = (fallback: string) => custom || fallback;
	const withName = (value: string) => (custom ? `${custom} ${value}` : value);

	if (entry.kind === "select" && entry.options?.length) {
		const val = entry.options.some((o) => o.value === entry.value) ? (entry.value as string) : entry.options[0]!.value;
		return (
			<select
				className="bar-item bar-item-select"
				title={entry.hint ?? entry.label}
				data-tip={entry.hint ?? entry.label}
				aria-label={entry.label}
				value={val}
				onChange={(e) => onUiAction?.(entry, e.target.value)}
				onContextMenu={handleContextMenu}
				data-bar-item={id}
			>
				{entry.options.map((o) => (
					<option key={o.value} value={o.value}>
						{o.label}
					</option>
				))}
			</select>
		);
	}

	if (id === "host:brand") {
		return <BrandDeviceMenu label={named("pi-web-ui")} barItem onContextMenu={handleContextMenu} />;
	}
	if (id === "host:conn") {
		return <BarConnItem id={id} chat={chat} custom={custom} withName={withName} onContextMenu={handleContextMenu} />;
	}
	if (id === "host:engine") {
		return (
			<span
				onContextMenu={handleContextMenu}
				data-bar-item={id}
				className="bar-item-engine-wrap"
				style={{ display: "inline-flex", alignItems: "center" }}
			>
				<EnginePicker
					direction={bar === "bottom" ? "up" : bar === "left" ? "right" : bar === "right" ? "left" : "down"}
					align={entry.align === "end" || bar === "right" ? "right" : "left"}
					caret={false}
					bar={bar}
					portal={true}
					label={entry.labelExplicit ? entry.label : undefined}
				/>
			</span>
		);
	}
	if (id === "host:ctx") {
		return <BarCtxItem bar={bar} chat={chat} custom={custom} onContextMenu={handleContextMenu} />;
	}
	if (id === "host:cache") {
		return <BarCacheItem id={id} chat={chat} custom={custom} onContextMenu={handleContextMenu} />;
	}
	if (id === "host:cost") {
		return (
			<BarCostItem
				id={id}
				entry={entry}
				chat={chat}
				custom={custom}
				onUiAction={onUiAction}
				onContextMenu={handleContextMenu}
			/>
		);
	}
	if (id === "host:msg-count") {
		return (
			<BarMsgCountItem id={id} chat={chat} custom={custom} withName={withName} onContextMenu={handleContextMenu} />
		);
	}
	if (id === "host:working") {
		return <BarWorkingItem id={id} chat={chat} named={named} onContextMenu={handleContextMenu} />;
	}
	if (id === "host:status-delegate") {
		return <BarDelegateItem id={id} chat={chat} named={named} onContextMenu={handleContextMenu} />;
	}
	if (id === "host:host-metrics") {
		return <BarHostMetricsItem id={id} chat={chat} withName={withName} onContextMenu={handleContextMenu} />;
	}
	if (id === "host:browser") {
		if (!isDesktopShell() && chat.settings?.disabledAgentTools?.includes(BROWSER_PAGE_TOOL_NAME)) return null;
		return (
			<span className="bar-item-wrap" onContextMenu={handleContextMenu} data-bar-item={id}>
				<BrowserControl />
			</span>
		);
	}

	const dropdownDirection: "down" | "up" | "left" | "right" =
		bar === "bottom" ? "up" : bar === "left" ? "right" : bar === "right" ? "left" : "down";

	if (id === "host:language") {
		return (
			<BarLanguageMenu
				id={id}
				bar={bar}
				direction={dropdownDirection}
				named={named}
				withName={withName}
				onContextMenu={handleContextMenu}
				dropdownProps={dropdownProps}
			/>
		);
	}
	if (id === "host:theme") {
		return (
			<BarThemeMenu
				id={id}
				bar={bar}
				direction={dropdownDirection}
				named={named}
				withName={withName}
				onContextMenu={handleContextMenu}
				dropdownProps={dropdownProps}
			/>
		);
	}
	if (id === "host:update") {
		return (
			<BarUpdateChip
				id={id}
				chat={chat}
				named={named}
				withName={withName}
				onContextMenu={handleContextMenu}
				dropdownProps={dropdownProps}
			/>
		);
	}

	let iconNode: ReactNode = null;
	let labelText = entry.label;
	let badgeNode: ReactNode = null;
	let isActive = false;
	let isTab = false;
	let extraClasses = "";
	let tipOverride: string | undefined = undefined;
	let onClick: BarButtonDescriptor["onClick"] = undefined;
	let onDoubleClick: BarButtonDescriptor["onDoubleClick"] = undefined;

	switch (id) {
		case "host:chat":
			if (!view || view === "chat" || view === "native-cli" || view === "terminal" || view === "git") return null;
			iconNode = <FiMessageSquare className="bar-item-icon" />;
			labelText = named(t("chat"));
			isTab = true;
			onClick = () => onViewChange?.("chat");
			break;
		case "host:native-cli":
			return null;
		case "host:terminal":
			iconNode = <FiTerminal className="bar-item-icon" />;
			labelText = named(t("terminal"));
			isActive = termOpen ?? view === "terminal";
			isTab = true;
			onClick = () => onViewChange?.("terminal");
			break;
		case "host:worktrees": {
			const worktree = chat.state?.worktree;
			if (!worktree) return null;
			const paths = new Set(worktree.linkedWorktrees.map((row) => row.path));
			if (worktree.isLinkedWorktree) paths.add(worktree.currentPath);
			iconNode = <LuFolders className="bar-item-icon" />;
			labelText = named(t("worktreeViewTitle"));
			extraClasses = "chip worktree-entry";
			isActive = view === "worktrees" || worktreesOpen === true;
			isTab = true;
			tipOverride = t("worktreeEntryTip", { count: paths.size });
			badgeNode = (
				<>
					<span className="worktree-count bar-item-badge">{paths.size}</span>
					{worktree.linkedWorktrees.some((row) => row.isDirty) && (
						<span className="worktree-dirty-dot" aria-label={t("worktreeHasChanges")} />
					)}
				</>
			);
			onClick = () => onViewChange?.("worktrees");
			break;
		}
		case "host:git":
			iconNode = <FiGitBranch className="bar-item-icon" />;
			labelText = named(t("scmTab"));
			isActive = gitOpen ?? view === "git";
			isTab = true;
			onClick = () => onViewChange?.("git");
			break;
		case "host:canvas":
			iconNode = <LuWorkflow className="bar-item-icon" />;
			labelText = named(t("canvasTab"));
			isActive = view === "canvas";
			isTab = true;
			onClick = () => onViewChange?.("canvas");
			break;
		case "host:new-chat":
			iconNode = <FiPlus className="bar-item-icon" />;
			labelText = named(t("newChat"));
			extraClasses = "chip newchat";
			onClick = () => {
				onViewChange?.("chat");
				appSend({ type: "new_chat" });
				focusComposer();
			};
			break;
		case "host:new-cli":
			if (!onCreateCli || (tabs && !tabs.includes("terminal"))) return null;
			iconNode = <FiCommand className="bar-item-icon" />;
			labelText = named(t("nativeCli"));
			extraClasses = "chip native-cli-inline-button";
			tipOverride = t("nativeCliCreate");
			onClick = () => onCreateCli();
			break;
		case "host:new-ephemeral-chat":
			iconNode = <LuMessageSquareDashed className="bar-item-icon" />;
			labelText = named(t("newChatEphemeral"));
			extraClasses = "chip newchat ephemeral-chat-btn";
			onClick = () => {
				onViewChange?.("chat");
				appSend({ type: "new_chat", ephemeral: true });
				focusComposer();
			};
			break;
		case "host:new-sandbox":
			iconNode = <LuFlaskConical className="bar-item-icon" />;
			labelText = named(t("newSandbox"));
			extraClasses = "chip newchat sandbox-chip";
			onClick = () => onOpenSandboxModal?.();
			break;
		case "host:history":
			if (view && view !== "chat") return null;
			iconNode = <FiMenu className="bar-item-icon" />;
			labelText = named(t("openHistory"));
			extraClasses = "panel-toggle";
			onClick = () => onOpenPanel?.("left");
			break;
		case "host:files":
			if (view && view !== "chat") return null;
			iconNode = <LuFolderTree className="bar-item-icon" />;
			labelText = named(t("openFiles"));
			extraClasses = "panel-toggle has-label";
			onClick = () => onOpenPanel?.("right");
			break;
		case "host:open-project":
			iconNode = <FiFolderPlus className="bar-item-icon" />;
			labelText = named(t("openProject"));
			extraClasses = "chip open-project";
			isActive = Boolean(isProjectPickerOpen);
			onClick = () => onOpenProjectPicker?.();
			break;
		case "host:search":
			iconNode = <FiSearch className="bar-item-icon" />;
			labelText = named(t("searchGlobal"));
			extraClasses = "chip";
			onClick = () => onOpenGlobalSearch?.();
			break;
		case "host:tasks": {
			iconNode = <FiLayers className="bar-item-icon" />;
			labelText = named(t("bgTasks"));
			extraClasses = "chip bg-task-chip";
			// 徽标 = 面板里能看到的条目数：常驻服务 + 运行中的插件任务 + 未清除的终态任务。
			// 终态要用户显式清除才消失（与插件终端的 `/bg-clear` 同语义）。
			const bgTaskBadge = chat.bgServers.length + bgTasks.counts.running + bgTasks.counts.finished;
			if (bgTaskBadge > 0) {
				badgeNode = <span className="bg-task-badge bar-item-badge">{bgTaskBadge}</span>;
			}
			onClick = () => onOpenBgTasks?.();
			break;
		}
		case "host:zen-mode":
			iconNode = <FiFeather className="bar-item-icon" />;
			labelText = named(t("zenMode"));
			extraClasses = "chip chip-zen";
			isActive = Boolean(zenMode);
			tipOverride = t("zenModeTip");
			onClick = () => onToggleZenMode?.();
			break;
		case "host:quiet-mode":
			iconNode = <FiEye className="bar-item-icon" />;
			labelText = named(t("quietMode"));
			extraClasses = "chip";
			isActive = quietMode.enabled;
			tipOverride = t("quietMode");
			onClick = () => saveQuietModeSettings({ ...quietMode, enabled: !quietMode.enabled });
			break;
		case "host:device-center":
			iconNode = <LuMonitorSmartphone className="bar-item-icon" />;
			labelText = named(t("deviceCenter"));
			extraClasses = "chip";
			tipOverride = t("deviceCenterTip");
			isTab = true;
			isActive = view === "devices";
			onClick = () => onViewChange?.("devices");
			break;
		case "host:settings":
			iconNode = <FiSettings className="bar-item-icon" />;
			labelText = named(t("settings"));
			extraClasses = "chip";
			onClick = () => onOpenSettings?.();
			break;
		case "host:plugins":
			iconNode = <FiBox className="bar-item-icon" />;
			labelText = named(t("pluginMenuTitle"));
			extraClasses = "chip";
			onClick = (e) => {
				if (onOpenPluginMenu) onOpenPluginMenu(e.currentTarget);
				else onOpenSettings?.("plugins");
			};
			break;
		case "host:github":
			iconNode = <FiGithub className="bar-item-icon" />;
			labelText = named("GitHub");
			extraClasses = "chip github";
			onClick = () => window.open("https://github.com/xing-shuyin/keel", "_blank", "noreferrer,noopener");
			break;
		case "host:cwd":
			iconNode = <FiFolder className="bar-item-icon" />;
			labelText = withName(
				state?.cwd ? resolveProjectDisplayName(state.cwd, chat.projects) || state.cwd : t("openProject"),
			);
			extraClasses = "status-item status-cwd";
			isActive = Boolean(isProjectPickerOpen);
			onClick = () => {
				if (cwdClickTimerRef.current !== null) {
					window.clearTimeout(cwdClickTimerRef.current);
					cwdClickTimerRef.current = null;
				}
				cwdClickTimerRef.current = window.setTimeout(() => {
					onOpenProjectPicker?.();
					cwdClickTimerRef.current = null;
				}, 220);
			};
			onDoubleClick = (e) => {
				e.preventDefault();
				e.stopPropagation();
				if (cwdClickTimerRef.current !== null) {
					window.clearTimeout(cwdClickTimerRef.current);
					cwdClickTimerRef.current = null;
				}
				appSend({ type: "new_chat" });
				focusComposer();
			};
			break;
		case "host:plugin-status":
			if (chat.statuses.length === 0) return null;
			iconNode = <FiActivity className="bar-item-icon" />;
			labelText = withName(chat.statuses.map((st) => st.text).join(" · "));
			extraClasses = "status-item ext-status";
			break;
		default: {
			const desc = resolvePluginBarButton({ entry, bar, chat, view, plugins, onViewChange, onUiAction });
			iconNode = desc.iconNode;
			labelText = desc.labelText;
			badgeNode = desc.badgeNode;
			isActive = desc.isActive;
			isTab = desc.isTab;
			extraClasses = desc.extraClasses;
			tipOverride = desc.tipOverride;
			onClick = desc.onClick;
			break;
		}
	}

	const tip = tipOverride ?? entry.hint ?? labelText;
	const tabClass = isTab ? `tb-tab${isActive ? " active" : ""}` : "";
	const combinedClass = ["bar-item", tabClass, extraClasses, isActive && !isTab ? "active" : ""]
		.filter(Boolean)
		.join(" ");

	return (
		<button
			type="button"
			role={isTab ? "tab" : undefined}
			aria-selected={isTab ? isActive : undefined}
			aria-haspopup={id === "host:plugins" ? "menu" : undefined}
			aria-expanded={id === "host:plugins" ? Boolean(isPluginMenuOpen) : undefined}
			className={combinedClass}
			title={tip}
			data-tip={tip}
			aria-label={labelText}
			onClick={onClick}
			onDoubleClick={onDoubleClick}
			onContextMenu={handleContextMenu}
			data-bar-item={id}
		>
			{iconNode}
			{!(
				(id === "host:worktrees" && bar === "top" && !entry.labelExplicit) ||
				(id === "host:github" && bar === "bottom" && !entry.labelExplicit)
			) && <span className="bar-item-text">{labelText}</span>}
			{badgeNode}
		</button>
	);
}
