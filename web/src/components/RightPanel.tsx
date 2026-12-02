import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
	FiCheck,
	FiChevronRight,
	FiClipboard,
	FiCopy,
	FiDownload,
	FiEye,
	FiEyeOff,
	FiFile,
	FiFolder,
	FiGitBranch,
	FiHardDrive,
	FiHome,
	FiLink,
	FiMaximize2,
	FiMonitor,
	FiSearch,
	FiX,
} from "react-icons/fi";
import { LuFolderTree } from "react-icons/lu";
import type { ClientMessage, FileListing, FileSearchResult, UiPluginInfo } from "../types";
import { useT } from "../i18n";
import { useAppField } from "../app-globals";
import { HintTip, TipButton } from "./HintTip";
import { FileTransferDialog } from "./FileTransferDialog";
import { applySashDrag, parseWeights } from "../panel-sash";
import { visibleTreeEntries } from "../file-tree-hidden";
import type { UiSlotEntry } from "../ui-slots";
import { SlotTabs, type SlotTab } from "./SlotTabs";
import { copyTextToClipboard } from "../use-copy-feedback";
import { isRemoteWorkspaceUri, parseRemoteWorkspaceUri } from "../remote-ssh-client";
import { DesktopPreview } from "./desktop-preview";
import { MACHINE_ROOT } from "../features/right-panel/file-path-helpers";
import { SearchTreeRows } from "../features/right-panel/SearchTreeRows";
import { useFileSearchTree } from "../features/right-panel/use-file-search-tree";
import { useFileUploads } from "../features/right-panel/use-file-uploads";
import { useFileContextMenu } from "../features/right-panel/use-file-context-menu";

const LS_RP_SIZES = "pi-web-ui:rp-sizes";
const LS_FILES_SHOW_HIDDEN = "pi-web-ui:files-show-hidden";
type RpWeights = { files: number; widgets: number };
const DEFAULT_RP_WEIGHTS: RpWeights = { files: 4, widgets: 1 };
const RP_MIN_FILES_PX = 120;
const RP_MIN_WIDGETS_PX = 56;

function splitTopPx(panel: HTMLElement, split: HTMLElement | null): number {
	if (!split) return 32;
	return Math.max(0, split.getBoundingClientRect().top - panel.getBoundingClientRect().top);
}

type AttachMode = "reference";

const FILES_TAB_ID = "files";
const SCM_TAB_ID = "scm";

const EMPTY_PLUGINS: UiPluginInfo[] = [];
const NOOP_SEND = (): void => {};

interface RightPanelProps {
	desktopVisible?: boolean;
	files: FileListing | null;
	fileChanged: { path: string } | null;
	widgets: { key: string; lines: string[] }[];
	panelSend: (msg: ClientMessage) => boolean;
	fileSearch?: { reqId: number; ok: boolean; results: FileSearchResult[]; truncated?: boolean } | null;
	onAttach: (path: string, name: string, mode: AttachMode, isDir?: boolean) => void;
	onPreview: (path: string, name: string) => void;
	onNotice: (level: "info" | "warning" | "error", text: string) => void;
	collapsible?: boolean;
	onToggleCollapse?: () => void;

	uiRightPanelTabs?: UiSlotEntry[];
	uiContextFile?: UiSlotEntry[];
	/** 源码管理面板：作为右栏的一个标签渲染（App 侧懒加载 ScmPanel 后传进来）。 */
	scmTab?: ReactNode;
	/** 当前选中的标签 id（files / scm / 插件 id），用来把顶栏 Git 高亮对上。 */
	onActiveTabChange?: (id: string) => void;
	quickAskReferenceMenus?: boolean;
	plugins?: UiPluginInfo[];
	pluginsEpoch?: number;
	send?: (msg: { type: "plugin_message"; pluginId: string; payload: unknown }) => void;
	onOpenInEditor?: (path: string) => void;
}

