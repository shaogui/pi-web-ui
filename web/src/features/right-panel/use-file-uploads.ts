import { useCallback, useEffect, useRef, useState } from "react";
import type { ClientMessage } from "../../types";
import { useAppField } from "../../app-globals";
import { useT } from "../../i18n";

export interface FileUploadProgress {
	id: string;
	name: string;
	dir: string;
	phase: "reading" | "waiting" | "unknown" | "success" | "error";
	percent: number;
	error?: string;
}

interface UseFileUploadsParams {
	panelSend: (msg: ClientMessage) => boolean | void;
	onNotice: (level: "info" | "warning" | "error", text: string) => void;
}

/**
 * 管理工作区文件上传进度读取、WebSocket 回执监听与断连状态迁移。
 */
export function useFileUploads({ panelSend, onNotice }: UseFileUploadsParams) {
	const t = useT();
	const workspaceUploadMaxMb = useAppField("workspaceUploadMaxMb");
	const WS_UPLOAD_MAX_BYTES = workspaceUploadMaxMb * 1024 * 1024;
	const [fileUploads, setFileUploads] = useState<FileUploadProgress[]>([]);
	const connectionStatus = useAppField("status");

	useEffect(() => {
		if (connectionStatus === "open") return;
		setFileUploads((rows) =>
			rows.some((row) => row.phase === "waiting")
				? rows.map((row) => (row.phase === "waiting" ? { ...row, phase: "unknown" } : row))
				: rows,
		);
	}, [connectionStatus]);

	const uploadReaders = useRef(new Map<string, FileReader>());
	useEffect(() => {
		const onResult = (event: Event) => {
			const result = (event as CustomEvent<unknown>).detail;
			if (!result || typeof result !== "object") return;
			const { uploadId, ok, error } = result as Record<string, unknown>;
			if (typeof uploadId !== "string" || typeof ok !== "boolean") return;
			setFileUploads((rows) =>
				rows.map((row) =>
					row.id === uploadId && (row.phase === "waiting" || row.phase === "unknown")
						? { ...row, phase: ok ? "success" : "error", error: typeof error === "string" ? error : undefined }
						: row,
				),
			);
		};
		window.addEventListener("pi:file-upload-result", onResult);
		const readers = uploadReaders.current;
		return () => {
			window.removeEventListener("pi:file-upload-result", onResult);
			for (const reader of readers.values()) {
				reader.onload = reader.onprogress = reader.onerror = reader.onabort = null;
				reader.abort();
			}
			readers.clear();
		};
	}, []);

	const uploadFilesTo = useCallback(
		(dir: string, files: File[]) => {
			for (const f of files) {
				if (f.size > WS_UPLOAD_MAX_BYTES) {
					onNotice("warning", t("fileTooLarge", { name: f.name, size: WS_UPLOAD_MAX_BYTES / 1024 / 1024 }));
					continue;
				}
				const id = crypto.randomUUID();
				const update = (patch: Partial<FileUploadProgress>) =>
					setFileUploads((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
				setFileUploads((rows) => [...rows, { id, name: f.name, dir, phase: "reading", percent: 0 }]);
				const fr = new FileReader();
				uploadReaders.current.set(id, fr);
				const readFailed = () => {
					uploadReaders.current.delete(id);
					update({ phase: "error", error: t("fileUploadReadFailed", { name: f.name }) });
				};
				fr.onprogress = (event) => {
					if (event.lengthComputable && event.total > 0) {
						update({ percent: Math.min(100, Math.floor((event.loaded / event.total) * 100)) });
					}
				};
				fr.onerror = readFailed;
				fr.onabort = readFailed;
				fr.onload = () => {
					uploadReaders.current.delete(id);
					if (typeof fr.result !== "string" || !fr.result.includes(",")) {
						readFailed();
						return;
					}
					const b64 = fr.result.slice(fr.result.indexOf(",") + 1);
					update({ phase: "waiting", percent: 100 });
					try {
						if (panelSend({ type: "upload_file", dirPath: dir, name: f.name, data: b64, uploadId: id })) return;
					} catch {}
					update({ phase: "error", error: t("fileUploadSendFailed", { name: f.name }) });
				};
				try {
					fr.readAsDataURL(f);
				} catch {
					readFailed();
				}
			}
		},
		[panelSend, onNotice, t, WS_UPLOAD_MAX_BYTES],
	);

	return {
		fileUploads,
		setFileUploads,
		uploadFilesTo,
	};
}
