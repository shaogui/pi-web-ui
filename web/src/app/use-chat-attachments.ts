import {
	useCallback,
	useEffect,
	useRef,
	useState,
	type Dispatch,
	type MutableRefObject,
	type SetStateAction,
} from "react";
import { splitQuotedPrompt } from "../../../server/text-quote.js";
import { useAppField, type AppSendContext } from "../app-globals";
import {
	composeToComposer,
	getComposerTarget,
	insertTextAtCursor,
	removeMentionFromComposer,
} from "../composer-bridge";
import { appendDraftAttachments } from "../composer-draft";
import { useT } from "../i18n";
import { fileToProcessedImage, isRasterImage, type ProcessedImage } from "../image-paste";
import type { ClientMessage, PromptAttachment } from "../types";
import { useComposerSessionReset } from "../use-composer-session";
import type { ChatState, Notice } from "../use-chat";
import { randomUuid } from "../uuid";

export interface PendingAttachment {
	path: string;
	name: string;
	mode?: "inline" | "reference" | "lines" | "page" | "conversation" | "quote" | "canvas" | "terminal";
	quote?: import("../types").TextQuote;
	terminalId?: string;
	conversationId?: string;
	sessionPath?: string;
	isDir?: boolean;
	lines?: { start: number; end: number };
	imageData?: string;
	mimeType?: string;
	fileData?: string;
	size?: number;
	key?: string;
}

function restoreQueuedDraftItems(text: string, setAttachments: Dispatch<SetStateAction<PendingAttachment[]>>): string {
	const parsed = splitQuotedPrompt(text);
	if (parsed.quotes?.length) {
		setAttachments((prev) =>
			appendDraftAttachments(
				prev,
				parsed.quotes.map((quote) => ({ path: "", name: "", mode: "quote", quote, key: randomUuid() })),
			),
		);
	}
	if (parsed.attachments?.length) {
		const restored = parsed.attachments
			.filter((att) => att.type !== "vision-bridge")
			.map((att) => ({
				path: att.path || att.url || "",
				name: att.name,
				mode: (att.type === "page"
					? "page"
					: att.type === "canvas"
						? "canvas"
						: att.type === "conversation"
							? "conversation"
							: att.lines
								? "lines"
								: "reference") as PromptAttachment["mode"],
				lines: att.lines,
				key: randomUuid(),
			}));
		if (restored.length) {
			setAttachments((prev) => appendDraftAttachments(prev, restored));
		}
	}
	return parsed.text;
}

