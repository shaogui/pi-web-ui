import { useCallback, useRef, useState } from "react";
import type { ClientMessage } from "../../types";
import { downloadFile, DOWNLOAD_FILE_NOT_FOUND } from "../../download";
import type { FileTransferRequest } from "../../components/FileTransferDialog";
import { isExtractableArchive } from "../../file-transfer";
import type { UiSlotEntry } from "../../ui-slots";
import { contextMenuItems, openContextMenu } from "../../context-menu-state";
import { openQuickAsk, type QuickAskReferenceSource } from "../../quick-ask";
import { canOpenInEditor } from "../../editor-open-guard";
import { useT } from "../../i18n";
import { isAbsoluteWire, isProtectedRoot, MACHINE_ROOT, parentWireOf } from "./file-path-helpers";

export interface FileMenuCtx {
	target: { id: string; kind: "file" | "dir" | "list"; label: string };
	dir: string;
	project: { path: string; name: string } | null;
}

interface UseFileContextMenuParams {
	currentPath: string;
	cwd: string | undefined;
	workspaceRoots: string[];
	uiContextFile?: UiSlotEntry[];
	quickAskReferenceMenus?: boolean;
	panelSend: (msg: ClientMessage) => boolean | void;
	onNotice: (level: "info" | "warning" | "error", text: string) => void;
	onPreview: (path: string, name: string) => void;
	onAttach: (path: string, name: string, mode: "reference", isDir?: boolean) => void;
	onOpenInEditor?: (path: string) => void;
	openDir: (path: string) => void;
	copyText: (text: string, key: string) => void;
	absPathOf: (wire: string) => string;
	transferAbsPathOf: (wire: string) => string;
	toProjectPath: (wire: string) => string | null;
	uploadFilesTo: (dir: string, files: File[]) => void;
}

/**
 * 管理右侧文件浏览器的右键菜单、重命名/新建/剪贴板/压缩传输及宿主条目分发。
 */
