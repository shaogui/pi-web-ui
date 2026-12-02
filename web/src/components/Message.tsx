import { Fragment, memo, useMemo, useRef } from "react";
import { FiChevronUp, FiEdit3, FiImage, FiRefreshCw, FiX } from "react-icons/fi";
import type { PromptAttachment, TextQuote, ToolStatus, UiMessage } from "../types";
import { readTextQuote } from "../../../server/text-quote.js";
import { TextQuoteCard } from "./TextQuoteCard";
import { Markdown, PluginWidgetBlock } from "./Markdown";
import { BgTaskNotificationCard } from "./BgTaskNotificationCard";
import { BG_TASK_NOTIFICATION_TYPE, bgTaskFromMessage } from "../bg-task-notification";
import { appResourceCrossOrigin, appResourceUrl } from "../base-url";
import type { EditPromptAttachment } from "../question-attachments";
import { useI18n, useT } from "../i18n";
import { parseSkillBlock } from "../skill-block";
import { isRasterImage } from "../image-paste";
import { openImageLightbox } from "../image-lightbox-bridge";
import { openFilePreview } from "../file-preview-bridge";
import { toggleExportImageSelect, useExportImage } from "../export-image-state";
import { hasMessageWidget } from "../plugin-fence";
import type { UiSlotEntry } from "../ui-slots";
import { isAbortedTurn } from "../aborted-turn";

import { AttachmentCard, CompactionCard, SkillCard } from "../features/messages/blocks/AuxCards";
import { Block } from "../features/messages/blocks/ContentBlock";
import { useMessageActions } from "../features/messages/use-message-actions";
import { useMessageEdit } from "../features/messages/use-message-edit";
import {
	asBash,
	asImage,
	asText,
	asThinking,
	asToolCall,
	editAttKind,
	editAttLabel,
	formatTime,
	MODEL_ERROR_KIND_KEYS,
	parseCollabMessage,
	roleLabel,
	slotIcon,
	stripInlineMarkers,
	syncKnownInlineMarkers,
	type CollabMeta,
} from "../features/messages/message-helpers";

export {
	asBash,
	asImage,
	asText,
	asThinking,
	asToolCall,
	parseCollabMessage,
	roleLabel,
	slotIcon,
	stripInlineMarkers,
	syncKnownInlineMarkers,
	type CollabMeta,
};

interface MessageProps {
	message: UiMessage;
	toolResults: ReadonlyMap<string, UiMessage>;
	liveOutputs: ReadonlyMap<string, { toolName: string; text: string }>;
	toolStatuses: ReadonlyMap<string, ToolStatus>;
	streaming: boolean;
	isLast: boolean;
	onEdit?: (messageId: string, text: string, attachments?: PromptAttachment[]) => void;
	questionAttachments?: PromptAttachment[];
	messageLabel?: string;
	onRollbackEdit?: (messageId: string) => void;
	canRollbackEdit?: boolean;
	editRequest?: object;
	onKillBash?: () => void;
	onRetry?: () => void;
	onCollapse?: (messageId: string) => void;

	qnIndex?: number;
	qnActive?: boolean;
	onJump?: (messageId: string) => void;
	thinkingWrap?: boolean;
	toolsWrap?: boolean;
	toolImages?: boolean;
	searchActive?: boolean;
	autoExpand?: boolean;
	hideProcessBlocks?: boolean;

	uiMessageActions?: UiSlotEntry[];
	uiContextMessage?: UiSlotEntry[];
	uiContextToolCall?: UiSlotEntry[];
	uiToolCardFooter?: UiSlotEntry[];
	onUiAction?: (item: UiSlotEntry, value?: string) => void;
	readOnly?: boolean;
}

