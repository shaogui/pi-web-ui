import { useCallback, useEffect, useRef, useState } from "react";
import type { ViewName } from "../components/BarItem";
import type { PreviewFile } from "../components/FilePreview";
import { getDesktopOpenFilesBridge } from "../desktop";
import { registerFilePreviewHost } from "../file-preview-bridge";
import { registerImageLightboxHost, type ImageLightboxTarget } from "../image-lightbox-bridge";
import { findFileHandler, type FileHandlerDeclaration, type FileHandlerPlugin } from "../plugin-file-handlers";
import { canOpenInEditor } from "../editor-open-guard";

export interface PluginPreviewFile {
	file: PreviewFile;
	plugin: FileHandlerPlugin;
	declaration: FileHandlerDeclaration;
}

/** 管理文件预览、插件文件查看器与图片灯箱的打开/切换状态及全局宿主注册。 */
export function usePreviewOpenState(setView: (view: ViewName) => void) {
	const [previewFiles, setPreviewFiles] = useState<PreviewFile[] | null>(null);
	const [previewIndex, setPreviewIndex] = useState(0);
	const previewFile = previewFiles ? (previewFiles[previewIndex] ?? previewFiles[0] ?? null) : null;
	const [pluginFile, setPluginFile] = useState<PluginPreviewFile | null>(null);
	const previewOpenRef = useRef(false);
	const pluginFileOpenRef = useRef<PluginPreviewFile | null>(null);

	useEffect(() => {
		previewOpenRef.current = previewFiles !== null;
		pluginFileOpenRef.current = pluginFile;
	}, [previewFiles, pluginFile]);

	const openInVscodeEditor = useCallback(
		(path: string) => {
			if (!canOpenInEditor(path)) return;
			(window as { __piVscodeEditorPendingOpen?: string }).__piVscodeEditorPendingOpen = path;
			setView("plugin:vscode-editor");
			window.dispatchEvent(new CustomEvent("pi:open-in-vscode-editor", { detail: { path } }));
		},
		[setView],
	);

	const openFile = useCallback((path: string, name: string) => {
		const entry = findFileHandler(name);
		if (entry) {
			setPreviewFiles(null);
			setPluginFile({ file: { path, name }, plugin: entry.plugin, declaration: entry.declaration });
			return;
		}
		setPluginFile(null);
		setPreviewFiles([{ path, name }]);
		setPreviewIndex(0);
	}, []);

	const openFileList = useCallback((files: PreviewFile[], initialIndex = 0) => {
		const list = (Array.isArray(files) ? files : []).filter((f) => f && typeof f.path === "string" && f.path);
		if (list.length === 0) return;
		const clamped = Math.min(Math.max(0, initialIndex | 0), list.length - 1);
		const first = list[clamped] ?? list[0];
		const entry = list.length === 1 && first ? findFileHandler(first.name) : null;
		if (entry && first) {
			setPreviewFiles(null);
			setPluginFile({
				file: { path: first.path, name: first.name },
				plugin: entry.plugin,
				declaration: entry.declaration,
			});
			return;
		}
		setPluginFile(null);
		setPreviewFiles(list.map((f) => ({ path: f.path, name: f.name })));
		setPreviewIndex(clamped);
	}, []);

	useEffect(() => {
		registerFilePreviewHost({
			open: (f) => openFile(f.path, f.name),
			openList: (files, initialIndex) => openFileList(files, initialIndex ?? 0),
			isOpen: () => previewOpenRef.current || pluginFileOpenRef.current !== null,
		});
		return () => registerFilePreviewHost(null);
	}, [openFile, openFileList]);

	// 桌面壳：系统里双击关联文件（或在终端点链接）→ 主进程把绝对路径推过来，按扩展名派发
	useEffect(() => {
		const subscribe = getDesktopOpenFilesBridge();
		if (!subscribe) return;
		return subscribe(({ files }) => {
			for (const path of files) {
				const name = path.replace(/\\/g, "/").split("/").pop() || path;
				openFile(path, name);
			}
		});
	}, [openFile]);

	const [lightboxImage, setLightboxImage] = useState<ImageLightboxTarget | null>(null);
	const lightboxOpenRef = useRef(false);
	useEffect(() => {
		lightboxOpenRef.current = lightboxImage !== null;
	}, [lightboxImage]);
	useEffect(() => {
		registerImageLightboxHost({
			open: (target) => setLightboxImage(target),
			close: () => setLightboxImage(null),
			isOpen: () => lightboxOpenRef.current,
		});
		return () => registerImageLightboxHost(null);
	}, []);

	return {
		previewFiles,
		setPreviewFiles,
		previewIndex,
		setPreviewIndex,
		previewFile,
		pluginFile,
		setPluginFile,
		lightboxImage,
		setLightboxImage,
		openFile,
		openFileList,
		openInVscodeEditor,
	};
}
