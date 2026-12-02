import {
	useCallback,
	useRef,
	type Dispatch,
	type KeyboardEvent,
	type MouseEvent,
	type ReactNode,
	type SetStateAction,
} from "react";
import { FiCheck, FiChevronDown, FiChevronUp, FiTrash2 } from "react-icons/fi";
import { focusComposer } from "../../../composer-bridge";
import { contextMenuItems, openContextMenu } from "../../../context-menu-state";
import { useT } from "../../../i18n";
import type { ProjectSummary, SessionSummary } from "../../../types";
import type { UiSlotEntry } from "../../../ui-slots";
import { normalizeSessionPathKey } from "../../../use-chat";
import { isEditableTarget } from "../model";

/** 管理左栏项目名称/环境解析、树键盘导航、项目右键菜单、确认删除按钮、分区标题与空白双击新建。 */
export function useProjectActions({
	effectiveProjects,
	expandedProjects,
	moveProject,
	toggleProjectExpand,
	renameOverrides,
	uiContextProject,
	panelSend,
	confirmDel,
	setConfirmDel,
	setRenameDraft,
	setRenaming,
}: {
	effectiveProjects: ProjectSummary[];
	expandedProjects: Set<string>;
	moveProject: (fromPath: string, toPath: string, after: boolean) => void;
	toggleProjectExpand: (projectPath: string) => void;
	renameOverrides: Record<string, string>;
	uiContextProject?: UiSlotEntry[];
	panelSend: (msg: { type: "new_chat"; cwd?: string } | { type: "delete_project_sessions"; path: string }) => boolean;
	confirmDel: string | null;
	setConfirmDel: Dispatch<SetStateAction<string | null>>;
	setRenameDraft: Dispatch<SetStateAction<string>>;
	setRenaming: Dispatch<SetStateAction<string | null>>;
}) {
	const t = useT();

	const displayName = (s: SessionSummary): string => {
		const title = s.displayName || s.name || s.firstMessage?.trim();
		return title && title.length > 0 ? title : t("emptyChat");
	};

	const projectName = (path: string): string => path.split(/[\\/]/).pop() || path;
	const projectDisplayName = (project: { path: string; name?: string; sandbox?: { name: string } }): string => {
		if (project.sandbox) return project.sandbox.name;
		const override = renameOverrides[`proj:${project.path}`];
		if (override !== undefined) return override || projectName(project.path);
		return project.name?.trim() || projectName(project.path);
	};
	const lookupProjectName = (cwdPath: string): string => {
		const norm = normalizeSessionPathKey(cwdPath);
		const hit = effectiveProjects.find((p) => normalizeSessionPathKey(p.path) === norm);
		return hit ? projectDisplayName(hit) : projectName(cwdPath);
	};

	const parseProjectEnv = (path: string, rawName: string): { label: string; isRemote: boolean; envTag?: string } => {
		const sshMatch = rawName.match(/^[^_]+_((?:\d{1,3}\.){3}\d{1,3}|[a-zA-Z0-9.-]+)_\d+_(.*)$/);
		if (sshMatch) {
			const host = sshMatch[1];
			const rest = sshMatch[2]?.replace(/^_+/, "");
			return { label: rest ? `${host}/${rest}` : host, isRemote: true, envTag: "SSH" };
		}
		if (/^(?:ssh|remote):\/\//i.test(path) || /[\\/]\.pi-web[\\/]ssh[\\/]/i.test(path)) {
			return { label: rawName, isRemote: true, envTag: "SSH" };
		}
		return { label: rawName, isRemote: false };
	};

	const treeNavItems = (from: HTMLElement): HTMLElement[] => {
		const tree = from.closest<HTMLElement>('[role="tree"]');
		if (!tree) return [];
		return [...tree.querySelectorAll<HTMLElement>("[data-lp-nav]")].filter(
			(el) => !el.closest(".lp-history-collapsible.collapsed") && !(el as HTMLButtonElement).disabled,
		);
	};
	const focusTreeItem = (from: HTMLElement, delta: number | "first" | "last") => {
		const items = treeNavItems(from);
		if (items.length === 0) return;
		const idx = items.indexOf(from);
		const next =
			delta === "first"
				? 0
				: delta === "last"
					? items.length - 1
					: idx < 0
						? delta > 0
							? 0
							: items.length - 1
						: Math.min(items.length - 1, Math.max(0, idx + delta));
		items[next]?.focus();
	};
	const handleTreeKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		const el = e.target as HTMLElement;
		if (!el.hasAttribute("data-lp-nav")) return;
		const projectPath = el.getAttribute("data-project-path");
		switch (e.key) {
			case "ArrowDown":
			case "ArrowUp": {
				e.preventDefault();
				if (e.altKey && projectPath) {
					const order = effectiveProjects.map((p) => p.path);
					const i = order.indexOf(projectPath);
					const j = e.key === "ArrowDown" ? i + 1 : i - 1;
					if (i < 0 || j < 0 || j >= order.length) return;
					moveProject(projectPath, order[j]!, e.key === "ArrowDown");
					requestAnimationFrame(() => {
						const tree = el.closest('[role="tree"]') ?? document;
						for (const h of tree.querySelectorAll<HTMLElement>("[data-project-path]")) {
							if (h.getAttribute("data-project-path") === projectPath) h.focus();
						}
					});
					return;
				}
				focusTreeItem(el, e.key === "ArrowDown" ? 1 : -1);
				return;
			}
			case "Home":
			case "End":
				e.preventDefault();
				focusTreeItem(el, e.key === "Home" ? "first" : "last");
				return;
			case "ArrowRight":
				if (projectPath && !expandedProjects.has(normalizeSessionPathKey(projectPath))) {
					e.preventDefault();
					toggleProjectExpand(projectPath);
				}
				return;
			case "ArrowLeft":
				e.preventDefault();
				if (projectPath) {
					if (expandedProjects.has(normalizeSessionPathKey(projectPath))) toggleProjectExpand(projectPath);
				} else {
					el.closest(".lp-project-node")?.querySelector<HTMLElement>("[data-project-path]")?.focus();
				}
				return;
		}
	};

	const projDelArmedRef = useRef<string | null>(null);
	const projectMenuAvailable = contextMenuItems(uiContextProject ?? []).length > 0;
	const openProjectMenuAt = useCallback(
		(x: number, y: number, project: ProjectSummary) => {
			const sbx = Boolean(project.sandbox);
			const armed = projDelArmedRef.current === project.path;
			const entries = (uiContextProject ?? []).map((entry) => {
				if (entry.source !== "host") return entry;
				if (entry.id === "host:proj-rename" && sbx) return { ...entry, hidden: true };
				if (entry.id === "host:proj-delete-all-sessions" && armed) {
					return { ...entry, label: t("deleteAllProjectSessionsConfirm") };
				}
				return entry;
			});
			if (contextMenuItems(entries).length === 0) return;
			openContextMenu({
				x,
				y,
				slot: "contextmenu.project",
				target: { id: project.path, kind: "project", label: projectDisplayName(project) },
				entries,
				onHostAction: (entry, tgt) => {
					if (entry.id === "host:proj-new-chat") {
						projDelArmedRef.current = null;
						panelSend({ type: "new_chat", cwd: tgt.id });
						focusComposer();
						return;
					}
					if (entry.id === "host:proj-rename") {
						projDelArmedRef.current = null;
						setConfirmDel(null);
						setRenameDraft(project.name ?? "");
						setRenaming(`proj:${tgt.id}`);
						return;
					}
					if (entry.id === "host:proj-delete-all-sessions") {
						if (projDelArmedRef.current !== tgt.id) {
							projDelArmedRef.current = tgt.id;
							openProjectMenuAt(x, y, project);
							return true;
						}
						projDelArmedRef.current = null;
						panelSend({ type: "delete_project_sessions", path: tgt.id });
						return;
					}
				},
			});
		},
		// eslint-disable-next-line react-hooks/exhaustive-deps -- projectDisplayName 只依赖 renameOverrides
		[uiContextProject, panelSend, t, setConfirmDel, setRenameDraft, setRenaming],
	);
	const openProjectMenu = useCallback(
		(e: MouseEvent, project: ProjectSummary) => {
			if (isEditableTarget(e.target)) return;
			if (!projectMenuAvailable) return;
			projDelArmedRef.current = null;
			e.preventDefault();
			e.stopPropagation();
			openProjectMenuAt(e.clientX, e.clientY, project);
		},
		[projectMenuAvailable, openProjectMenuAt],
	);

	const delButton = (
		key: string,
		hint: string,
		confirmHint: string,
		onConfirm: () => void,
		icon?: ReactNode,
		requiresConfirmation = true,
	) => {
		const armed = confirmDel === key;
		return (
			<button
				type="button"
				className={`lp-del ${armed ? "confirm" : ""}`}
				title={armed ? confirmHint : hint}
				onClick={(e) => {
					e.stopPropagation();
					if (!requiresConfirmation || armed) {
						setConfirmDel(null);
						onConfirm();
					} else {
						setConfirmDel(key);
					}
				}}
			>
				{armed ? <FiCheck /> : (icon ?? <FiTrash2 />)}
			</button>
		);
	};

	const sectionHeader = (
		title: string,
		collapsed: boolean,
		onToggle: () => void,
		count?: number,
		actions?: ReactNode,
		pluginActions?: ReactNode,
	) => (
		<div className="lp-section-header">
			<button
				type="button"
				className="lp-section-title panel-section-title"
				onClick={onToggle}
				title={collapsed ? t("expandSection") : t("collapseSection")}
			>
				<span className="lp-section-title-text">
					{title}
					{count !== undefined ? ` (${count})` : ""}
				</span>
				<span className="lp-section-chevron">{collapsed ? <FiChevronDown /> : <FiChevronUp />}</span>
			</button>
			{actions || pluginActions ? (
				<div className="lp-section-actions">
					{actions}
					{pluginActions}
				</div>
			) : null}
		</div>
	);

	const handleBlankDoubleClick = useCallback(
		(e: MouseEvent) => {
			const target = e.target as HTMLElement | null;
			if (!target) return;
			if (target.closest(".lp-row") || target.closest("button, input, select, textarea, a")) {
				return;
			}
			panelSend({ type: "new_chat" });
			focusComposer();
		},
		[panelSend],
	);

	return {
		displayName,
		projectDisplayName,
		lookupProjectName,
		parseProjectEnv,
		focusTreeItem,
		handleTreeKeyDown,
		openProjectMenu,
		delButton,
		sectionHeader,
		handleBlankDoubleClick,
	};
}