export const RightPanel = memo(function RightPanel({
	desktopVisible = true,
	files,
	fileSearch,
	fileChanged,
	widgets,
	panelSend,
	onAttach,
	onPreview,
	onNotice,
	collapsible,
	onToggleCollapse,
	uiRightPanelTabs,
	uiContextFile,
	scmTab,
	onActiveTabChange,
	quickAskReferenceMenus = true,
	plugins,
	pluginsEpoch,
	send,
	onOpenInEditor,
}: RightPanelProps) {
	const t = useT();
	const pluginList = plugins ?? EMPTY_PLUGINS;
	const cwd = useAppField("cwd");
	const workspaceRoots = useAppField("workspaceRoots");
	const homeDir = useAppField("homeDir");
	const desktopDir = useAppField("desktopDir");
	const [currentPath, setCurrentPath] = useState<string>("");
	const [expandedWidget, setExpandedWidget] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);

	const panelRef = useRef<HTMLElement>(null);
	const splitRef = useRef<HTMLDivElement>(null);
	const [rpWeights, setRpWeights] = useState<RpWeights>(() => {
		try {
			return parseWeights(localStorage.getItem(LS_RP_SIZES), DEFAULT_RP_WEIGHTS);
		} catch {
			return { ...DEFAULT_RP_WEIGHTS };
		}
	});
	useEffect(() => {
		try {
			localStorage.setItem(LS_RP_SIZES, JSON.stringify(rpWeights));
		} catch {}
	}, [rpWeights]);

	const [showHiddenFiles, setShowHiddenFiles] = useState(() => {
		try {
			return localStorage.getItem(LS_FILES_SHOW_HIDDEN) === "1";
		} catch {
			return false;
		}
	});
	const {
		fileFilter,
		setFileFilter,
		pathSearching,
		setPathSearching,
		collapsedSearchDirs,
		fileFilterQuery,
		searchTree,
		toggleSearchDir,
	} = useFileSearchTree({
		currentPath,
		files,
		fileSearch,
		showHiddenFiles,
		panelSend,
	});
	useEffect(() => {
		try {
			localStorage.setItem(LS_FILES_SHOW_HIDDEN, showHiddenFiles ? "1" : "0");
		} catch {}
	}, [showHiddenFiles]);
	const hasWidgets = widgets.some((w) => w.lines.length > 0);
	const onSashDown = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			e.preventDefault();
			const panel = panelRef.current;
			if (!panel) return;
			const target = e.currentTarget;
			const startY = e.clientY;
			const start = { above: rpWeights.files, below: rpWeights.widgets };
			const available = Math.max(120, panel.clientHeight - splitTopPx(panel, splitRef.current));
			target.classList.add("dragging");
			document.body.classList.add("rp-resizing");
			const onMove = (ev: PointerEvent) => {
				const { above, below } = applySashDrag({
					start,
					deltaPx: ev.clientY - startY,
					availablePx: available,
					totalWeight: start.above + start.below,
					minAbovePx: RP_MIN_FILES_PX,
					minBelowPx: RP_MIN_WIDGETS_PX,
				});
				setRpWeights({ files: above, widgets: below });
			};
			const onUp = () => {
				window.removeEventListener("pointermove", onMove);
				window.removeEventListener("pointerup", onUp);
				target.classList.remove("dragging");
				document.body.classList.remove("rp-resizing");
			};
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
		},
		[rpWeights.files, rpWeights.widgets],
	);

	const bodyRef = useRef<HTMLDivElement | null>(null);
	const bodyScrollRef = useRef(0);
	const attachBody = useCallback((el: HTMLDivElement | null) => {
		bodyRef.current = el;
		if (el) el.scrollTop = bodyScrollRef.current;
	}, []);

	const [copiedKey, setCopiedKey] = useState<string | null>(null);
	const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(() => {
		return () => {
			if (copyTimer.current) clearTimeout(copyTimer.current);
		};
	}, []);

	const markCopied = useCallback((key: string) => {
		setCopiedKey(key);
		if (copyTimer.current) clearTimeout(copyTimer.current);
		copyTimer.current = setTimeout(() => setCopiedKey(null), 1200);
	}, []);

	const copyText = useCallback(
		(text: string, key: string) => {
			if (!text) return;
			void copyTextToClipboard(text).then((ok) => {
				if (ok) markCopied(key);
				else onNotice("error", t("slashCopyFailed"));
			});
		},
		[markCopied, onNotice, t],
	);

	const absPathOf = useCallback(
		(p: string): string => {
			if (!p) return cwd;
			if (/^[A-Za-z]:$/.test(p)) return `${p}/`;
			if (p.startsWith("/") || /^[A-Za-z]:([/]|$)/.test(p)) return p;
			const root = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
			return root ? `${root}/${p}` : p;
		},
		[cwd],
	);

	const transferAbsPathOf = useCallback(
		(p: string): string => {
			if (isRemoteWorkspaceUri(cwd)) {
				const parsed = parseRemoteWorkspaceUri(cwd);
				const root = parsed ? parsed.remotePath : "/";
				if (!p) return root;
				if (p.startsWith("/")) return p;
				const cleanRoot = root.replace(/\/+$/, "") || "/";
				return cleanRoot === "/" ? `/${p}` : `${cleanRoot}/${p}`;
			}
			return absPathOf(p);
		},
		[cwd, absPathOf],
	);

	const toProjectPath = useCallback(
		(p: string): string | null => {
			if (!p || p === MACHINE_ROOT) return null;
			if (p.startsWith("/") || /^[A-Za-z]:([/]|$)/.test(p)) return p;
			const root = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
			return `${root}/${p}`;
		},
		[cwd],
	);

	const { fileUploads, setFileUploads, uploadFilesTo } = useFileUploads({ panelSend, onNotice });
	const openDirRef = useRef<(path: string) => void>(() => {});
	const {
		transfer,
		setTransfer,
		fileInput,
		clipboard,
		renamingPath,
		setRenamingPath,
		renameDraft,
		setRenameDraft,
		creating,
		setCreating,
		createDraft,
		setCreateDraft,
		downloadEntry,
		submitRename,
		submitCreate,
		refreshList,
		setRoots,
		uploadPicked,
		openFileMenu,
	} = useFileContextMenu({
		currentPath,
		cwd,
		workspaceRoots,
		uiContextFile,
		quickAskReferenceMenus,
		panelSend,
		onNotice,
		onPreview,
		onAttach,
		onOpenInEditor,
		openDir: (p) => openDirRef.current(p),
		copyText,
		absPathOf,
		transferAbsPathOf,
		toProjectPath,
		uploadFilesTo,
	});

	const renderNameInput = (
		value: string,
		setValue: (v: string) => void,
		onSubmit: () => void,
		onCancel: () => void,
	) => (
		<input
			autoFocus
			className="session-rename-input"
			value={value}
			placeholder={t("fileNamePlaceholder")}
			onClick={(ev) => ev.stopPropagation()}
			onChange={(ev) => setValue(ev.target.value)}
			onKeyDown={(ev) => {
				ev.stopPropagation();
				if (ev.key === "Enter" && !ev.nativeEvent.isComposing) onSubmit();
				else if (ev.key === "Escape") onCancel();
			}}
			onBlur={onCancel}
		/>
	);

	const [rootsOpen, setRootsOpen] = useState(false);
	useEffect(() => {
		if (!rootsOpen) return;
		const onDown = (e: MouseEvent) => {
			if ((e.target as Element | null)?.closest(".root-picker")) return;
			setRootsOpen(false);
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") setRootsOpen(false);
		};
		window.addEventListener("mousedown", onDown, true);
		window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("mousedown", onDown, true);
			window.removeEventListener("keydown", onKey);
		};
	}, [rootsOpen]);

	const isFileDrag = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

	const clearDropHl = useCallback(() => {
		bodyRef.current?.querySelectorAll(".file-item.drop-target").forEach((el) => el.classList.remove("drop-target"));
		bodyRef.current?.classList.remove("drop-root");
	}, []);

	const setDropHl = useCallback(
		(dir: string | null) => {
			clearDropHl();
			if (dir == null) return;
			const row = bodyRef.current?.querySelector(`.file-item[data-path="${CSS.escape(dir)}"]`);
			if (row) row.classList.add("drop-target");
			else bodyRef.current?.classList.add("drop-root");
		},
		[clearDropHl],
	);

	const dropDirFor = (target: EventTarget | null): string => {
		const el = target instanceof Element ? (target.closest(".file-item") as HTMLElement | null) : null;
		if (el?.dataset.type === "dir") return el.dataset.path ?? currentPath;
		return currentPath;
	};

	const clearAppDrop = useCallback(() => {
		const appEl = document.querySelector(".app");
		if (appEl) appEl.dispatchEvent(new DragEvent("dragleave", { bubbles: true }));
	}, []);

	const AUTO_REFRESH_MS = 10_000;

	const reqSeq = useRef(0);

	const lastCwd = useRef<string | undefined>(undefined);

	const request = useCallback(
		(path: string, opts?: { silent?: boolean }) => {
			const seq = ++reqSeq.current;
			setCurrentPath(path);
			if (!opts?.silent) setLoading(true);
			const ok = panelSend({
				type: "list_files",
				path: path === "" ? undefined : path,
			});
			if (!ok) {
				if (reqSeq.current === seq) setLoading(false);
			}
		},
		[panelSend],
	);

	const removeWorkspaceRoot = useCallback(
		(root: string) => {
			const next = workspaceRoots.filter((x) => x !== root);
			setRoots(next);
			if (currentPath === root || currentPath.startsWith(`${root}/`)) request("");
		},
		[workspaceRoots, setRoots, currentPath, request],
	);

	useEffect(() => {
		if (files && files.path === currentPath) setLoading(false);
	}, [files, currentPath]);

	useEffect(() => {
		if (!cwd) {
			lastCwd.current = cwd;
			setLoading(false);
			return;
		}
		if (cwd !== lastCwd.current) {
			const isInitialMount = lastCwd.current === undefined;
			lastCwd.current = cwd;
			if (isInitialMount) {
				request("", { silent: true });
			} else {
				setCurrentPath("");
			}
		}
		const timer = setInterval(() => {
			if (document.visibilityState === "hidden") return;
			request(currentPath, { silent: true });
		}, AUTO_REFRESH_MS);
		return () => clearInterval(timer);
	}, [cwd, currentPath, request]);
	useEffect(() => {
		if (fileChanged && fileChanged.path === currentPath) request(currentPath, { silent: true });
	}, [fileChanged, currentPath, request]);

	const openDir = (path: string) => request(path);
	openDirRef.current = openDir;
	useEffect(() => {
		const onOpenFolder = (e: Event) => {
			const detail = (e as CustomEvent).detail;
			if (!detail || typeof detail.path !== "string") return;
			window.dispatchEvent(
				new CustomEvent("pi:select-slot-tab", { detail: { group: "rightpanel", id: FILES_TAB_ID } }),
			);
			request(detail.path);
		};
		window.addEventListener("pi:open-folder", onOpenFolder);
		return () => window.removeEventListener("pi:open-folder", onOpenFolder);
	}, [request]);
	const goUp = () => {
		if (files?.parent !== null && files?.parent !== undefined) {
			request(files.parent);
		}
	};

	const crumbs = (() => {
		if (currentPath === "" || currentPath === MACHINE_ROOT) return [];
		const parts = currentPath.split("/").filter((c) => Boolean(c) && c !== MACHINE_ROOT);
		if (currentPath.startsWith("/")) {
			return [
				{ label: "/", path: "/" },
				...parts.map((p, i) => ({
					label: p,
					path: "/" + parts.slice(0, i + 1).join("/"),
				})),
			];
		}
		return parts.map((_p, i) => ({ label: parts[i], path: parts.slice(0, i + 1).join("/") }));
	})();
	const pathSegs =
		currentPath.startsWith("/") || currentPath === MACHINE_ROOT
			? crumbs
			: [{ label: t("rootDir"), path: "" }, ...crumbs];
	const shownPathSegs: ((typeof pathSegs)[number] | null)[] = pathSegs;
	const fullPathTitle = currentPath === "" ? cwd || t("rootDir") : currentPath;

	const pluginTabs: SlotTab[] = [];
	for (const entry of uiRightPanelTabs ?? []) {
		if (entry.source === "host" || entry.hidden || entry.kind === "divider") continue;
		const plugin = pluginList.find((p) => p.id === entry.source.slice("plugin:".length));
		if (!plugin) continue;
		pluginTabs.push({
			id: entry.id,
			label: entry.label,
			icon: entry.icon,
			...(entry.iconSvg ? { iconSvg: entry.iconSvg } : {}),
			hint: entry.hint,
			pluginPage: { plugin, entry },
		});
	}

	const filesTabHidden = (uiRightPanelTabs ?? []).some((e) => e.id === "host:right-files" && e.hidden);
	const scmTabHidden = (uiRightPanelTabs ?? []).some((e) => e.id === "host:right-scm" && e.hidden);
	const orderTabs = (tabs: SlotTab[]): SlotTab[] => {
		const visible = (uiRightPanelTabs ?? []).filter((e) => !e.hidden);
		if (visible.length === 0) return tabs;
		const rank = new Map(visible.map((e, i) => [e.id, i] as const));
		const hostId: Record<string, string> = { [FILES_TAB_ID]: "host:right-files", [SCM_TAB_ID]: "host:right-scm" };
		const key = (id: string) => rank.get(hostId[id] ?? id) ?? 1e9;
		return [...tabs].sort((a, b) => key(a.id) - key(b.id));
	};

	return (
		<aside className="panel panel-right" ref={panelRef}>
			{collapsible && onToggleCollapse && (
				<button type="button" className="panel-collapse-btn" title={t("collapsePanel")} onClick={onToggleCollapse}>
					<FiChevronRight />
				</button>
			)}
			<DesktopPreview visible={desktopVisible} />
			<div
				ref={splitRef}
				style={{
					display: "flex",
					flexDirection: "column",
					flex: hasWidgets ? `${rpWeights.files} 1 0` : "1 1 0",
					minHeight: hasWidgets ? RP_MIN_FILES_PX : 0,
				}}
			>
				<SlotTabs
					storageKey="rightpanel"
					epoch={pluginsEpoch ?? 0}
					send={send ?? NOOP_SEND}
					onActiveChange={onActiveTabChange}
					tabs={orderTabs([
						...(filesTabHidden
							? []
							: [
									{
										id: FILES_TAB_ID,
										label: t("openFiles"),
										iconNode: <LuFolderTree />,
										iconOnly: true,
										element: (
											<>
												<div className="panel-crumbs files-toolbar">
													<TipButton
														className={`crumb ${currentPath === MACHINE_ROOT ? "active" : ""}`}
														tip={t("computer")}
														onClick={() => request(MACHINE_ROOT)}
													>
														<FiHardDrive />
													</TipButton>
													{homeDir !== "" && (
														<TipButton
															className={`crumb ${currentPath === homeDir || currentPath.startsWith(`${homeDir}/`) ? "active" : ""}`}
															tip={t("homeDir")}
															onClick={() => request(homeDir)}
														>
															<FiHome />
														</TipButton>
													)}
													{desktopDir !== "" && (
														<TipButton
															className={`crumb ${currentPath === desktopDir || currentPath.startsWith(`${desktopDir}/`) ? "active" : ""}`}
															tip={t("desktopDir")}
															onClick={() => request(desktopDir)}
														>
															<FiMonitor />
														</TipButton>
													)}
													<TipButton
														className={`crumb ${showHiddenFiles ? "active" : ""}`}
														tip={showHiddenFiles ? t("filesHideHidden") : t("filesShowHidden")}
														aria-pressed={showHiddenFiles}
														onClick={() => setShowHiddenFiles((v) => !v)}
													>
														{showHiddenFiles ? <FiEye /> : <FiEyeOff />}
													</TipButton>
													<TipButton
														className={`crumb ${pathSearching ? "active" : ""}`}
														tip={t("filesFilterPlaceholder")}
														aria-pressed={pathSearching}
														onClick={() => {
															if (pathSearching) setFileFilter("");
															setPathSearching((v) => !v);
														}}
													>
														<FiSearch />
													</TipButton>
													<HintTip text={t("filesHelp")} />
													{workspaceRoots.length > 0 && (
														<div className="root-picker">
															<button
																type="button"
																className="crumb root-picker-trigger"
																aria-haspopup="menu"
																aria-expanded={rootsOpen}
																title={t("workspaceRoots")}
																onClick={() => setRootsOpen((v) => !v)}
															>
																<FiFolder />
																<span className="root-picker-label">{t("workspaceRoots")}</span>
																<span className="set-count">{workspaceRoots.length + 1}</span>▾
															</button>
															{rootsOpen && (
																<div className="root-picker-menu" role="menu">
																	<div className="root-picker-row">
																		<button
																			type="button"
																			role="menuitem"
																			className={currentPath === "" ? "root-picker-item active" : "root-picker-item"}
																			title={cwd}
																			onClick={() => {
																				setRootsOpen(false);
																				request("");
																			}}
																		>
																			{t("rootDir")}
																			<span className="root-picker-path">{cwd}</span>
																		</button>
																	</div>
																	{workspaceRoots.map((r) => (
																		<div className="root-picker-row" key={r}>
																			<button
																				type="button"
																				role="menuitem"
																				className={currentPath === r ? "root-picker-item active" : "root-picker-item"}
																				title={r}
																				onClick={() => {
																					setRootsOpen(false);
																					request(r);
																				}}
																			>
																				<span className="root-picker-path">{r}</span>
																			</button>
																			<button
																				type="button"
																				className="root-picker-remove"
																				title={t("removeWorkspaceRoot")}
																				aria-label={t("removeWorkspaceRoot")}
																				onClick={() => removeWorkspaceRoot(r)}
																			>
																				<FiX />
																			</button>
																		</div>
																	))}
																	<div className="root-picker-hint">{t("workspaceRootsHint")}</div>
																</div>
															)}
														</div>
													)}
												</div>
												<div className="panel-crumbs files-pathrow" style={{ flexWrap: "nowrap" }}>
													{pathSearching ? (
														<span
															className="crumb file-filter-wrap"
															style={{ flex: 1, display: "inline-flex", alignItems: "center", gap: 6 }}
														>
															<FiSearch aria-hidden="true" />
															<input
																className="file-filter-input"
																autoFocus
																value={fileFilter}
																onChange={(e) => setFileFilter(e.target.value)}
																placeholder={t("filesFilterPlaceholder")}
																aria-label={t("filesFilterPlaceholder")}
																onKeyDown={(e) => {
																	if (e.key === "Escape") {
																		setFileFilter("");
																		setPathSearching(false);
																	}
																}}
																style={{
																	flex: 1,
																	minWidth: 0,
																	background: "transparent",
																	border: "none",
																	outline: "none",
																	color: "inherit",
																}}
															/>
															<button
																type="button"
																className="btn"
																style={{ padding: 2 }}
																onClick={() => {
																	if (fileFilter !== "") setFileFilter("");
																	else setPathSearching(false);
																}}
																aria-label={t("close")}
																title={t("close")}
															>
																<FiX aria-hidden="true" />
															</button>
														</span>
													) : (
														<>
															<span
																className="file-path-text"
																title={fullPathTitle}
																style={{
																	flex: 1,
																	minWidth: 0,
																	overflow: "hidden",
																	textOverflow: "ellipsis",
																	whiteSpace: "nowrap",
																}}
															>
																{shownPathSegs.map((s, i) =>
																	s === null ? (
																		<span key="ellipsis" className="crumb-seg" style={{ margin: "0 2px" }}>
																			…<FiChevronRight aria-hidden="true" />
																		</span>
																	) : (
																		<span key={s.path || "root"} className="crumb-seg">
																			{i > 0 && <FiChevronRight aria-hidden="true" />}
																			<button
																				type="button"
																				className={`crumb ${s.path === currentPath ? "active" : ""}`}
																				onClick={() => request(s.path)}
																				title={s.path || fullPathTitle}
																			>
																				{s.label}
																			</button>
																		</span>
																	),
																)}
															</span>
														</>
													)}
												</div>
												<div
													ref={attachBody}
													className="panel-body"
													onScroll={(e) => {
														bodyScrollRef.current = e.currentTarget.scrollTop;
													}}
													onContextMenu={(e) =>
														openFileMenu(e, {
															id: currentPath,
															kind: "list",
															label:
																currentPath === ""
																	? t("rootDir")
																	: currentPath === MACHINE_ROOT
																		? t("computer")
																		: currentPath,
														})
													}
													onDragOver={(e) => {
														if (!isFileDrag(e)) return;
														e.preventDefault();
														e.stopPropagation();
														e.dataTransfer.dropEffect = "copy";
														clearAppDrop();
														setDropHl(dropDirFor(e.target));
													}}
													onDragLeave={(e) => {
														if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) return;
														clearDropHl();
													}}
													onDrop={(e) => {
														clearDropHl();
														if (!isFileDrag(e)) return;
														e.preventDefault();
														e.stopPropagation();
														clearAppDrop();
														const files = Array.from(e.dataTransfer?.files ?? []);
														if (files.length === 0) {
															onNotice("warning", t("foldersNotSupported"));
															return;
														}
														uploadFilesTo(dropDirFor(e.target), files);
													}}
													onDragEnd={clearDropHl}
												>
													<input ref={fileInput} type="file" multiple hidden onChange={uploadPicked} />
													{fileUploads.length > 0 && (
														<div style={{ minWidth: 0, maxWidth: "100%", padding: "4px 8px" }}>
															{fileUploads.map((upload) => {
																const status =
																	upload.phase === "reading"
																		? t("fileUploadReading", { name: upload.name, percent: upload.percent })
																		: upload.phase === "waiting"
																			? t("fileUploadWaiting", { name: upload.name })
																			: upload.phase === "success"
																				? t("fileUploadConfirmed")
																				: upload.phase === "unknown"
																					? t("fileUploadOutcomeUnknown")
																					: t("fileUploadFailed", { error: upload.error || upload.name });
																return (
																	<div
																		key={upload.id}
																		style={{ minWidth: 0, maxWidth: "100%", padding: "3px 0", fontSize: 12 }}
																	>
																		<div
																			style={{
																				display: "flex",
																				alignItems: "center",
																				gap: 4,
																				minWidth: 0,
																				maxWidth: "100%",
																			}}
																		>
																			<span
																				title={`${upload.dir}/${upload.name}`}
																				style={{
																					minWidth: 0,
																					overflow: "hidden",
																					textOverflow: "ellipsis",
																					whiteSpace: "nowrap",
																					flex: 1,
																				}}
																			>
																				{upload.name}
																			</span>
																			{upload.phase !== "reading" && (
																				<button
																					type="button"
																					className="btn"
																					aria-label={`${t("fileUploadDismiss")}: ${upload.name}`}
																					title={t("fileUploadDismiss")}
																					onClick={() =>
																						setFileUploads((rows) => rows.filter((row) => row.id !== upload.id))
																					}
																					style={{ flex: "none", padding: 2 }}
																				>
																					<FiX aria-hidden="true" />
																				</button>
																			)}
																		</div>
																		{upload.phase === "reading" && (
																			<progress
																				max={100}
																				value={upload.percent}
																				aria-label={t("fileUploadReading", {
																					name: upload.name,
																					percent: upload.percent,
																				})}
																				style={{ width: "100%", height: 4, display: "block" }}
																			/>
																		)}
																		<div
																			role="status"
																			aria-live="polite"
																			aria-atomic="true"
																			style={{
																				overflowWrap: "anywhere",
																				wordBreak: "break-word",
																				color: upload.phase === "error" ? "var(--err-text)" : "var(--text-dim)",
																			}}
																		>
																			{status}
																		</div>
																	</div>
																);
															})}
														</div>
													)}
													{transfer && (
														<FileTransferDialog
															request={transfer}
															onClose={() => setTransfer(null)}
															onComplete={refreshList}
														/>
													)}
													{creating && (
														<div className="file-item dir">
															{creating.kind === "dir" ? (
																<FiFolder className="file-icon" />
															) : (
																<FiFile className="file-icon" />
															)}
															{renderNameInput(createDraft, setCreateDraft, submitCreate, () => setCreating(null))}
														</div>
													)}
													{loading && <div className="panel-empty">{t("loading")}</div>}
													{!loading && files && files.path === currentPath && (
														<>
															{fileFilterQuery === "" && files.parent != null && (
																<button type="button" className="file-item dir" onClick={goUp}>
																	<FiFolder className="file-icon" />
																	<span className="file-name">..</span>
																</button>
															)}
															{visibleTreeEntries(files.entries, showHiddenFiles)
																.filter(
																	(e) =>
																		fileFilterQuery === "" &&
																		(fileFilter.trim() === "" ||
																			e.name.toLowerCase().includes(fileFilter.trim().toLowerCase())),
																)
																.map((e) =>
																	e.type === "dir" ? (
																		<div
																			key={e.path}
																			className={`file-item dir${clipboard?.cut && clipboard.src === e.path ? " cut" : ""}`}
																			data-type="dir"
																			data-path={e.path}
																			onClick={(ev) => {
																				if (renamingPath === e.path) return;
																				if ((ev.target as HTMLElement).closest(".file-attach")) return;
																				openDir(e.path);
																			}}
																			onContextMenu={(ev) =>
																				openFileMenu(ev, { id: e.path, kind: "dir", label: e.name })
																			}
																		>
																			{renamingPath === e.path ? (
																				renderNameInput(renameDraft, setRenameDraft, submitRename, () =>
																					setRenamingPath(null),
																				)
																			) : (
																				<button
																					type="button"
																					className="file-dir-main"
																					onClick={(ev) => {
																						ev.stopPropagation();
																						openDir(e.path);
																					}}
																				>
																					<FiFolder className="file-icon" />
																					<span className="file-name">{e.name}</span>
																				</button>
																			)}
																			<button
																				type="button"
																				className="file-attach ref"
																				data-tip={t("linkFolderTip")}
																				aria-label={t("linkFolderTip")}
																				onClick={(ev) => {
																					ev.stopPropagation();
																					onAttach(e.path, e.name, "reference", true);
																				}}
																			>
																				<FiLink />
																			</button>
																			<button
																				type="button"
																				className={`file-attach copy${copiedKey === `name:${e.path}` ? " copied" : ""}`}
																				data-tip={t("copyName")}
																				aria-label={t("copyName")}
																				onClick={(ev) => {
																					ev.stopPropagation();
																					copyText(e.name, `name:${e.path}`);
																				}}
																			>
																				{copiedKey === `name:${e.path}` ? <FiCheck /> : <FiCopy />}
																			</button>
																			<button
																				type="button"
																				className={`file-attach copy${copiedKey === `path:${e.path}` ? " copied" : ""}`}
																				data-tip={t("copyPath")}
																				aria-label={t("copyPath")}
																				onClick={(ev) => {
																					ev.stopPropagation();
																					copyText(absPathOf(e.path), `path:${e.path}`);
																				}}
																			>
																				{copiedKey === `path:${e.path}` ? <FiCheck /> : <FiClipboard />}
																			</button>
																		</div>
																	) : (
																		<div
																			key={e.path}
																			className={`file-item file${clipboard?.cut && clipboard.src === e.path ? " cut" : ""}`}
																			data-type="file"
																			data-path={e.path}
																			onClick={(ev) => {
																				if (renamingPath === e.path) return;
																				if ((ev.target as HTMLElement).closest(".file-attach")) return;
																				onPreview(e.path, e.name);
																			}}
																			onContextMenu={(ev) =>
																				openFileMenu(ev, { id: e.path, kind: "file", label: e.name })
																			}
																		>
																			{renamingPath === e.path ? (
																				renderNameInput(renameDraft, setRenameDraft, submitRename, () =>
																					setRenamingPath(null),
																				)
																			) : (
																				<button
																					type="button"
																					className="file-name"
																					title={`${e.path} — ${t("previewFile")}`}
																					onClick={(ev) => {
																						ev.stopPropagation();
																						onPreview(e.path, e.name);
																					}}
																				>
																					<FiFile className="file-icon" />
																					<span className="file-name-text">{e.name}</span>
																				</button>
																			)}
																			<button
																				type="button"
																				className="file-attach download"
																				data-tip={t("downloadFile")}
																				onClick={(ev) => {
																					ev.stopPropagation();
																					downloadEntry(e.path, e.name);
																				}}
																			>
																				<FiDownload />
																			</button>
																			<button
																				type="button"
																				className="file-attach ref"
																				data-tip={t("referenceTip")}
																				aria-label={t("referenceTip")}
																				onClick={(ev) => {
																					ev.stopPropagation();
																					onAttach(e.path, e.name, "reference");
																				}}
																			>
																				<FiLink />
																			</button>
																			<button
																				type="button"
																				className={`file-attach copy${copiedKey === `name:${e.path}` ? " copied" : ""}`}
																				data-tip={t("copyName")}
																				aria-label={t("copyName")}
																				onClick={(ev) => {
																					ev.stopPropagation();
																					copyText(e.name, `name:${e.path}`);
																				}}
																			>
																				{copiedKey === `name:${e.path}` ? <FiCheck /> : <FiCopy />}
																			</button>
																			<button
																				type="button"
																				className={`file-attach copy${copiedKey === `path:${e.path}` ? " copied" : ""}`}
																				data-tip={t("copyPath")}
																				aria-label={t("copyPath")}
																				onClick={(ev) => {
																					ev.stopPropagation();
																					copyText(absPathOf(e.path), `path:${e.path}`);
																				}}
																			>
																				{copiedKey === `path:${e.path}` ? <FiCheck /> : <FiClipboard />}
																			</button>
																		</div>
																	),
																)}
															{fileFilterQuery !== "" &&
																(searchTree.length > 0 ? (
																	<SearchTreeRows
																		nodes={searchTree}
																		depth={0}
																		collapsed={collapsedSearchDirs}
																		onToggle={toggleSearchDir}
																		onOpenDir={openDir}
																		onOpenFile={onPreview}
																	/>
																) : (
																	<div className="panel-empty">{t("searchNoResults")}</div>
																))}
															{fileFilterQuery === "" && files.truncated && (
																<div className="panel-empty files-truncated">{t("filesTruncated")}</div>
															)}
														</>
													)}
													{!loading && !files && <div className="panel-empty">{t("noFiles")}</div>}
												</div>
											</>
										),
									},
								]),
						...(scmTab && !scmTabHidden
							? [{ id: SCM_TAB_ID, label: t("scmTitle"), iconNode: <FiGitBranch />, iconOnly: true, element: scmTab }]
							: []),
						...pluginTabs,
					])}
				/>
			</div>
			{hasWidgets && (
				<div
					className="rp-sash"
					onPointerDown={onSashDown}
					onDoubleClick={() => setRpWeights({ ...DEFAULT_RP_WEIGHTS })}
					title={t("dragToResize")}
				/>
			)}
			{hasWidgets && (
				<div className="panel-widgets" style={{ flexGrow: rpWeights.widgets, minHeight: RP_MIN_WIDGETS_PX }}>
					{widgets
						.filter((w) => w.lines.length > 0)
						.map((w) => (
							<div key={w.key} className="widget">
								<button
									type="button"
									className="widget-title widget-title-btn"
									title={t("widgetExpand")}
									onClick={() => setExpandedWidget(w.key)}
								>
									<span>{w.key}</span>
									<FiMaximize2 />
								</button>
								<pre className="widget-lines">{w.lines.join("\n")}</pre>
							</div>
						))}
				</div>
			)}
			{expandedWidget &&
				(() => {
					const w = widgets.find((x) => x.key === expandedWidget);
					if (!w) return null;
					return (
						<div className="modal-backdrop" onClick={() => setExpandedWidget(null)}>
							<div className="widget-expand" onClick={(e) => e.stopPropagation()}>
								<div className="widget-expand-head">
									<span className="widget-expand-title">{w.key}</span>
									<button type="button" className="btn" title={t("close")} onClick={() => setExpandedWidget(null)}>
										<FiX />
									</button>
								</div>
								<pre className="widget-expand-lines">{w.lines.join("\n")}</pre>
							</div>
						</div>
					);
				})()}
		</aside>
	);
});