export function useFileContextMenu({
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
	openDir,
	copyText,
	absPathOf,
	transferAbsPathOf,
	toProjectPath,
	uploadFilesTo,
}: UseFileContextMenuParams) {
	const t = useT();
	const fileMenuRef = useRef<FileMenuCtx | null>(null);
	const [transfer, setTransfer] = useState<FileTransferRequest | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);

	const openAsProject = useCallback(() => {
		const p = fileMenuRef.current?.project;
		if (p) panelSend({ type: "set_cwd", path: p.path });
	}, [panelSend]);

	const pickFiles = useCallback(() => {
		if (fileInput.current) fileInput.current.value = "";
		fileInput.current?.click();
	}, []);

	const [clipboard, setClipboard] = useState<{ src: string; cut: boolean } | null>(null);
	const [renamingPath, setRenamingPath] = useState<string | null>(null);
	const [renameDraft, setRenameDraft] = useState("");
	const [creating, setCreating] = useState<{ dir: string; kind: "file" | "dir" } | null>(null);
	const [createDraft, setCreateDraft] = useState("");

	const downloadEntry = useCallback(
		(path: string, name: string) => {
			void downloadFile(path, name).then((r) => {
				if (r.ok || r.cancelled) return;
				onNotice(
					"error",
					t("downloadFailed", {
						error: r.error === DOWNLOAD_FILE_NOT_FOUND ? t("fileNotFoundShort") : r.error,
					}),
				);
			});
		},
		[onNotice, t],
	);

	const startRename = useCallback(() => {
		const tg = fileMenuRef.current?.target;
		if (!tg || tg.kind === "list" || isProtectedRoot(tg.id)) return;
		setCreating(null);
		setRenameDraft(tg.label);
		setRenamingPath(tg.id);
	}, []);

	const submitRename = useCallback(() => {
		if (!renamingPath) return;
		const name = renameDraft.trim();
		setRenamingPath(null);
		if (name) panelSend({ type: "file_rename", path: renamingPath, newName: name });
	}, [renamingPath, renameDraft, panelSend]);

	const startCreate = useCallback(
		(kind: "file" | "dir") => {
			const dir = fileMenuRef.current?.dir ?? currentPath;
			setRenamingPath(null);
			setCreateDraft("");
			setCreating({ dir, kind });
		},
		[currentPath],
	);

	const submitCreate = useCallback(() => {
		if (!creating) return;
		const name = createDraft.trim();
		setCreating(null);
		if (name) panelSend({ type: "file_create", dir: creating.dir, name, kind: creating.kind });
	}, [creating, createDraft, panelSend]);

	const deleteTarget = useCallback(() => {
		const tg = fileMenuRef.current?.target;
		if (!tg || tg.kind === "list" || isProtectedRoot(tg.id)) return;
		if (!window.confirm(t("fileDeleteConfirm", { name: tg.label }))) return;
		if (clipboard?.src === tg.id) setClipboard(null);
		if (renamingPath === tg.id) setRenamingPath(null);
		panelSend({ type: "file_delete", path: tg.id });
	}, [panelSend, t, clipboard, renamingPath]);

	const duplicateTarget = useCallback(() => {
		const tg = fileMenuRef.current?.target;
		if (!tg || tg.kind === "list" || isProtectedRoot(tg.id)) return;
		panelSend({ type: "file_copy", src: tg.id, destDir: parentWireOf(tg.id) });
	}, [panelSend]);

	const markClipboard = useCallback((cut: boolean) => {
		const tg = fileMenuRef.current?.target;
		if (!tg || tg.kind === "list" || isProtectedRoot(tg.id)) return;
		setClipboard({ src: tg.id, cut });
	}, []);

	const pasteClipboard = useCallback(() => {
		if (!clipboard) return;
		const destDir = fileMenuRef.current?.dir ?? currentPath;
		if (clipboard.cut) {
			panelSend({ type: "file_copy", src: clipboard.src, destDir, move: true });
			setClipboard(null);
		} else {
			panelSend({ type: "file_copy", src: clipboard.src, destDir });
		}
	}, [clipboard, panelSend, currentPath]);

	const refreshList = useCallback(() => {
		panelSend({ type: "list_files", path: currentPath === "" ? undefined : currentPath });
	}, [panelSend, currentPath]);

	const setRoots = useCallback(
		(next: string[]) => {
			panelSend({ type: "set_workspace_roots", roots: next });
		},
		[panelSend],
	);

	const addWorkspaceRoot = useCallback(() => {
		const dir = fileMenuRef.current?.target;
		if (!dir || dir.kind !== "dir") return;
		const abs = toProjectPath(dir.id);
		if (!abs || workspaceRoots.includes(abs)) return;
		setRoots([...workspaceRoots, abs]);
	}, [workspaceRoots, toProjectPath, setRoots]);

	const uploadPicked = useCallback(
		(e: React.ChangeEvent<HTMLInputElement>) => {
			uploadFilesTo(fileMenuRef.current?.dir ?? currentPath, Array.from(e.target.files ?? []));
		},
		[uploadFilesTo, currentPath],
	);

	const dispatchHostFileEntry = useCallback(
		(entry: UiSlotEntry) => {
			const tg = fileMenuRef.current?.target;
			switch (entry.id) {
				case "host:file-compress":
				case "host:file-extract":
				case "host:file-compress-download":
				case "host:file-upload-folder": {
					if (!tg) break;
					const action =
						entry.id === "host:file-compress"
							? "compress"
							: entry.id === "host:file-extract"
								? "extract"
								: entry.id === "host:file-compress-download"
									? "download"
									: "upload";
					setTransfer({
						action,
						path: transferAbsPathOf(tg.id),
						dir: transferAbsPathOf(
							action === "upload" ? (fileMenuRef.current?.dir ?? currentPath) : parentWireOf(tg.id),
						),
					});
					break;
				}
				case "host:file-open-project":
					openAsProject();
					break;
				case "host:file-upload":
					pickFiles();
					break;
				case "host:file-add-root":
					addWorkspaceRoot();
					break;
				case "host:file-open":
					if (tg?.kind === "file") onPreview(tg.id, tg.label);
					break;
				case "host:file-open-in-editor":
					if (tg?.kind === "file" && canOpenInEditor(tg.id)) onOpenInEditor?.(tg.id);
					break;
				case "host:file-enter":
					if (tg?.kind === "dir") openDir(tg.id);
					break;
				case "host:file-download":
					if (tg?.kind === "file") downloadEntry(tg.id, tg.label);
					break;
				case "host:file-reveal":
					if (tg) panelSend({ type: "file_reveal", path: tg.id });
					break;
				case "host:file-open-default":
					if (tg?.kind === "file") panelSend({ type: "file_open_default", path: tg.id });
					break;
				case "host:file-attach-ref":
					if (tg?.kind === "file") onAttach(tg.id, tg.label, "reference");
					break;
				case "host:file-attach-folder":
					if (tg?.kind === "dir") onAttach(tg.id, tg.label, "reference", true);
					break;
				case "host:file-new-file":
					startCreate("file");
					break;
				case "host:file-new-dir":
					startCreate("dir");
					break;
				case "host:file-paste":
					pasteClipboard();
					break;
				case "host:file-rename":
					startRename();
					break;
				case "host:file-duplicate":
					duplicateTarget();
					break;
				case "host:file-cut":
					markClipboard(true);
					break;
				case "host:file-copy":
					markClipboard(false);
					break;
				case "host:file-copy-name":
					if (tg && tg.kind !== "list") copyText(tg.label, `name:${tg.id}`);
					break;
				case "host:file-copy-path":
					if (tg && tg.kind !== "list") copyText(absPathOf(tg.id), `path:${tg.id}`);
					break;
				case "host:file-copy-rel":
					if (tg && tg.kind !== "list") copyText(tg.id, `rel:${tg.id}`);
					break;
				case "host:file-refresh":
					refreshList();
					break;
				case "host:file-delete":
					deleteTarget();
					break;
			}
		},
		[
			openAsProject,
			currentPath,
			pickFiles,
			addWorkspaceRoot,
			onPreview,
			onOpenInEditor,
			openDir,
			onAttach,
			copyText,
			absPathOf,
			transferAbsPathOf,
			downloadEntry,
			panelSend,
			startCreate,
			pasteClipboard,
			startRename,
			duplicateTarget,
			markClipboard,
			refreshList,
			deleteTarget,
		],
	);

	const openFileMenu = useCallback(
		(e: React.MouseEvent, target: FileMenuCtx["target"]) => {
			const projectPath = target.kind === "dir" ? toProjectPath(target.id) : null;
			const ctx: FileMenuCtx = {
				target,
				dir: target.kind === "dir" ? target.id : currentPath,
				project: projectPath ? { path: projectPath, name: target.label } : null,
			};
			const kind = target.kind;
			const isFile = kind === "file";
			const isDir = kind === "dir";
			const isList = kind === "list";
			const protectedRoot = !isList && isProtectedRoot(target.id);
			const absolute = !isList && isAbsoluteWire(target.id);
			const onMachineRoot = currentPath === MACHINE_ROOT;
			const reference: QuickAskReferenceSource | undefined =
				!isList && target.id !== MACHINE_ROOT && (cwd || absolute)
					? { kind: isDir ? "directory" : "file", path: absPathOf(target.id), cwd }
					: undefined;
			const entries = (uiContextFile ?? []).map((entry) => {
				if (entry.source !== "host") return entry;
				switch (entry.id) {
					case "host:file-quick-ask":
						return quickAskReferenceMenus && reference ? entry : { ...entry, hidden: true };
					case "host:file-upload-folder":
						return !onMachineRoot ? entry : { ...entry, hidden: true };
					case "host:file-compress":
					case "host:file-compress-download":
						return !isList && !protectedRoot ? entry : { ...entry, hidden: true };
					case "host:file-extract":
						return isFile && isExtractableArchive(target.label) ? entry : { ...entry, hidden: true };
					case "host:file-upload":
						if (onMachineRoot) return { ...entry, hidden: true };
						return { ...entry, label: ctx.dir === currentPath ? t("uploadToCurrentDir") : t("uploadToFolder") };
					case "host:file-open-project":
						return projectPath ? entry : { ...entry, hidden: true };
					case "host:file-add-root": {
						const addable = Boolean(projectPath) && projectPath !== cwd && !workspaceRoots.includes(projectPath!);
						return addable ? entry : { ...entry, hidden: true };
					}
					case "host:file-open":
					case "host:file-download":
					case "host:file-open-default":
					case "host:file-attach-ref":
						return isFile ? entry : { ...entry, hidden: true };
					case "host:file-open-in-editor":
						return isFile && onOpenInEditor && canOpenInEditor(target.id) ? entry : { ...entry, hidden: true };
					case "host:file-reveal":
						return !onMachineRoot && target.id !== MACHINE_ROOT ? entry : { ...entry, hidden: true };
					case "host:file-enter":
					case "host:file-attach-folder":
						return isDir ? entry : { ...entry, hidden: true };
					case "host:file-new-file":
					case "host:file-new-dir":
						return !isFile && !onMachineRoot ? entry : { ...entry, hidden: true };
					case "host:file-paste":
						return !isFile && !onMachineRoot && clipboard ? entry : { ...entry, hidden: true };
					case "host:file-rename":
					case "host:file-duplicate":
					case "host:file-cut":
					case "host:file-copy":
					case "host:file-delete":
						return !isList && !protectedRoot ? entry : { ...entry, hidden: true };
					case "host:file-copy-name":
					case "host:file-copy-path":
						return !isList ? entry : { ...entry, hidden: true };
					case "host:file-copy-rel":
						return !isList && !absolute ? entry : { ...entry, hidden: true };
					case "host:file-refresh":
						return isList ? entry : { ...entry, hidden: true };
					default:
						return entry;
				}
			});
			if (contextMenuItems(entries).length === 0) return;
			e.preventDefault();
			e.stopPropagation();
			fileMenuRef.current = ctx;
			openContextMenu({
				x: e.clientX,
				y: e.clientY,
				slot: "contextmenu.file",
				target,
				entries,
				onHostAction: (entry) => {
					if (entry.id === "host:file-quick-ask") {
						if (reference) openQuickAsk({ reference });
						return;
					}
					dispatchHostFileEntry(entry);
				},
			});
		},
		[
			uiContextFile,
			quickAskReferenceMenus,
			currentPath,
			toProjectPath,
			absPathOf,
			t,
			dispatchHostFileEntry,
			cwd,
			workspaceRoots,
			clipboard,
			onOpenInEditor,
		],
	);

	return {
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
	};
}
