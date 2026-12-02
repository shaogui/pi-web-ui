import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useRef,
	useState,
	type ComponentProps,
	type Dispatch,
	type ReactNode,
	type SetStateAction,
} from "react";
import type { BarHostProps, ViewName } from "../components/BarItem";
import type { BottomDockTab } from "../components/BottomDock";
import { PluginPage } from "../components/PluginPage";
import type { TopBar } from "../components/TopBar";
import { focusComposer } from "../composer-bridge";
import { useT } from "../i18n";
import { requestNativeCliChat } from "../new-chat-request";
import { useEscapeKey } from "../shortcut-stack";
import { matchTerminalShortcut, saveTerminalDockPrefs, useTerminalDock, type TerminalDockSide } from "../terminal-dock";
import { cycleTerminalTab, groupTerminalTabs, orderTerminalTabs, terminalTabKey } from "../terminal-tabs";
import type { ClientMessage, CommandDef, NativeCliConfig, UiPluginInfo } from "../types";
import type { buildUiSlots, UiSlotEntry } from "../ui-slots";
import type { ChatState, Notice, useChat } from "../use-chat";
import { randomUuid } from "../uuid";
import { BOTTOM_TAB_TERMINAL, RIGHT_TAB_SCM, savePanelCollapsed, SCM_DOCK_MIN_W } from "./panel-utils";
import type { usePluginHostBridge } from "./use-plugin-host-bridge";

const TerminalPanel = lazy(() => import("../components/TerminalPanel").then((m) => ({ default: m.TerminalPanel })));
const ScmPanel = lazy(() => import("../components/SCMPanel").then((m) => ({ default: m.ScmPanel })));