export const Message = memo(function Message({
	message,
	toolResults,
	liveOutputs,
	toolStatuses,
	streaming,
	isLast,
	onEdit,
	onKillBash,
	onRetry,
	onCollapse,
	questionAttachments,
	messageLabel,
	onRollbackEdit,
	canRollbackEdit = false,
	editRequest,

	qnIndex,
	qnActive,
	onJump,
	thinkingWrap,
	toolsWrap,
	toolImages,
	searchActive,
	autoExpand,
	hideProcessBlocks = false,
	uiMessageActions,
	uiContextMessage,
	uiContextToolCall,
	uiToolCardFooter,
	onUiAction,
	readOnly = false,
}: MessageProps) {
	const t = useT();
	const isEmptyStreaming = streaming && isLast && message.role === "assistant" && message.content.length === 0;
	const userText = message.content
		.map((b) => asText(b)?.text ?? "")
		.filter(Boolean)
		.join("\n");
	const skillBlock = message.role === "user" ? parseSkillBlock(userText) : null;
	const {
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
	} = useMessageEdit({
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
	});
	const exportImage = useExportImage();
	const { canCopyWhole, onMsgContextMenu, renderMessageActions } = useMessageActions({
		message,
		streaming,
		readOnly,
		editing,
		canEdit,
		canDelete,
		canRollback,
		directReask,
		startEdit,
		rollbackEdit,
		deleteMessage,
		uiMessageActions,
		uiContextMessage,
		onUiAction,
	});
	const copyAllowed = uiMessageActions
		? uiMessageActions.some((e) => e?.id === "host:msg-copy" && e.hidden !== true)
		: true;
	const cardRef = useRef<HTMLDivElement>(null);

	if (message.role === "toolResult") return null;
	if (message.role === "system") return null;
	if (message.role === "compactionSummary") {
		return (
			<CompactionCard
				message={message}
				forceOpen={searchActive}
				autoExpand={autoExpand}
				renderMessage={renderCompactedMessage}
			/>
		);
	}
	const isBgJobDone = message.role === "custom" && message.customType === "background-job-done";
	const bgJobDetails = (isBgJobDone ? (message.details ?? null) : null) as {
		jobId?: string;
		ok?: boolean;
		exitCode?: number | null;
		reason?: string;
		reasonText?: string;
		reasonEn?: string;
		command?: string;
		logPath?: string;
		tail?: string;
	} | null;
	const isFileAttachment = message.role === "custom" && message.customType === "file";
	const fileQuote =
		isFileAttachment && (message.details as { mode?: string })?.mode === "quote"
			? readTextQuote((message.details as { quote?: unknown }).quote)
			: null;
	const quoteValues = (message.details as { quotes?: unknown[] })?.quotes;
	const messageQuotes: TextQuote[] =
		message.role === "user" && Array.isArray(quoteValues)
			? quoteValues.map(readTextQuote).filter((q): q is TextQuote => q !== null)
			: [];
	const queuedAtts = (
		message.details as
			| {
					attachments?: {
						type: string;
						name: string;
						path?: string;
						url?: string;
						lines?: { start: number; end: number };
					}[];
			  }
			| undefined
	)?.attachments;
	const messageAttachments =
		message.role === "user" && Array.isArray(queuedAtts)
			? queuedAtts.filter((a) => a.type !== "image" || !message.content.some((b) => b.type === "image"))
			: [];
	const questionText = skillBlock
		? (skillBlock.userMessage ?? `skill:${skillBlock.name}`)
		: userText.split("\n").join(" ").trim();

	const isGoalReview =
		message.role === "custom" && (message.customType === "goal-review" || message.customType === "goal-wizard");
	const isGoalWizard = message.role === "custom" && message.customType === "goal-wizard";
	const isCustomWidget =
		message.role === "custom" &&
		!!message.customType &&
		message.customType !== "file" &&
		!isGoalReview &&
		hasMessageWidget(message.customType);
	const widgetPayload = isCustomWidget
		? JSON.stringify({ customType: message.customType, details: message.details ?? {} })
		: "";

	const exportSelected = exportImage.open && exportImage.selectedIds.includes(message.id);
	const showExportCheck = exportImage.open && canCopyWhole;
	const exportForceThinking = exportSelected && exportImage.includeThinking;
	const exportForceTools = exportSelected && exportImage.includeTools;

	const showMessageActions = !editing && (message.role === "user" || canCopyWhole);

	const anchorIndex = useMemo(() => {
		if (message.role !== "assistant") return -1;
		for (let i = message.content.length - 1; i >= 0; i--) if (asText(message.content[i])) return i;
		return -1;
	}, [message.role, message.content]);

	const bgTaskNotification = useMemo(
		() =>
			message.role === "custom" && message.customType === BG_TASK_NOTIFICATION_TYPE
				? bgTaskFromMessage(userText, message.details)
				: null,
		[message.role, message.customType, message.details, userText],
	);

	const collabMeta = useMemo(() => {
		if (message.role !== "user") return null;
		for (const b of message.content) {
			const t = asText(b);
			if (t) {
				const parsed = parseCollabMessage(t.text);
				if (parsed) return parsed;
			}
		}
		return null;
	}, [message.role, message.content]);

	return (
		<div
			ref={cardRef}
			className={`msg msg-${message.role}${collabMeta ? (collabMeta.isNotice ? " msg-collab-notice" : " msg-collaboration") : ""}${isGoalReview ? " msg-goal-review" : ""}${
				exportSelected ? " msg-export-selected" : ""
			}${readOnly ? " msg-readonly" : ""}${messageLabel && message.id.startsWith("group-") ? " msg-group" : ""}`}
			data-role={message.role}
			data-msg-id={message.id}
			onContextMenu={onMsgContextMenu}
		>
			{showExportCheck && (
				<input
					type="checkbox"
					className="msg-export-check"
					checked={exportSelected}
					title={t("copyImage")}
					aria-label={t("copyImage")}
					onClick={(e) => e.stopPropagation()}
					onChange={() => toggleExportImageSelect(message.id)}
				/>
			)}
			<div className="msg-meta">
				{onCollapse && (
					<button
						type="button"
						className="msg-collapse-btn"
						title={t("collapseMsg")}
						onClick={() => onCollapse(message.id)}
					>
						<FiChevronUp /> {t("collapseMsg")}
					</button>
				)}
				<span className="msg-role">
					{message.role === "custom"
						? isGoalWizard
							? t("goalWizardCard")
							: isGoalReview
								? t("goalBarTitle")
								: message.customType === "file"
									? t("attachment")
									: message.customType === "background-job-done"
										? t("bgTaskJobKind")
										: message.customType === BG_TASK_NOTIFICATION_TYPE
											? t("bgTaskNotificationLabel")
											: `${t("plugin")} · ${message.customType ?? t("unknown")}`
						: collabMeta
							? collabMeta.isNotice
								? `${t("subagentBadge")} · ${t("subagentCompletionNotice")}`
								: `${t("subagentBadge")} · ${collabMeta.sourceTitle || collabMeta.sourceRole || t("subagentBadge")}`
							: roleLabel(message.role, t)}
				</span>
				{messageLabel && (
					<span className="msg-sender" data-initial={Array.from(messageLabel)[0]}>
						{messageLabel}
					</span>
				)}
				{message.model && <span className="msg-model">{message.model}</span>}
				{message.timestamp && <span className="msg-time">{formatTime(message.timestamp)}</span>}
				{qnIndex !== undefined && onJump && (
					<button
						type="button"
						className={`qn-tag ${qnActive ? "active" : ""}`}
						title={`${qnIndex + 1}. ${questionText}`}
						aria-label={`${qnIndex + 1}. ${questionText}`}
						onClick={() => onJump(message.id)}
					>
						<span className="qn-tag-bar" />
						<span className="qn-tag-idx">{qnIndex + 1}</span>
					</button>
				)}
			</div>
			<div className="msg-body">
				{editing ? (
					<div
						className={`msg-editor${editDragOver ? " drag-over" : ""}`}
						onDragOver={(e) => {
							e.preventDefault();
							e.stopPropagation();
							setEditDragOver(true);
						}}
						onDragLeave={(e) => {
							if (!e.currentTarget.contains(e.relatedTarget as Node)) setEditDragOver(false);
						}}
						onDrop={(e) => {
							e.preventDefault();
							e.stopPropagation();
							setEditDragOver(false);
							void addEditDropFiles(Array.from(e.dataTransfer?.files ?? []));
						}}
					>
						{editAttachments.length > 0 && (
							<div className="msg-editor-images">
								{editAttachments.map((att, i) => {
									if (att.mode === "quote" && att.quote)
										return (
											<TextQuoteCard
												key={`quote-${i}`}
												quote={att.quote}
												onRemove={() => setEditAttachments((prev) => prev.filter((_, j) => j !== i))}
											/>
										);
									const kind = editAttKind(att);
									const imageUrl = (att as EditPromptAttachment).imageUrl;
									const imageSrc = imageUrl
										? appResourceUrl(imageUrl)
										: `data:${att.mimeType ?? "image/png"};base64,${att.imageData}`;
									return (
										<span
											key={`${att.name ?? att.path ?? "att"}-${i}`}
											className={`msg-editor-img ${kind === "image" ? "" : "file-chip"}`}
											title={editAttLabel(att, t)}
										>
											{kind === "image" ? (
												<img
													crossOrigin={appResourceCrossOrigin(imageSrc)}
													src={imageSrc}
													alt={att.name}
													className="msg-editor-img-clickable"
													title={t("toolImageZoom")}
													onClick={() => openImageLightbox({ src: imageSrc, alt: att.name })}
												/>
											) : (
												<span className="msg-editor-file">
													<span className="msg-editor-file-icon">
														{kind === "path"
															? att.mode === "page"
																? "🌐"
																: att.mode === "reference"
																	? "🔗"
																	: "📎"
															: "📄"}
													</span>
													<span className="msg-editor-file-name">{att.name ?? att.path?.split("/").pop()}</span>
												</span>
											)}
											<button
												type="button"
												className="msg-editor-img-remove"
												title={t("removeAttachment")}
												onClick={() => setEditAttachments((prev) => prev.filter((_, j) => j !== i))}
											>
												<FiX />
											</button>
										</span>
									);
								})}
							</div>
						)}
						{editReads.length > 0 && (
							<div className="msg-editor-notice" role="status" aria-live="polite" aria-atomic="true">
								{editReads.map(({ id, name, percent }) => (
									<div key={id} style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
										<progress
											max={100}
											value={percent ?? undefined}
											aria-label={
												percent === null ? t("uploadPreparing", { name }) : t("uploadReading", { name, percent })
											}
											style={{ width: 64, flexShrink: 0 }}
										/>
										<span style={{ overflowWrap: "anywhere", minWidth: 0 }}>
											{percent === null ? t("uploadPreparing", { name }) : t("uploadReading", { name, percent })}
										</span>
									</div>
								))}
							</div>
						)}
						{editNotice && <div className="msg-editor-notice">{editNotice}</div>}
						<textarea
							className="msg-editor-input"
							value={draft}
							autoFocus
							placeholder={t("editPlaceholder")}
							rows={Math.max(2, Math.min(10, draft.split("\n").length + 1))}
							onChange={(e) => setDraft(e.target.value)}
							onPaste={(e) => {
								const images: File[] = [];
								for (const item of e.clipboardData?.items ?? []) {
									if (item.kind === "file" && isRasterImage(item.type)) {
										const f = item.getAsFile();
										if (f) images.push(f);
									}
								}
								if (images.length === 0) return;
								e.preventDefault();
								void addEditImageFiles(images);
							}}
							onKeyDown={(e) => {
								if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
									e.preventDefault();
									submitEdit();
								} else if (e.key === "Escape") {
									setEditing(false);
								}
							}}
						/>
						<div className="msg-editor-actions">
							<span className="msg-editor-hint">
								<FiImage /> {t("editAttachmentHint")}
							</span>
							<button type="button" className="btn sm" onClick={() => setEditing(false)}>
								{t("cancel")}
							</button>
							<button
								type="button"
								className="btn primary sm"
								disabled={
									resending ||
									(!draft.trim() && !editAttachments.some((a) => a.mode === "quote" && readTextQuote(a.quote)))
								}
								title={t("reaskFromHere")}
								onClick={submitEdit}
							>
								<FiEdit3 /> {t("reaskFromHere")}
							</button>
						</div>
					</div>
				) : (
					<>
						{isAbortedTurn(message) ? (
							<div className="msg-stopped" role="status">
								{t("turnStopped")}
							</div>
						) : (
							message.errorMessage && (
								<div className="msg-error">
									{message.errorInfo ? (
										<>
											<span className="msg-error-text">
												{t(MODEL_ERROR_KIND_KEYS[message.errorInfo.kind] ?? "modelError.unknown")}
												{typeof message.errorInfo.status === "number" ? ` · HTTP ${message.errorInfo.status}` : ""}
											</span>
											{message.errorInfo.summary && (
												<span className="msg-error-text" style={{ marginTop: 4 }}>
													{message.errorInfo.summary}
												</span>
											)}
											{message.errorInfo.retries && message.errorInfo.retries.attempt > 0 && (
												<span className="msg-error-text" style={{ marginTop: 4 }}>
													{t("modelError.retried", {
														attempt: message.errorInfo.retries.attempt,
														max: message.errorInfo.retries.maxAttempts || message.errorInfo.retries.attempt,
													})}
												</span>
											)}
											{message.errorMessage.trim() !== message.errorInfo.summary.trim() && (
												<details style={{ marginTop: 6, minWidth: 0 }}>
													<summary style={{ cursor: "pointer", minWidth: 0, overflowWrap: "anywhere" }}>
														{t("modelError.rawResponse")}
													</summary>
													<pre
														style={{
															margin: "6px 0 0",
															maxHeight: 260,
															overflow: "auto",
															whiteSpace: "pre-wrap",
															overflowWrap: "anywhere",
															wordBreak: "break-word",
															font: "inherit",
															minWidth: 0,
														}}
													>
														{message.errorMessage}
													</pre>
												</details>
											)}
										</>
									) : (
										<span className="msg-error-text">{message.errorMessage}</span>
									)}
									{isLast && !streaming && onRetry && (
										<button type="button" className="msg-retry-btn" title={t("retryLastTip")} onClick={onRetry}>
											<FiRefreshCw /> {t("retryNow")}
										</button>
									)}
								</div>
							)
						)}
						{messageQuotes.map((quote, i) => (
							<TextQuoteCard key={`quote-${i}`} quote={quote} forceOpen={searchActive} />
						))}
						{messageAttachments.length > 0 && (
							<div className="msg-queued-atts-bar">
								{messageAttachments.map((att, i) => {
									let previewImgSrc: string | undefined;
									if (att.url) {
										previewImgSrc = att.url.startsWith("/") ? appResourceUrl(att.url) : att.url;
									} else if (att.type === "image" || att.type === "vision-bridge") {
										const match = questionAttachments?.find(
											(qa) => qa.name === att.name || qa.imageData || (qa as EditPromptAttachment).imageUrl,
										) as EditPromptAttachment | undefined;
										if (match?.imageUrl) previewImgSrc = appResourceUrl(match.imageUrl);
										else if (match?.imageData)
											previewImgSrc = `data:${match.mimeType ?? "image/png"};base64,${match.imageData}`;
										else {
											const imgB = message.content.find((b) => b.type === "image") as { dataUrl?: string } | undefined;
											if (imgB?.dataUrl)
												previewImgSrc = imgB.dataUrl.startsWith("/") ? appResourceUrl(imgB.dataUrl) : imgB.dataUrl;
										}
									}
									const hasPath = Boolean(
										att.path && att.type !== "page" && att.type !== "conversation" && att.type !== "canvas",
									);
									const canPreview = Boolean(previewImgSrc || hasPath);
									const handleChipClick = () => {
										if (previewImgSrc) {
											openImageLightbox({ src: previewImgSrc, alt: att.name });
										} else if (hasPath && att.path) {
											openFilePreview({ path: att.path, name: att.name });
										}
									};
									return (
										<span
											key={`qatt-${i}`}
											className={`queued-att-chip${canPreview ? " previewable" : ""}`}
											title={
												canPreview
													? `${att.name} (${previewImgSrc ? t("toolImageZoom") : t("fileOpenPreview")})`
													: att.name
											}
											onClick={canPreview ? handleChipClick : undefined}
											role={canPreview ? "button" : undefined}
											tabIndex={canPreview ? 0 : undefined}
											onKeyDown={
												canPreview
													? (e) => {
															if (e.key === "Enter" || e.key === " ") {
																e.preventDefault();
																handleChipClick();
															}
														}
													: undefined
											}
										>
											<span className="queued-att-icon">
												{att.type === "image" || att.type === "vision-bridge"
													? "🖼️"
													: att.type === "folder"
														? "📁"
														: att.type === "page"
															? "🌐"
															: att.type === "conversation"
																? "💬"
																: "📎"}
											</span>
											<span className="queued-att-name">{att.name}</span>
										</span>
									);
								})}
							</div>
						)}
						{fileQuote ? (
							<TextQuoteCard quote={fileQuote} forceOpen={searchActive} />
						) : isBgJobDone && bgJobDetails?.jobId ? (
							<BackgroundJobCard details={bgJobDetails} />
						) : bgTaskNotification ? (
							<BgTaskNotificationCard task={bgTaskNotification} />
						) : isFileAttachment ? (
							<AttachmentCard message={message} forceOpen={searchActive} />
						) : skillBlock ? (
							<>
								<SkillCard block={skillBlock} forceOpen={searchActive} />
								{skillBlock.userMessage && (
									<div className="msg-text">
										<Markdown text={skillBlock.userMessage} hardBreaks />
									</div>
								)}
								{message.content.map((block, i) =>
									block.type === "text" ? null : (
										<Block
											key={i}
											block={block}
											toolResults={toolResults}
											liveOutputs={liveOutputs}
											toolStatuses={toolStatuses}
											streaming={streaming}
											isLast={isLast}
											isTrailingBlock={i === message.content.length - 1}
											onKillBash={onKillBash}
											toolsWrap={toolsWrap}
											toolImages={toolImages}
											thinkingWrap={thinkingWrap}
											searchActive={searchActive}
											forceThinking={exportForceThinking}
											forceTools={exportForceTools}
											role={message.role}
											showCopy={copyAllowed}
											uiContextToolCall={uiContextToolCall}
											uiToolCardFooter={uiToolCardFooter}
											onUiAction={onUiAction}
											parentTimestamp={message.timestamp}
											parentDurationMs={message.durationMs}
											parentId={message.id}
											blockIndex={i}
										/>
									),
								)}
							</>
						) : isCustomWidget ? (
							<PluginWidgetBlock type={message.customType ?? ""} code={widgetPayload}>
								{message.content.map((block, i) => (
									<Block
										key={i}
										block={block}
										toolResults={toolResults}
										liveOutputs={liveOutputs}
										toolStatuses={toolStatuses}
										streaming={streaming}
										isLast={isLast}
										isTrailingBlock={i === message.content.length - 1}
										onKillBash={onKillBash}
										toolsWrap={toolsWrap}
										toolImages={toolImages}
										thinkingWrap={thinkingWrap}
										searchActive={searchActive}
										hideProcessBlocks={hideProcessBlocks}
										forceThinking={exportForceThinking}
										forceTools={exportForceTools}
										role={message.role}
										showCopy={copyAllowed}
										uiContextToolCall={uiContextToolCall}
										uiToolCardFooter={uiToolCardFooter}
										onUiAction={onUiAction}
										parentTimestamp={message.timestamp}
										parentDurationMs={message.durationMs}
										parentId={message.id}
										blockIndex={i}
									/>
								))}
							</PluginWidgetBlock>
						) : (
							message.content.map((block, i) => (
								<Fragment key={i}>
									<Block
										block={block}
										toolResults={toolResults}
										liveOutputs={liveOutputs}
										toolStatuses={toolStatuses}
										streaming={streaming}
										isLast={isLast}
										isTrailingBlock={i === message.content.length - 1}
										onKillBash={onKillBash}
										toolsWrap={toolsWrap}
										toolImages={toolImages}
										thinkingWrap={thinkingWrap}
										searchActive={searchActive}
										hideProcessBlocks={hideProcessBlocks}
										forceThinking={exportForceThinking}
										forceTools={exportForceTools}
										role={message.role}
										showCopy={copyAllowed}
										uiContextToolCall={uiContextToolCall}
										uiToolCardFooter={uiToolCardFooter}
										onUiAction={onUiAction}
										parentTimestamp={message.timestamp}
										parentDurationMs={message.durationMs}
										parentId={message.id}
										blockIndex={i}
									/>
									{i === anchorIndex && showMessageActions && renderMessageActions()}
								</Fragment>
							))
						)}
						{isEmptyStreaming && (
							<div
								className="thinking-wait minimal"
								title={t("thinkingWait")}
								aria-label={t("thinkingWait")}
								role="status"
							>
								<span className="dot" />
							</div>
						)}
					</>
				)}
			</div>
			{showMessageActions && anchorIndex < 0 && renderMessageActions()}
		</div>
	);
});