/** 管理输入框附件、本地/图片上传、Native CLI 文件粘贴、队列撤回与中止恢复。 */
export function useChatAttachments({
	chat,
	send,
	pushNotice,
	setAttachments,
	nativeCliViewRef,
}: {
	chat: ChatState;
	send: (msg: ClientMessage, context?: AppSendContext) => boolean;
	pushNotice: (level: Notice["level"], text: string) => void;
	setAttachments: Dispatch<SetStateAction<PendingAttachment[]>>;
	nativeCliViewRef: MutableRefObject<boolean>;
}) {
	const t = useT();

	const attach = (
		path: string,
		name: string,
		mode: "inline" | "reference" | "lines" | "page" | "canvas",
		isDir = false,
		lines?: { start: number; end: number },
		silent = false,
	) => {
		if (nativeCliViewRef.current) {
			if (!composeToComposer({ attachments: [{ path, name, mode, isDir, ...(lines ? { lines } : {}) }] }))
				pushNotice("warning", t("nativeCliDisconnected"));
			return;
		}
		const key = `${path}|${mode}|${lines ? `${lines.start}-${lines.end}` : ""}`;
		setAttachments((prev) =>
			prev.some((a) => `${a.path}|${a.mode}|${a.lines ? `${a.lines.start}-${a.lines.end}` : ""}` === key)
				? prev
				: [...prev, { path, name, mode, isDir, ...(lines ? { lines } : {}) }],
		);
		const mention = mode === "page" || mode === "canvas" ? name : path;
		if (!silent && mention && !nativeCliViewRef.current) {
			insertTextAtCursor(`@${mention} `);
		}
	};

	const removeAttachment = (pathOrKey: string) => {
		let removedName = "";
		setAttachments((prev) =>
			prev.filter((a) => {
				const isHit = a.key
					? a.key === pathOrKey
					: a.mode === "conversation"
						? `conv|${a.conversationId ?? ""}|${a.sessionPath ?? ""}` === pathOrKey
						: a.path === pathOrKey;
				if (isHit && !removedName)
					removedName = a.mode === "page" || a.mode === "conversation" || a.mode === "canvas" ? a.name : a.path;
				return !isHit;
			}),
		);
		if (removedName) {
			removeMentionFromComposer(`@${removedName}`);
		}
	};

	const chatUploadMaxMb = useAppField("chatUploadMaxMb");
	const [attachmentProgress, setAttachmentProgress] = useState<Record<string, { name: string; percent?: number }>>({});
	const preparationId = useRef(0);
	const pasteImageId = useRef(0);
	const lastVisionWarn = useRef(0);

	const attachImage = useCallback(
		(img: ProcessedImage) => {
			const now = Date.now();
			if (chat.state?.model && !chat.state.model.vision) {
				if (now - lastVisionWarn.current > 10000) {
					lastVisionWarn.current = now;
					pushNotice("warning", t("imageNotSupported"));
				}
			}
			const key = `paste-${++pasteImageId.current}`;
			setAttachments((prev) => [
				...prev,
				{
					path: "",
					key,
					name: img.name,
					imageData: img.data,
					mimeType: img.mimeType,
				},
			]);
		},
		[chat.state?.model, pushNotice, setAttachments, t],
	);

	const addImageFiles = useCallback(
		async (files: File[]) => {
			for (const f of files) {
				if (f.size > chatUploadMaxMb * 1024 * 1024) {
					pushNotice("warning", t("fileTooLarge", { name: f.name, size: chatUploadMaxMb }));
					continue;
				}
				const id = String(++preparationId.current);
				setAttachmentProgress((prev) => ({ ...prev, [id]: { name: f.name } }));
				try {
					const img = await fileToProcessedImage(f);
					if (!img) pushNotice("error", t("imageLoadFailed", { name: f.name }));
					else attachImage(img);
				} catch {
					pushNotice("error", t("imageLoadFailed", { name: f.name }));
				} finally {
					setAttachmentProgress((prev) => {
						const next = { ...prev };
						delete next[id];
						return next;
					});
				}
			}
		},
		[attachImage, pushNotice, t, chatUploadMaxMb],
	);

	const MAX_UPLOAD_BYTES = chatUploadMaxMb * 1024 * 1024;
	const uploadId = useRef(0);
	const attachLocalFile = useCallback(
		async (f: File) => {
			if (f.size > MAX_UPLOAD_BYTES) {
				pushNotice("warning", t("fileTooLarge", { name: f.name, size: MAX_UPLOAD_BYTES / 1024 / 1024 }));
				return;
			}
			const id = String(++preparationId.current);
			setAttachmentProgress((prev) => ({ ...prev, [id]: { name: f.name, percent: 0 } }));
			let base64: string;
			try {
				const dataUrl = await new Promise<string>((res, rej) => {
					const r = new FileReader();
					r.onprogress = (event) => {
						if (event.lengthComputable)
							setAttachmentProgress((prev) => ({
								...prev,
								[id]: { name: f.name, percent: Math.round((event.loaded / event.total) * 100) },
							}));
					};
					r.onload = () => res(r.result as string);
					r.onerror = () => rej(r.error ?? new Error("read failed"));
					r.onabort = () => rej(new Error("read aborted"));
					r.readAsDataURL(f);
				});
				base64 = dataUrl.replace(/^data:[^;]*;base64,/, "");
			} catch {
				pushNotice("error", t("fileLoadFailed", { name: f.name }));
				return;
			} finally {
				setAttachmentProgress((prev) => {
					const next = { ...prev };
					delete next[id];
					return next;
				});
			}
			const key = `upload-${++uploadId.current}`;
			setAttachments((prev) => [
				...prev,
				{
					path: "",
					key,
					name: f.name,
					fileData: base64,
					size: f.size,
					mimeType: f.type || undefined,
				},
			]);
		},
		[MAX_UPLOAD_BYTES, pushNotice, setAttachments, t],
	);

	const addLocalFiles = useCallback(
		async (files: File[]) => {
			for (const f of files) {
				if (isRasterImage(f.type)) {
					await addImageFiles([f]);
				} else {
					await attachLocalFile(f);
				}
			}
		},
		[addImageFiles, attachLocalFile],
	);

	const addNativeCliFiles = useCallback(
		async (files: File[]) => {
			const target = getComposerTarget();
			if (!target) {
				pushNotice("warning", t("nativeCliDisconnected"));
				return;
			}
			for (const file of files) {
				if (file.size > MAX_UPLOAD_BYTES) {
					pushNotice("warning", t("fileTooLarge", { name: file.name, size: chatUploadMaxMb }));
					continue;
				}
				try {
					const fileData = await new Promise<string>((resolve, reject) => {
						const reader = new FileReader();
						reader.onload = () => resolve(String(reader.result).replace(/^data:[^;]*;base64,/, ""));
						reader.onerror = () => reject(reader.error);
						reader.onabort = () => reject(new Error("read aborted"));
						reader.readAsDataURL(file);
					});
					if (
						!target.compose({
							attachments: [{ path: "", name: file.name, fileData, size: file.size, mimeType: file.type || undefined }],
						})
					)
						pushNotice("error", t("fileLoadFailed", { name: file.name }));
				} catch {
					pushNotice("error", t("fileLoadFailed", { name: file.name }));
				}
			}
		},
		[MAX_UPLOAD_BYTES, chatUploadMaxMb, pushNotice, t],
	);

	useEffect(() => {
		const result = chat.nativeCliPasteResult;
		if (result && !result.ok) pushNotice("error", t("nativeCliPasteFailed", { error: result.error ?? "" }));
	}, [chat.nativeCliPasteResult, pushNotice, t]);

	const onEditMessage = useCallback(
		(messageId: string, text: string, editAttachments?: PromptAttachment[]) => {
			send({ type: "edit_message", messageId, text, attachments: editAttachments });
		},
		[send],
	);

	const onRemoveQueued = useCallback(
		(kind: "steer" | "followUp", text: string, index: number, id?: string) => {
			send({ type: "queue_remove", kind, text, index, id });
		},
		[send],
	);

	const [recallDrafts, setRecallDrafts] = useState<{ text: string; seq: number }[]>([]);
	const recallSeqRef = useRef(0);
	const onRecallQueued = useCallback(
		(kind: "steer" | "followUp", text: string, index: number, id?: string) => {
			send({ type: "queue_remove", kind, text, index, id });
			recallSeqRef.current += 1;
			const cleanText = restoreQueuedDraftItems(text, setAttachments);
			setRecallDrafts((prev) => [...prev.slice(-9), { text: cleanText, seq: recallSeqRef.current }]);
		},
		[send, setAttachments],
	);

	const clearAttachments = useCallback(() => setAttachments([]), [setAttachments]);
	const [userPromptNonce, setUserPromptNonce] = useState(0);
	const handleSent = useCallback(() => {
		clearAttachments();
		setUserPromptNonce((n) => n + 1);
	}, [clearAttachments]);

	const handleAbort = useCallback(() => {
		const queuedSteer = chat.state?.queue?.steering ?? [];
		const queuedFollow = chat.state?.queue?.followUp ?? [];
		for (const q of [...queuedSteer, ...queuedFollow]) {
			recallSeqRef.current += 1;
			const cleanText = restoreQueuedDraftItems(q, setAttachments);
			setRecallDrafts((prev) => [...prev.slice(-9), { text: cleanText, seq: recallSeqRef.current }]);
		}
		send({ type: "abort" });
	}, [chat.state?.queue?.steering, chat.state?.queue?.followUp, send, setAttachments]);

	useComposerSessionReset(chat.state?.sessionId ?? "", clearAttachments);

	// eslint-disable-next-line react-hooks/exhaustive-deps -- removeAttachment 只依赖 setAttachments（稳定）
	const removeAttachmentCb = useCallback(removeAttachment, []);
	const annotateImageCb = useCallback(
		async (target: PendingAttachment, dataUrl: string) => {
			if (!dataUrl.startsWith("data:image/png;base64,")) throw new Error("Invalid annotated image");
			const blob = await (await fetch(dataUrl)).blob();
			const name = `${target.name.replace(/\.[^.]+$/, "").replace(/-annotated$/, "")}-annotated`;
			const processed = await fileToProcessedImage(new File([blob], `${name}.png`, { type: "image/png" }));
			if (!processed || processed.size > 2 * 1024 * 1024)
				throw new Error("Annotated image exceeds the attachment limit");
			const ext = processed.mimeType === "image/jpeg" ? "jpg" : processed.mimeType === "image/webp" ? "webp" : "png";
			const replacement: PendingAttachment = {
				path: "",
				name: `${name}.${ext}`,
				key: target.key || randomUuid(),
				imageData: processed.data,
				mimeType: processed.mimeType,
				size: processed.size,
			};
			setAttachments((prev) => prev.map((item) => (item === target ? replacement : item)));
		},
		[setAttachments],
	);
	const searchFilesCb = useCallback(
		(reqId: number, query: string) => send({ type: "search_files", reqId, query }),
		[send],
	);
	const addPathAttachmentCb = useCallback(
		(a: {
			path: string;
			name: string;
			mode?: "inline" | "reference" | "lines" | "page" | "canvas";
			isDir?: boolean;
			lines?: { start: number; end: number };
			silent?: boolean;
		}) => attach(a.path, a.name, a.mode ?? "reference", a.isDir ?? false, a.lines, a.silent ?? false),
		// eslint-disable-next-line react-hooks/exhaustive-deps -- attach 只用 setAttachments（稳定），跟随其余 Cb 同口径
		[],
	);

	return {
		attach,
		removeAttachment,
		attachmentProgress,
		addImageFiles,
		addLocalFiles,
		addNativeCliFiles,
		onEditMessage,
		onRemoveQueued,
		recallDrafts,
		onRecallQueued,
		userPromptNonce,
		handleSent,
		handleAbort,
		removeAttachmentCb,
		annotateImageCb,
		addImageFilesCb: addImageFiles,
		addLocalFilesCb: addLocalFiles,
		searchFilesCb,
		addPathAttachmentCb,
	};
}
