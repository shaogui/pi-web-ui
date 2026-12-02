import type { RefObject } from "react";
import { FiCpu } from "react-icons/fi";
import { appResourceCrossOrigin } from "../../base-url";
import { attachmentKey } from "../../composer-gate";
import { TextQuoteCard } from "../../components/TextQuoteCard";
import { openFilePreview } from "../../file-preview-bridge";
import { useT } from "../../i18n";
import { openImageLightbox } from "../../image-lightbox-bridge";
import type { TextQuote } from "../../types";
import { resolveWorkspaceFileUrl } from "../../workspace-file-url";

export interface ComposerAttachmentItem {
	path: string;
	name: string;
	mode?: "inline" | "reference" | "lines" | "page" | "conversation" | "quote" | "canvas" | "terminal";
	quote?: TextQuote;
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

export interface ComposerAttachmentChipsProps {
	attachRowRef: RefObject<HTMLDivElement | null>;
	attachments: ComposerAttachmentItem[];
	botDraftMode: boolean;
	onCancelBotDraft: () => void;
	onRemoveAttachment: (key: string) => void;
	onAnnotateImage?: (attachment: ComposerAttachmentItem, dataUrl: string) => void | Promise<void>;
}

export function ComposerAttachmentChips({
	attachRowRef,
	attachments,
	botDraftMode,
	onCancelBotDraft,
	onRemoveAttachment,
	onAnnotateImage,
}: ComposerAttachmentChipsProps) {
	const t = useT();
	if (attachments.length === 0 && !botDraftMode) return null;

	return (
		<div className="attach-row" ref={attachRowRef}>
			{botDraftMode && (
				<span className="attach-chip is-bot-draft">
					<FiCpu size={12} className="attach-bot-icon" aria-hidden="true" />
					<span className="attach-label">{t("agentBotsComposerBadge")}</span>
					<button
						type="button"
						className="attach-remove"
						title={t("agentBotsCreateCancel")}
						aria-label={t("agentBotsCreateCancel")}
						onClick={onCancelBotDraft}
					>
						×
					</button>
				</span>
			)}
			{attachments.map((a) => {
				if (a.mode === "quote" && a.quote) {
					return <TextQuoteCard key={a.key} quote={a.quote} onRemove={() => onRemoveAttachment(attachmentKey(a))} />;
				}
				const isImage = Boolean(a.imageData || (a.path && /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(a.path)));
				const isFile = Boolean(
					a.path && !a.isDir && a.mode !== "conversation" && a.mode !== "page" && a.mode !== "canvas",
				);
				const isPreviewable = Boolean(a.imageData || isFile);
				const imgSrc = a.imageData
					? a.imageData.startsWith("data:")
						? a.imageData
						: `data:${a.mimeType ?? "image/png"};base64,${a.imageData}`
					: isImage && a.path
						? resolveWorkspaceFileUrl(a.path)
						: undefined;
				const handlePreview = () => {
					if (imgSrc) {
						openImageLightbox({
							src: imgSrc,
							alt: a.name,
							onSaveAnnotation: onAnnotateImage ? (dataUrl) => onAnnotateImage(a, dataUrl) : undefined,
						});
					} else if (isFile && a.path) {
						openFilePreview({ path: a.path, name: a.name });
					}
				};
				const baseTitle = a.imageData
					? t("attachImage", { name: a.name })
					: a.fileData
						? t("attachFile", { name: a.name })
						: a.isDir
							? t("folderRef", { path: a.path })
							: a.mode === "page"
								? t("attachPage", { name: a.name })
								: a.mode === "canvas"
									? `${t("canvasTab")} · ${a.name}`
									: a.mode === "terminal"
										? t("attachTerminal", { name: a.name })
										: a.mode === "conversation"
											? t("attachConversation", { name: a.name })
											: a.mode === "reference"
												? t("refOnly", { path: a.path })
												: a.mode === "lines" && a.lines
													? t("attachLines", {
															path: a.path,
															start: a.lines.start,
															end: a.lines.end,
														})
													: t("attachContent", { path: a.path });
				return (
					<span
						key={
							a.key ??
							(a.mode === "conversation"
								? `conv|${a.conversationId ?? ""}|${a.sessionPath ?? ""}`
								: `${a.path}|${a.mode}|${a.lines ? `${a.lines.start}-${a.lines.end}` : ""}`)
						}
						className={`attach-chip ${a.imageData ? "image" : a.fileData ? "file" : a.mode}${isPreviewable ? " previewable" : ""}`}
						title={baseTitle + (isPreviewable ? ` (${isImage ? t("toolImageZoom") : t("fileOpenPreview")})` : "")}
						onClick={isPreviewable ? handlePreview : undefined}
						role={isPreviewable ? "button" : undefined}
						tabIndex={isPreviewable ? 0 : undefined}
						onKeyDown={
							isPreviewable
								? (e) => {
										if (e.key === "Enter" || e.key === " ") {
											e.preventDefault();
											handlePreview();
										}
									}
								: undefined
						}
					>
						{imgSrc ? (
							<img crossOrigin={appResourceCrossOrigin(imgSrc)} src={imgSrc} alt={a.name} className="attach-thumb" />
						) : a.fileData ? (
							"📄"
						) : a.isDir ? (
							"📁"
						) : a.mode === "page" ? (
							"🌐"
						) : a.mode === "canvas" ? (
							"◇"
						) : a.mode === "terminal" ? (
							"🖥"
						) : a.mode === "conversation" ? (
							"💬"
						) : a.mode === "reference" ? (
							"🔗"
						) : (
							"📎"
						)}
						<span className="attach-label" title={a.name}>
							{a.name}
						</span>
						{a.mode === "lines" && a.lines && (
							<span className="attach-range">
								L{a.lines.start}-{a.lines.end}
							</span>
						)}
						<button
							type="button"
							className="attach-remove"
							title={t("removeAttachment")}
							onClick={(e) => {
								e.stopPropagation();
								onRemoveAttachment(attachmentKey(a));
							}}
						>
							×
						</button>
					</span>
				);
			})}
		</div>
	);
}
