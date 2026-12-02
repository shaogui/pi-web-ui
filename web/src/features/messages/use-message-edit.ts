import { useEffect, useRef, useState } from "react";
import { readTextQuote } from "../../../../server/text-quote.js";
import { appSend, useAppField } from "../../app-globals";
import { appResourceUrl } from "../../base-url";
import { useT } from "../../i18n";
import { fileToProcessedImage, isRasterImage } from "../../image-paste";
import type { EditPromptAttachment } from "../../question-attachments";
import type { SkillBlock } from "../../skill-block";
import type { PromptAttachment, UiMessage } from "../../types";
import { asText } from "./message-helpers";

export interface UseMessageEditOptions {
	message: UiMessage;
	streaming: boolean;
	isEmptyStreaming: boolean;
	readOnly: boolean;
	onEdit?: (messageId: string, text: string, attachments?: PromptAttachment[]) => void;
	onRollbackEdit?: (messageId: string) => void;
	canRollbackEdit: boolean;
	questionAttachments?: PromptAttachment[];
	skillBlock: SkillBlock | null;
	editRequest?: object;
}

export function useMessageEdit({
	message,
	streaming,
	isEmptyStreaming,
	readOnly,
	onEdit,
	onRollbackEdit,
	canRollbackEdit,
	questionAttachments,
	skillBlock,
	editRequest,
}: UseMessageEditOptions) {
	const t = useT();
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState("");
	const [editAttachments, setEditAttachments] = useState<PromptAttachment[]>([]);
	const [editDragOver, setEditDragOver] = useState(false);
	const chatUploadMaxMb = useAppField("chatUploadMaxMb");
	const engine = useAppField("engine");
	const editReadId = useRef(0);
	const [editReads, setEditReads] = useState<{ id: number; name: string; percent: number | null }[]>([]);
	const finishEditRead = (id: number) => setEditReads((prev) => prev.filter((read) => read.id !== id));
	const [editNotice, setEditNotice] = useState<string | null>(null);
	const editNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(
		() => () => {
			if (editNoticeTimer.current) clearTimeout(editNoticeTimer.current);
		},
		[],
	);

	const pushEditNotice = (msg: string) => {
		setEditNotice(msg);
		if (editNoticeTimer.current) clearTimeout(editNoticeTimer.current);
		editNoticeTimer.current = setTimeout(() => setEditNotice((cur) => (cur === msg ? null : cur)), 4000);
	};

	const canEdit = !readOnly && message.role === "user" && !streaming && !isEmptyStreaming && !!onEdit;
	const canDelete =
		!readOnly && engine === "pi" && !streaming && !editing && (message.role === "user" || message.role === "assistant");
	const deleteMessage = () => {
		if (canDelete) appSend({ type: "delete_message", messageId: message.id });
	};

	const addEditImageFiles = async (files: File[]) => {
		const added: PromptAttachment[] = [];
		for (const f of files) {
			if (!isRasterImage(f.type)) continue;
			if (f.size > chatUploadMaxMb * 1024 * 1024) {
				pushEditNotice(t("fileTooLarge", { name: f.name, size: chatUploadMaxMb }));
				continue;
			}
			const id = ++editReadId.current;
			setEditReads((prev) => [...prev, { id, name: f.name, percent: null }]);
			try {
				const img = await fileToProcessedImage(f);
				if (!img) {
					pushEditNotice(t("fileLoadFailed", { name: f.name }));
					continue;
				}
				added.push({
					path: "",
					imageData: img.data,
					mimeType: img.mimeType,
					name: img.name,
				});
			} catch {
				pushEditNotice(t("fileLoadFailed", { name: f.name }));
			} finally {
				finishEditRead(id);
			}
		}
		if (added.length > 0) setEditAttachments((prev) => [...prev, ...added]);
	};

	const addEditFile = async (f: File) => {
		if (f.size > chatUploadMaxMb * 1024 * 1024) {
			pushEditNotice(t("fileTooLarge", { name: f.name, size: chatUploadMaxMb }));
			return;
		}
		const id = ++editReadId.current;
		setEditReads((prev) => [...prev, { id, name: f.name, percent: 0 }]);
		let base64: string;
		try {
			const dataUrl = await new Promise<string>((res, rej) => {
				const r = new FileReader();
				r.onload = () => res(r.result as string);
				r.onerror = () => rej(r.error ?? new Error("read failed"));
				r.onabort = () => rej(new Error("read aborted"));
				r.onprogress = (event) => {
					const percent =
						event.lengthComputable && event.total > 0
							? Math.min(100, Math.round((event.loaded / event.total) * 100))
							: null;
					setEditReads((prev) => prev.map((read) => (read.id === id ? { ...read, percent } : read)));
				};
				r.readAsDataURL(f);
			});
			base64 = dataUrl.replace(/^data:[^;]*;base64,/, "");
		} catch {
			pushEditNotice(t("fileLoadFailed", { name: f.name }));
			return;
		} finally {
			finishEditRead(id);
		}
		setEditAttachments((prev) => [
			...prev,
			{
				path: "",
				fileData: base64,
				name: f.name,
				size: f.size,
				mimeType: f.type || undefined,
			},
		]);
	};

	const addEditDropFiles = async (files: File[]) => {
		const imgs: File[] = [];
		for (const f of files) {
			if (isRasterImage(f.type)) imgs.push(f);
			else void addEditFile(f);
		}
		if (imgs.length > 0) await addEditImageFiles(imgs);
	};

	const [resending, setResending] = useState(false);
	const resendPending = useRef(false);
	const resend = async (text: string, attachments: EditPromptAttachment[]) => {
		if (resendPending.current) return;
		if (!attachments.some((att) => att.imageUrl)) {
			onEdit?.(message.id, text, attachments.length ? attachments : undefined);
			setEditing(false);
			return;
		}
		resendPending.current = true;
		setResending(true);
		try {
			const restored = await Promise.all(
				attachments.map(async ({ imageUrl, ...att }) => {
					if (!imageUrl) return att;
					const response = await fetch(appResourceUrl(imageUrl));
					if (!response.ok) throw new Error(`Image load failed: ${response.status}`);
					const blob = await response.blob();
					const dataUrl = await new Promise<string>((resolve, reject) => {
						const reader = new FileReader();
						reader.onload = () => resolve(String(reader.result));
						reader.onerror = () => reject(reader.error);
						reader.readAsDataURL(blob);
					});
					return { ...att, imageData: dataUrl.slice(dataUrl.indexOf(",") + 1), mimeType: blob.type || att.mimeType };
				}),
			);
			onEdit?.(message.id, text, restored.length ? restored : undefined);
			setEditing(false);
		} catch {
			setEditing(true);
			pushEditNotice(t("fileLoadFailed", { name: attachments.find((att) => att.imageUrl)?.name ?? "image" }));
		} finally {
			resendPending.current = false;
			setResending(false);
		}
	};

	const directReask = () => {
		const text = skillBlock
			? "/skill:" + skillBlock.name + (skillBlock.userMessage ? " " + skillBlock.userMessage : "")
			: message.content
					.map((b) => asText(b)?.text ?? "")
					.filter(Boolean)
					.join("\n");
		const trimmed = text.trim();
		const hasAttachments = Boolean(questionAttachments && questionAttachments.length > 0);
		if (!trimmed && !hasAttachments) return;
		setDraft(trimmed);
		setEditAttachments(questionAttachments ?? []);
		void resend(trimmed, questionAttachments ?? []);
	};

	const startEdit = () => {
		setDraft(
			skillBlock
				? `/skill:${skillBlock.name}${skillBlock.userMessage ? ` ${skillBlock.userMessage}` : ""}`
				: message.content
						.map((b) => asText(b)?.text ?? "")
						.filter(Boolean)
						.join("\n"),
		);
		setEditAttachments(questionAttachments ?? []);
		setEditing(true);
	};

	useEffect(() => {
		if (editRequest && canEdit) startEdit();
	}, [editRequest]);

	const rollbackEdit = () => {
		if (canEdit) startEdit();
		else onRollbackEdit?.(message.id);
	};
	const canRollback = !readOnly && !streaming && !editing && (canEdit || canRollbackEdit);
	const submitEdit = () => {
		const text = draft.trim();
		if (!text && !editAttachments.some((a) => a.mode === "quote" && readTextQuote(a.quote))) return;
		void resend(text, editAttachments);
	};

	return {
		editing,
		setEditing,
		draft,
		setDraft,
		editAttachments,
		setEditAttachments,
		editDragOver,
		setEditDragOver,
		editReads,
		editNotice,
		resending,
		canEdit,
		canDelete,
		canRollback,
		deleteMessage,
		addEditImageFiles,
		addEditDropFiles,
		directReask,
		startEdit,
		rollbackEdit,
		submitEdit,
	};
}