/** 管理视图切换、终端/Git 抽屉、Zen 模式、全局快捷键、底部/右栏动态标签以及 Native CLI 创建。 */
export function useWorkspaceNavigation({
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
}: {
	chat: ChatState;
	terminal: ReturnType<typeof useChat>["terminal"];
	send: (msg: ClientMessage) => boolean;
	pushNotice: (level: Notice["level"], text: string) => void;
	cwd: string;
	sharedReadOnly: boolean;
	view: ViewName;
	setView: Dispatch<SetStateAction<ViewName>>;
	/** 工作树是浮层不是视图：开关只管窗口在不在，`view` 保持 chat。 */
	worktreeOpen: boolean;
	setWorktreeOpen: Dispatch<SetStateAction<boolean>>;
	isMobile: boolean;
	drawer: "left" | "right" | null;
	setDrawer: Dispatch<SetStateAction<"left" | "right" | null>>;
	termDrawerOpen: boolean;
	setTermDrawerOpen: Dispatch<SetStateAction<boolean>>;
	gitDrawerOpen: boolean;
	termCollapsed: boolean;
	setTermCollapsed: Dispatch<SetStateAction<boolean>>;
	setBottomTab: (id: string) => void;
	rightCollapsed: boolean;
	setRightCollapsed: Dispatch<SetStateAction<boolean>>;
	setRightTab: Dispatch<SetStateAction<string>>;
	setRightWidth: Dispatch<SetStateAction<number>>;
	enabledPlugins: UiPluginInfo[];
	uiSlots: ReturnType<typeof buildUiSlots>;
	uiTerminalToolbar: UiSlotEntry[];
	uiScmToolbar: UiSlotEntry[];
	onUiAction: ReturnType<typeof usePluginHostBridge>["onUiAction"];
	setGlobalSearchOpen: Dispatch<SetStateAction<boolean>>;
	setSettingsInitialSection: Dispatch<SetStateAction<"plugins" | undefined>>;
	setSettingsOpen: Dispatch<SetStateAction<boolean>>;
	setBgTasksOpen: Dispatch<SetStateAction<boolean>>;
	openSandboxCreateModal: () => void;
	openProjectPicker: () => void;
	projectPickerOpen: boolean;
	nativeCliCreateCwd: string | null;
	setNativeCliCreateCwd: Dispatch<SetStateAction<string | null>>;
	nativeCliCreating: boolean;
	setNativeCliCreating: Dispatch<SetStateAction<boolean>>;
	theme: ComponentProps<typeof TopBar>["theme"];
	themes: ComponentProps<typeof TopBar>["themes"];
	switchTheme: ComponentProps<typeof TopBar>["onThemeChange"];
	reloadThemes: ComponentProps<typeof TopBar>["reloadThemes"];
	setThemeMarketOpen: Dispatch<SetStateAction<boolean>>;
}) {
	const t = useT();
	const terminalOpenRequested = useRef(false);
	const terminalDock = useTerminalDock();

	const shellTerminalCount = chat.terminals.filter(
		(item) =>
			!item.nativeCli &&
			((item.ownerKind ?? "client") === "client" ||
				item.conversationId === (chat.activeConversationId || chat.state?.conversationId || "")),
	).length;

	const createShell = useCallback(
		(force = false) => {
			if (!chat.ready || sharedReadOnly || (!force && shellTerminalCount !== 0)) return null;
			const id = randomUuid();
			const conversationId = chat.activeConversationId || chat.state?.conversationId || "";
			terminal.create({
				id,
				conversationId,
				title: t("terminalTitle", { n: shellTerminalCount + 1 }),
				cwd: chat.state?.cwd ?? "",
				cols: 80,
				rows: 24,
				running: true,
				exitCode: null,
			});
			const key = terminalTabKey({ id, ownerKind: "client", conversationId });
			saveTerminalDockPrefs({ activeTerminal: key });
			terminal.select(id);
			return key;
		},
		[
			chat.activeConversationId,
			chat.ready,
			chat.state?.conversationId,
			chat.state?.cwd,
			sharedReadOnly,
			shellTerminalCount,
			t,
			terminal,
		],
	);

	useEffect(() => {
		if (!terminalOpenRequested.current) return;
		if (view !== "terminal" || shellTerminalCount !== 0) {
			terminalOpenRequested.current = false;
			return;
		}
		if (createShell()) terminalOpenRequested.current = false;
	}, [shellTerminalCount, createShell, view]);

	useEffect(() => {
		const onPluginRunCommand = (e: Event) => {
			const detail = (e as CustomEvent<{ title?: string; command?: string }>).detail;
			const title = detail?.title || t("pluginCommandFallback");
			const command = detail?.command;
			if (!command || !chat.ready || sharedReadOnly) return;
			const def: CommandDef = { name: title, command, cwd: "${pwd}" };
			const existing = chat.terminals.find((tm) => tm.title === title);
			const conversationId = chat.activeConversationId || chat.state?.conversationId || "";
			let targetId: string;
			let targetKey: string;
			if (existing) {
				terminal.restart(existing.id);
				send({
					type: "run_command",
					terminalId: existing.id,
					conversationId: existing.conversationId,
					command: def,
					cols: 80,
					rows: 24,
				});
				targetId = existing.id;
				targetKey = terminalTabKey(existing);
			} else {
				targetId = randomUuid();
				terminal.create({
					id: targetId,
					conversationId,
					title,
					cwd: chat.state?.cwd ?? "",
					cols: 80,
					rows: 24,
					running: true,
					exitCode: null,
					command: def,
				});
				targetKey = terminalTabKey({ id: targetId, ownerKind: "client", conversationId });
			}
			terminal.select(targetId);
			saveTerminalDockPrefs({ activeTerminal: targetKey });
			setTermDrawerOpen(true);
			setTermCollapsed(false);
			setBottomTab(BOTTOM_TAB_TERMINAL);
			setView("terminal");
		};
		window.addEventListener("pi-web-ui:plugin-run-command", onPluginRunCommand);
		window.addEventListener("pi-web-ui:run-command", onPluginRunCommand);
		const onSwitchConversation = (e: Event) => {
			const id = (e as CustomEvent<string>).detail;
			if (typeof id === "string" && id) {
				setView((prev) => (prev !== "chat" ? "chat" : prev));
				send({ type: "switch_conversation", id });
				focusComposer();
			}
		};
		window.addEventListener("pi-web-ui:switch-conversation", onSwitchConversation);
		return () => {
			window.removeEventListener("pi-web-ui:plugin-run-command", onPluginRunCommand);
			window.removeEventListener("pi-web-ui:run-command", onPluginRunCommand);
			window.removeEventListener("pi-web-ui:switch-conversation", onSwitchConversation);
		};
	}, [chat, terminal, send, sharedReadOnly, setTermDrawerOpen, setTermCollapsed, setBottomTab, setView, t]);

	const showTerminalDrawer = useCallback(() => {
		if (sharedReadOnly) return;
		setTermDrawerOpen(true);
		setTermCollapsed(false);
		setBottomTab(BOTTOM_TAB_TERMINAL);
		setView("terminal");
		setDrawer(null);
	}, [sharedReadOnly, setTermDrawerOpen, setTermCollapsed, setBottomTab, setView, setDrawer]);

	const openTerminalDrawer = useCallback(() => {
		terminalOpenRequested.current = shellTerminalCount === 0;
		if (createShell()) terminalOpenRequested.current = false;
		showTerminalDrawer();
	}, [shellTerminalCount, createShell, showTerminalDrawer]);

	const openGitDrawer = useCallback(() => {
		if (isMobile) setDrawer("right");
		setRightTab(RIGHT_TAB_SCM);
		setRightCollapsed(false);
		savePanelCollapsed("right", false);
		setRightWidth((w) => (w < SCM_DOCK_MIN_W ? SCM_DOCK_MIN_W : w));
		window.dispatchEvent(new CustomEvent("pi:select-slot-tab", { detail: { group: "rightpanel", id: RIGHT_TAB_SCM } }));
		setView("git");
		setDrawer(null);
	}, [isMobile, setDrawer, setRightTab, setRightCollapsed, setRightWidth, setView]);

	const closeDrawer = useCallback(
		(which: "terminal" | "git") => {
			if (which === "terminal") setTermDrawerOpen(false);
			else {
				setRightCollapsed(true);
				savePanelCollapsed("right", true);
			}
			setView((prev) => {
				if (which === "terminal" && prev === "terminal") return gitDrawerOpen ? "git" : "chat";
				if (which === "git" && prev === "git") return termDrawerOpen ? "terminal" : "chat";
				return prev;
			});
		},
		[termDrawerOpen, gitDrawerOpen, setTermDrawerOpen, setRightCollapsed, setView],
	);

	const handleViewChange = useCallback(
		(v: ViewName, opts?: { skipAutoCreate?: boolean }) => {
			if (sharedReadOnly && v !== "chat" && v !== "devices") {
				pushNotice("info", "This conversation is open in read-only mode.");
				return;
			}
			if (v === "native-cli") {
				setNativeCliCreateCwd(cwd);
				return;
			}
			// 工作树只开浮层（再点一次同一个入口就关），不动 view / 抽屉。
			if (v === "worktrees") {
				setWorktreeOpen((prev) => !prev);
				setDrawer(null);
				return;
			}
			if (v === "terminal" || v === "git") {
				const alreadyOpen = v === "terminal" ? termDrawerOpen : gitDrawerOpen;
				const keepOpen = v === "terminal" && opts?.skipAutoCreate;
				if (alreadyOpen && !keepOpen) {
					closeDrawer(v);
					setDrawer(null);
					return;
				}
				if (v === "terminal") {
					if (opts?.skipAutoCreate) {
						terminalOpenRequested.current = false;
						setTermDrawerOpen(true);
						setTermCollapsed(false);
						setBottomTab(BOTTOM_TAB_TERMINAL);
						setView("terminal");
					} else {
						openTerminalDrawer();
					}
					setDrawer(null);
				} else {
					openGitDrawer();
					setDrawer(isMobile ? "right" : null);
				}
				return;
			}
			if (v === "chat") {
				if (isMobile || terminalDock.side === "bottom") setTermDrawerOpen(false);
			}
			setView(v);
			setDrawer(null);
		},
		[
			sharedReadOnly,
			pushNotice,
			cwd,
			openTerminalDrawer,
			openGitDrawer,
			termDrawerOpen,
			gitDrawerOpen,
			closeDrawer,
			isMobile,
			terminalDock.side,
			setNativeCliCreateCwd,
			setDrawer,
			setTermDrawerOpen,
			setTermCollapsed,
			setBottomTab,
			setView,
			setWorktreeOpen,
		],
	);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return;
			e.preventDefault();
			setGlobalSearchOpen((v) => !v);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [setGlobalSearchOpen]);

	const [zenMode, setZenMode] = useState<boolean>(() => {
		try {
			return localStorage.getItem("pi_zen_mode") === "1";
		} catch {
			return false;
		}
	});

	useEffect(() => {
		try {
			if (zenMode) {
				localStorage.setItem("pi_zen_mode", "1");
			} else {
				localStorage.removeItem("pi_zen_mode");
			}
		} catch {}
	}, [zenMode]);

	const toggleZenMode = useCallback(() => {
		setZenMode((prev) => {
			const next = !prev;
			if (next && view !== "chat") {
				setView("chat");
			}
			return next;
		});
	}, [view, setView]);

	useEscapeKey(() => {
		if (zenMode) {
			setZenMode(false);
			return true;
		}
		return false;
	}, zenMode);

	useEscapeKey(() => {
		if (!drawer) return false;
		setDrawer(null);
		return true;
	}, drawer !== null);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const isAltZ = e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "z";
			const isCtrlShiftF = (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f";
			if (isAltZ || isCtrlShiftF) {
				e.preventDefault();
				toggleZenMode();
				return;
			}
			const terminalShortcut = matchTerminalShortcut(e);
			if (terminalShortcut) {
				const target = e.target;
				if (
					target instanceof Element &&
					target.closest("input, textarea, [contenteditable='true'], .xterm-helper-textarea")
				)
					return;
				e.preventDefault();
				if (terminalShortcut === "toggle") {
					if (termDrawerOpen) closeDrawer("terminal");
					else openTerminalDrawer();
					return;
				}
				if (terminalShortcut === "new") {
					if (sharedReadOnly) return;
					const key = createShell(true);
					terminalOpenRequested.current = !key;
					showTerminalDrawer();
					return;
				}
				const tabs = chat.terminals.filter(
					(item) =>
						!item.nativeCli &&
						((item.ownerKind ?? "client") === "client" ||
							item.conversationId === (chat.activeConversationId || chat.state?.conversationId || "")),
				);
				const keys = groupTerminalTabs(
					orderTerminalTabs(
						tabs.map((tab) => ({ ...tab, key: terminalTabKey(tab) })),
						terminalDock.terminalTabOrder,
					),
				).map((tab) => tab.key);
				if (terminalShortcut === "previous" || terminalShortcut === "next") {
					const nextKey = cycleTerminalTab(keys, terminalDock.activeTerminal, terminalShortcut);
					const next = tabs.find((tab) => terminalTabKey(tab) === nextKey);
					if (!next) return;
					saveTerminalDockPrefs({ activeTerminal: nextKey });
					terminal.select(next.id);
					showTerminalDrawer();
					return;
				}
				const activeKey = terminalDock.activeTerminal;
				const active = tabs.find((tab) => terminalTabKey(tab) === activeKey);
				if (!active || sharedReadOnly) return;
				if (active.running && !window.confirm(t("termCloseRunningConfirm", { name: active.title }))) return;
				send({
					type: "terminal_kill",
					terminalId: active.id,
					conversationId: active.conversationId,
					ownerKind: active.ownerKind ?? "client",
				});
				terminal.close(active.id, active.ownerKind ?? "client", active.conversationId);
				const remaining = keys.filter((key) => key !== activeKey);
				const activeIndex = activeKey ? keys.indexOf(activeKey) : 0;
				const nextKey = remaining[Math.min(activeIndex, remaining.length - 1)];
				saveTerminalDockPrefs({ activeTerminal: nextKey });
				const next = tabs.find((tab) => terminalTabKey(tab) === nextKey);
				if (next) terminal.select(next.id);
				return;
			}
			const isGitToggle = (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "g";
			if (isGitToggle) {
				e.preventDefault();
				if (gitDrawerOpen) closeDrawer("git");
				else openGitDrawer();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [
		toggleZenMode,
		termDrawerOpen,
		gitDrawerOpen,
		openTerminalDrawer,
		openGitDrawer,
		closeDrawer,
		createShell,
		showTerminalDrawer,
		sharedReadOnly,
		chat.terminals,
		chat.activeConversationId,
		chat.state?.conversationId,
		terminalDock.activeTerminal,
		terminalDock.terminalTabOrder,
		terminal,
		send,
		t,
	]);

	const openNativeCliCreate = useCallback(
		(projectCwd?: string) => {
			if (sharedReadOnly) return;
			setNativeCliCreateCwd(projectCwd ?? cwd);
			setDrawer(null);
		},
		[cwd, sharedReadOnly, setNativeCliCreateCwd, setDrawer],
	);

	const bottomHostTabs: Record<string, { label: string; element: ReactNode }> = {
		"host:bottom-terminal": {
			label: t("terminal"),
			element: (
				<Suspense fallback={null}>
					<TerminalPanel
						chat={chat}
						terminal={terminal}
						uiTerminalToolbar={uiTerminalToolbar}
						onUiAction={onUiAction}
						collapsed={termCollapsed}
						onToggleCollapse={() => setTermCollapsed((v) => !v)}
						onHide={() => closeDrawer("terminal")}
						dockSide={isMobile ? "bottom" : terminalDock.side}
						onDockSideChange={(side: TerminalDockSide) => saveTerminalDockPrefs({ side })}
					/>
				</Suspense>
			),
		},
	};
	const bottomDockTabs: BottomDockTab[] = [];
	for (const entry of uiSlots["bottomdock.tabs"] ?? []) {
		if (entry.hidden || entry.kind === "divider") continue;
		if (entry.source === "host") {
			const host = bottomHostTabs[entry.id];
			if (host)
				bottomDockTabs.push({
					id: entry.id,
					label: entry.labelExplicit ? entry.label : host.label,
					element: host.element,
				});
			continue;
		}
		const plugin = enabledPlugins.find((p) => p.id === entry.source.slice("plugin:".length));
		if (!plugin) continue;
		bottomDockTabs.push({
			id: entry.id,
			label: entry.label || plugin.name,
			hint: entry.hint || entry.label || plugin.name,
			element: <PluginPage plugin={plugin} epoch={chat.pluginsEpoch} send={send} />,
		});
	}

	const scmTab = (
		<Suspense fallback={null}>
			<ScmPanel
				chat={chat}
				terminal={terminal}
				active={isMobile ? drawer === "right" : !rightCollapsed}
				onSwitchToTerminal={openTerminalDrawer}
				uiScmToolbar={uiScmToolbar}
				onUiAction={onUiAction}
			/>
		</Suspense>
	);

	const createNativeCliConversation = async (config: NativeCliConfig) => {
		if (nativeCliCreating || nativeCliCreateCwd === null) return;
		setNativeCliCreating(true);
		const id = await requestNativeCliChat(send, config, nativeCliCreateCwd);
		setNativeCliCreating(false);
		if (id) setNativeCliCreateCwd(null);
		else pushNotice("error", t("nativeCliCreateFailed"));
	};

	const sidebarBarProps: BarHostProps = {
		chat,
		view,
		worktreesOpen: worktreeOpen,
		termOpen: termDrawerOpen,
		gitOpen: gitDrawerOpen,
		plugins: enabledPlugins,
		onViewChange: handleViewChange,
		onOpenPanel: setDrawer,
		onOpenSettings: (sec) => {
			setSettingsInitialSection(sec as any);
			setSettingsOpen(true);
		},
		onOpenGlobalSearch: () => setGlobalSearchOpen(true),
		onOpenBgTasks: () => setBgTasksOpen(true),
		onOpenSandboxModal: openSandboxCreateModal,
		onOpenProjectPicker: openProjectPicker,
		isProjectPickerOpen: projectPickerOpen,
		onCreateCli: openNativeCliCreate,
		onUiAction,
		uiContextEntries: uiSlots["contextmenu.topbar"],
		zenMode,
		onToggleZenMode: toggleZenMode,
		dropdownProps: {
			theme,
			themes,
			onThemeChange: switchTheme,
			reloadThemes,
			onThemeModalOpen: () => setThemeMarketOpen(true),
		},
	};

	return {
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
	};
}
