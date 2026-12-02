import { useEffect, useState } from "react";
import type { UiState } from "../../../types";
import { Markdown } from "../../../components/Markdown";
import { appResourceUrl } from "../../../base-url";
import { openImageLightbox } from "../../../image-lightbox-bridge";
import { openFilePreview } from "../../../file-preview-bridge";
import { useT } from "../../../i18n";
import { TextQuoteCard } from "../../../components/TextQuoteCard";

export interface QueuedMessageParsed {
	quotes: Parameters<typeof TextQuoteCard>[0]["quote"][];
	attachments?: { type: string; name: string; path?: string; url?: string }[];
	text: string;
}

export function QueuedMessage({
	kind,
	text,
	parsed,
	index,
	id,
	onRemoveQueued,
	onRecallQueued,
}: {
	kind: "steer" | "followUp";
	text: string;
	parsed: QueuedMessageParsed;
	index: number;
	id?: string;
	onRemoveQueued?: (kind: "steer" | "followUp", text: string, index: number, id?: string) => void;
	onRecallQueued?: (kind: "steer" | "followUp", text: string, index: number, id?: string) => void;
}) {
	const t = useT();
	return (
		<div className="msg msg-user msg-queued" data-role="user">
			<div className="msg-meta">
				<span className="msg-role">{t("role.user")}</span>
				<span className={`queued-tag ${kind === "steer" ? "steer" : "follow"}`}>
					{kind === "steer" ? t("queueSteerTag") : t("queueFollowTag")}
				</span>
				<div className="msg-queued-actions">
					{onRecallQueued && (
						<button
							type="button"
							className="msg-queued-recall"
							title={t("queueRecallTip")}
							aria-label={t("queueRecallTip")}
							onClick={() => onRecallQueued(kind, text, index, id)}
						>
							↩
						</button>
					)}
					{onRemoveQueued && (
						<button
							type="button"
							className="msg-queued-remove"
							title={t("queueRemoveTip")}
							aria-label={t("queueRemoveTip")}
							onClick={() => onRemoveQueued(kind, text, index, id)}
						>
							✕
						</button>
					)}
				</div>
			</div>
			<div className="msg-body">
				<div className="msg-text">
					{parsed.quotes.map((quote, i) => (
						<TextQuoteCard key={`quote-${i}`} quote={quote} />
					))}
					{parsed.attachments && parsed.attachments.length > 0 && (
						<div className="queued-attachments">
							{parsed.attachments.map((att, i) => {
								const hasPath = Boolean(
									att.path && att.type !== "page" && att.type !== "conversation" && att.type !== "canvas",
								);
								const canPreview = Boolean(att.url || hasPath);
								const handleClick = () => {
									if (att.url) {
										openImageLightbox({
											src: att.url.startsWith("/") ? appResourceUrl(att.url) : att.url,
											alt: att.name,
										});
									} else if (hasPath && att.path) {
										openFilePreview({ path: att.path, name: att.name });
									}
								};
								return (
									<span
										key={`att-${i}`}
										className={`queued-att-chip${canPreview ? " previewable" : ""}`}
										title={
											canPreview ? `${att.name} (${att.url ? t("toolImageZoom") : t("fileOpenPreview")})` : att.name
										}
										onClick={canPreview ? handleClick : undefined}
										role={canPreview ? "button" : undefined}
										tabIndex={canPreview ? 0 : undefined}
										onKeyDown={
											canPreview
												? (e) => {
														if (e.key === "Enter" || e.key === " ") {
															e.preventDefault();
															handleClick();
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
					{parsed.text ? <Markdown text={parsed.text} hardBreaks /> : null}
				</div>
			</div>
		</div>
	);
}

export function CompactionBanner({ compaction }: { compaction: NonNullable<UiState["compaction"]> }) {
	const t = useT();
	const [, setTick] = useState(0);
	useEffect(() => {
		const timer = setInterval(() => setTick((n) => n + 1), 1000);
		return () => clearInterval(timer);
	}, []);
	const elapsed = Math.max(0, Math.floor((Date.now() - compaction.startedAt) / 1000));
	const reason =
		compaction.reason === "manual"
			? t("compactingReasonManual")
			: compaction.reason === "overflow"
				? t("compactingReasonOverflow")
				: t("compactingReasonThreshold");
	return (
		<div className="compact-notice" role="status">
			<span className="compact-pulse" />
			<span className="compact-text">
				{t("compactingContext")} · {elapsed}s
			</span>
			<span className="compact-reason">{reason}</span>
		</div>
	);
}
