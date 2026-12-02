import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
	type RefObject,
} from "react";
import { useEngineStatuses } from "../../../app-globals";
import { useT } from "../../../i18n";
import { type LpSectionKey, planLeftSections, sashPairs, withDeviceGroupSection } from "../../../left-sections";
import { applySashDrag } from "../../../panel-sash";
import type {
	ConversationSummary,
	PluginPanelGroup,
	PluginPanelItem,
	ProjectSummary,
	SessionSummary,
} from "../../../types";
import type { UiSlotEntry } from "../../../ui-slots";
import { useFloatingPanel } from "../../../use-floating-panel";
import {
	DEFAULT_LP_WEIGHTS,
	loadLpWeights,
	LP_COLLAPSED_HEADER_PX,
	LP_MIN_SECTION_PX,
	LS_LP_SIZES,
	PLUGIN_STATUS_KEY,
	type LpWeights,
} from "../model";
import {
	LS_COLLAPSE_CONVS,
	LS_COLLAPSE_PROJECTS,
	LS_COLLAPSE_SESSIONS,
	useCollapsed,
	usePluginSectionCollapse,
} from "./use-collapsed-state";

/** 管理左栏区块折叠、分割条拖拽权重、插件运行组渲染、引擎新建菜单与内联重命名状态。 */
export function useSidebarLayout({
	panelRef,
	uiSections,
	uiPluginRunning,
	onPluginRunningAction,
	renderPluginSectionBody,
	sessions,
	projectSessions,
	conversations,
	projects,
	panelSend,
}: {
	panelRef: RefObject<HTMLElement | null>;
	uiSections?: UiSlotEntry[];
	uiPluginRunning?: PluginPanelGroup[];
	onPluginRunningAction?: (group: PluginPanelGroup, item: PluginPanelItem) => void;
	renderPluginSectionBody?: (entry: UiSlotEntry) => ReactNode;
	sessions: SessionSummary[];
	projectSessions?: Record<string, SessionSummary[]>;
	conversations: ConversationSummary[];
	projects: ProjectSummary[];
	panelSend: (
		msg:
			| { type: "rename_session"; path: string; name: string }
			| { type: "rename_conversation"; id: string; name: string }
			| { type: "rename_project"; path: string; name: string },
	) => boolean;
}) {
	const t = useT();

	const [renaming, setRenaming] = useState<string | null>(null);
	const [renameDraft, setRenameDraft] = useState("");
	const [renameOverrides, setRenameOverrides] = useState<Record<string, string>>({});
	const renameActiveRef = useRef<string | null>(null);
	renameActiveRef.current = renaming;

	const cancelRename = () => {
		renameActiveRef.current = null;
		setRenaming(null);
	};

	const commitRename = (
		rowKey: string,
		msg:
			| { type: "rename_session"; path: string }
			| { type: "rename_conversation"; id: string }
			| { type: "rename_project"; path: string },
		overrideKey: string,
		currentTitle: string,
	) => {
		if (renameActiveRef.current !== rowKey) return;
		renameActiveRef.current = null;
		setRenaming(null);
		const name = renameDraft.trim();
		if (msg.type !== "rename_project") {
			if (!name || name === currentTitle) return;
		} else if (name === currentTitle) {
			return;
		}
		panelSend({ ...msg, name });
		setRenameOverrides((prev) => ({ ...prev, [overrideKey]: name }));
		setTimeout(() => {
			setRenameOverrides((prev) => {
				if (prev[overrideKey] !== name) return prev;
				const next = { ...prev };
				delete next[overrideKey];
				return next;
			});
		}, 10_000);
	};

	useEffect(() => {
		setRenameOverrides((prev) => {
			const keys = Object.keys(prev);
			if (keys.length === 0) return prev;
			const next = { ...prev };
			let changed = false;
			const sessionName = (path: string): string | undefined => {
				const hit =
					sessions.find((s) => s.path === path) ??
					Object.values(projectSessions ?? {})
						.flat()
						.find((s) => s.path === path);
				return hit?.name;
			};
			for (const k of keys) {
				const conv = conversations.find((c) => c.id === k);
				const proj = projects.find((p) => `proj:${p.path}` === k);
				if ((conv && conv.title === prev[k]) || sessionName(k) === prev[k] || (proj && (proj.name ?? "") === prev[k])) {
					delete next[k];
					changed = true;
				}
			}
			return changed ? next : prev;
		});
	}, [sessions, projectSessions, conversations, projects]);

	const [collapseProjects] = useCollapsed(LS_COLLAPSE_PROJECTS, false);
	const [collapseConvs] = useCollapsed(LS_COLLAPSE_CONVS, false);
	const [collapseSessions] = useCollapsed(LS_COLLAPSE_SESSIONS, false);
	const [pluginCollapsed, togglePluginCollapsed] = usePluginSectionCollapse();
	const [collapseGroups, setCollapseGroups] = useState(false);

	const [weights, setWeights] = useState<LpWeights>(() => loadLpWeights());
	useEffect(() => {
		try {
			localStorage.setItem(LS_LP_SIZES, JSON.stringify(weights));
		} catch {}
	}, [weights]);

	const sectionPlan = withDeviceGroupSection(planLeftSections(uiSections));
	const shownPlan = sectionPlan.filter((p) => p.shown);
	const hasGroupsSection = shownPlan.some((p) => p.key === "groups");

	const effectivePlan = useMemo(
		() =>
			shownPlan.filter((p) => {
				if (p.key === "convs" || p.key === "sessions") return false;
				if (p.key === "groups" && shownPlan.some((x) => x.key === "projects")) return false;
				return true;
			}),
		[shownPlan],
	);

	const collapsedOf = useCallback(
		(k: LpSectionKey): boolean =>
			k === "projects"
				? collapseProjects
				: k === "convs"
					? collapseConvs
					: k === "sessions"
						? collapseSessions
						: k === "groups"
							? collapseGroups
							: pluginCollapsed.has(k),
		[collapseProjects, collapseConvs, collapseSessions, collapseGroups, pluginCollapsed],
	);

	const flexKeys = useMemo(
		() => effectivePlan.filter((p) => p.key !== "convs" && p.key !== "sessions").map((p) => p.key),
		[effectivePlan],
	);

	const createSashHandler = useCallback(
		(aboveKey: LpSectionKey, belowKey: LpSectionKey) => (e: ReactPointerEvent<HTMLDivElement>) => {
			e.preventDefault();
			const target = e.currentTarget;
			const startY = e.clientY;
			const start = { ...weights };
			const panel = panelRef.current;
			if (!panel) return;
			const collapsedCount = flexKeys.filter((k) => collapsedOf(k)).length;
			const expandedKeys = flexKeys.filter((k) => !collapsedOf(k));
			const totalWeight = expandedKeys.reduce((sum, k) => sum + (start[k] ?? 1), 0) || 1;
			const available = Math.max(120, panel.clientHeight - collapsedCount * LP_COLLAPSED_HEADER_PX);
			target.classList.add("dragging");
			document.body.classList.add("lp-resizing");
			const onMove = (ev: PointerEvent) => {
				const { above, below } = applySashDrag({
					start: { above: start[aboveKey] ?? 1, below: start[belowKey] ?? 1 },
					deltaPx: ev.clientY - startY,
					availablePx: available,
					totalWeight,
					minAbovePx: LP_MIN_SECTION_PX,
					minBelowPx: LP_MIN_SECTION_PX,
				});
				setWeights((prev) => ({ ...prev, [aboveKey]: above, [belowKey]: below }));
			};
			const onUp = () => {
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
				target.classList.remove("dragging");
				document.body.classList.remove("lp-resizing");
			};
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
		},
		[weights, flexKeys, collapsedOf, panelRef],
	);

	const expandedForFlex = flexKeys.filter((k) => !collapsedOf(k));
	const totalWeightForFlex = expandedForFlex.reduce((sum, k) => sum + (weights[k] ?? 1), 0) || 1;
	const effFlex = (k: LpSectionKey) => {
		if (expandedForFlex.length <= 1) return 1;
		const w = weights[k] ?? 1;
		return (w / totalWeightForFlex) * expandedForFlex.length;
	};
	const sashAfter = new Map<LpSectionKey, ReactNode>(
		sashPairs(flexKeys, collapsedOf).map(([above, below]): [LpSectionKey, ReactNode] => [
			above,
			<div
				key={`sash-${above}`}
				className="lp-sash"
				role="separator"
				aria-orientation="horizontal"
				onPointerDown={createSashHandler(above, below)}
				onDoubleClick={() => setWeights({ ...DEFAULT_LP_WEIGHTS })}
				title={t("dragToResize")}
			/>,
		]),
	);

	const renderPluginRunning = () => {
		const groups = uiPluginRunning ?? [];
		if (groups.length === 0) return null;
		return groups.map((g) => (
			<div key={`plugin:${g.pluginId}`} className="panel-conv-group lp-plugin-group">
				<div className="panel-conv-group-title" title={g.pluginId}>
					{t("leftPanelPluginGroup")} · {g.pluginName}
				</div>
				{g.items.map((it) => (
					<div key={it.id} className="lp-row lp-plugin-row">
						<button
							type="button"
							className={`session-item lp-plugin-item${it.action ? "" : " is-static"}`}
							title={it.hint ? `${it.title} — ${it.hint}` : it.title}
							onClick={() => onPluginRunningAction?.(g, it)}
						>
							<span className={`lp-plugin-dot st-${it.status}`} title={t(PLUGIN_STATUS_KEY[it.status])} />
							{it.icon ? (
								<span className="lp-plugin-icon" aria-hidden>
									{it.icon}
								</span>
							) : null}
							<span className="session-info">
								<span className="session-title">{it.title}</span>
								{it.hint ? <span className="session-sub">{it.hint}</span> : null}
							</span>
						</button>
					</div>
				))}
			</div>
		));
	};

	const renderPluginSection = (
		key: LpSectionKey,
		sectionHeader: (title: string, collapsed: boolean, onToggle: () => void) => ReactNode,
	): ReactNode => {
		const entry = shownPlan.find((p) => p.key === key)?.entry;
		if (!entry) return null;
		const collapsed = collapsedOf(key);
		return (
			<div
				className={`lp-section lp-section-plugin ${collapsed ? "collapsed" : ""}`}
				style={!collapsed ? { flex: `${effFlex(key)} 1 0px` } : undefined}
			>
				{sectionHeader(entry.label, collapsed, () => togglePluginCollapsed(key))}
				{!collapsed && (
					<div className="lp-section-body lp-plugin-section-body">{renderPluginSectionBody?.(entry) ?? null}</div>
				)}
			</div>
		);
	};

	const engineStatuses = useEngineStatuses();
	const [newChatEngineOpen, setNewChatEngineOpen] = useState(false);
	const newChatSplitRef = useRef<HTMLDivElement>(null);
	const newChatEngineMenu = useFloatingPanel({
		open: newChatEngineOpen,
		anchor: newChatSplitRef,
		align: "left",
		onClose: () => setNewChatEngineOpen(false),
	});
	const isEngineInstalled = useCallback(
		(id: string) => {
			if (id === "pi") return true;
			const st = engineStatuses.find((s) => s.id === id);
			return st ? st.installed : false;
		},
		[engineStatuses],
	);
	const triggerInstallEngine = useCallback(
		(name: string, command?: string | null) => {
			if (!command) return;
			if (/^https?:\/\//i.test(command)) {
				window.open(command, "_blank", "noopener,noreferrer");
				return;
			}
			window.dispatchEvent(
				new CustomEvent("pi-web-ui:plugin-run-command", {
					detail: {
						title: t("installEngineTabTitle", { name }),
						command,
					},
				}),
			);
		},
		[t],
	);

	return {
		renaming,
		setRenaming,
		renameDraft,
		setRenameDraft,
		renameOverrides,
		cancelRename,
		commitRename,
		collapseProjects,
		setCollapseGroups,
		hasGroupsSection,
		effectivePlan,
		effFlex,
		sashAfter,
		renderPluginRunning,
		renderPluginSection,
		newChatEngineOpen,
		setNewChatEngineOpen,
		newChatSplitRef,
		newChatEngineMenu,
		isEngineInstalled,
		triggerInstallEngine,
	};
}