function BackgroundJobCard({
	details,
}: {
	details: {
		jobId?: string;
		ok?: boolean;
		exitCode?: number | null;
		reason?: string;
		reasonText?: string;
		reasonEn?: string;
		command?: string;
		logPath?: string;
		tail?: string;
	};
}) {
	const t = useT();
	const { locale } = useI18n();
	const ok = details.ok ?? details.exitCode === 0;
	const reason = locale.startsWith("zh")
		? details.reasonText || details.reasonEn || details.reason
		: details.reasonEn || details.reasonText || details.reason;
	return (
		<div className="bashblock">
			<div className="bashblock-command">
				<span className="bashblock-prompt">$</span>
				<code>{details.command || details.jobId}</code>
				<span className={`bashblock-exit ${ok ? "ok" : "err"}`}>{ok ? t("done") : t("error")}</span>
				{details.exitCode !== undefined && details.exitCode !== null && (
					<span className={`bashblock-exit ${ok ? "ok" : "err"}`}>{t("exitCode", { code: details.exitCode })}</span>
				)}
			</div>
			{reason && <div className="trunc-note">{reason}</div>}
			{details.tail && <pre className="bashblock-output">{details.tail}</pre>}
			{details.logPath && <div className="trunc-note mono">{details.logPath}</div>}
		</div>
	);
}

const EMPTY_MAP = new Map();

function renderCompactedMessage(m: UiMessage, toolResults: ReadonlyMap<string, UiMessage>) {
	return (
		<Message
			key={m.id}
			message={m}
			toolResults={toolResults}
			liveOutputs={EMPTY_MAP}
			toolStatuses={EMPTY_MAP}
			streaming={false}
			isLast={false}
			readOnly={true}
		/>
	);
}
