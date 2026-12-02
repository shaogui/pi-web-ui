import { useCallback, useEffect, useRef, useState } from "react";
import { FiCheckCircle, FiCopy } from "react-icons/fi";
import { PRESENT_FILES_TOOL_NAME } from "../../../../../server/tool-manager.js";
import { renderHighlightedCommand } from "../../../bash-danger.js";
import { appResourceCrossOrigin, appResourceUrl } from "../../../base-url";
import {
	BotDraftInlineCard,
	parseAgentBotDraftArgs,
	parseAgentBotDraftDetail,
	parseAgentBotDraftDetailText,
} from "../../../components/BotDraftInlineCard";
import { Markdown } from "../../../components/Markdown";
import { PresentedFiles } from "../../../components/PresentedFiles";
import { StreamMarkdown } from "../../../components/StreamMarkdown";
import { ThinkingBlock } from "../../../components/ThinkingBlock";
import { ToolCallBlock, type ToolView } from "../../../components/ToolCallBlock";
import { useT } from "../../../i18n";
import { openImageLightbox } from "../../../image-lightbox-bridge";
import { parsePresentArgs } from "../../../present-items";
import type { ToolStatus, UiContentBlock, UiMessage } from "../../../types";
import type { UiSlotEntry } from "../../../ui-slots";
import { useCopyFeedback } from "../../../use-copy-feedback";
import {
	asBash,
	asImage,
	asText,
	asThinking,
	asToolCall,
	parseCollabMessage,
	stripInlineMarkers,
} from "../message-helpers";

export function Block({
	block,
	toolResults,
	liveOutputs,
	toolStatuses,
	streaming,
	isLast,
	isTrailingBlock,
	onKillBash,
	thinkingWrap,
	toolsWrap,
	toolImages,
	searchActive,
	hideProcessBlocks,
	forceThinking,
	forceTools,
	role,
	showCopy,
	uiContextToolCall,
	uiToolCardFooter,
	onUiAction,
	parentTimestamp,
	parentDurationMs,
	parentId,
	blockIndex,
}: {
	block: UiContentBlock;
	toolResults: ReadonlyMap<string, UiMessage>;
	liveOutputs: ReadonlyMap<string, { toolName: string; text: string }>;
	toolStatuses: ReadonlyMap<string, ToolStatus>;
	streaming: boolean;
	isLast: boolean;
	isTrailingBlock?: boolean;
	onKillBash?: () => void;
	thinkingWrap?: boolean;
	toolsWrap?: boolean;
	toolImages?: boolean;
	searchActive?: boolean;
	hideProcessBlocks?: boolean;
	forceThinking?: boolean;
	forceTools?: boolean;
	role?: UiMessage["role"];
	showCopy?: boolean;
	uiContextToolCall?: UiSlotEntry[];
	uiToolCardFooter?: UiSlotEntry[];
	onUiAction?: (item: UiSlotEntry, value?: string) => void;
	parentTimestamp?: number;
	parentDurationMs?: number;
	parentId?: string;
	blockIndex?: number;
}) {
	const t = useT();
	const { copied, copy } = useCopyFeedback({ duration: 1200 });
	const isTrailing = isTrailingBlock ?? true;
	const rawText = asText(block);
	const live = !!(rawText && streaming && isLast && isTrailing);
	const liveRef = useRef(live);
	liveRef.current = live;
	const wasLiveRef = useRef(live);
	if (live) wasLiveRef.current = true;
	const isHidden = () => typeof document !== "undefined" && document.hidden;
	const [draining, setDraining] = useState(() => live && !isHidden());
	useEffect(() => {
		if (live && !isHidden()) setDraining(true);
		else if (!live && isHidden()) setDraining(false);
	}, [live]);
	useEffect(() => {
		if (typeof document === "undefined") return;
		const onVis = () => {
			if (!liveRef.current) setDraining(false);
		};
		document.addEventListener("visibilitychange", onVis);
		return () => document.removeEventListener("visibilitychange", onVis);
	}, []);
	const handleStreamSettled = useCallback(() => {
		if (!liveRef.current) setDraining(false);
	}, []);
	if (rawText) {
		const cleanedText = role === "user" ? rawText.text : stripInlineMarkers(rawText.text, live);
		if (!cleanedText.trim()) return null;
		const text = cleanedText === rawText.text ? rawText : { ...rawText, text: cleanedText };
		const collab = role === "user" ? parseCollabMessage(rawText.text) : null;
		const copyable = (role === "assistant" || role === "user") && showCopy !== false;
		const oneLiner = copyable && !text.text.includes("\n") && !text.truncated;
		const body =
			collab && !collab.isNotice ? (
				<div className="collab-request-box">
					{collab.userText ? <Markdown text={collab.userText} hardBreaks /> : null}
					{collab.questions && collab.questions.length > 0 && (
						<div className="collab-questions">
							{collab.questions.map((q, idx) => (
								<div key={q.id || idx} className="collab-q-item">
									<div className="collab-q-title">
										<strong>{q.question}</strong>
									</div>
									{q.options && q.options.length > 0 && (
										<div className="collab-q-options">
											{q.options.map((opt, oIdx) => (
												<span key={oIdx} className="collab-q-opt-tag">
													{opt.label}
												</span>
											))}
										</div>
									)}
								</div>
							))}
						</div>
					)}
					{collab.requestId && (
						<div className="collab-req-id">
							Request: <code>{collab.requestId}</code>
						</div>
					)}
				</div>
			) : role === "user" ? (
				<Markdown text={text.text} hardBreaks />
			) : live || draining || wasLiveRef.current ? (
				<StreamMarkdown text={text.text} finishing={!live && draining} onSettled={handleStreamSettled} />
			) : (
				<Markdown text={text.text} />
			);
		const copyBtn = copyable ? (
			<button
				key="msg-text-copy"
				type="button"
				className={`msg-text-copy${copied ? " copied" : ""}`}
				title={copied ? t("copied") : t("copyMessage")}
				aria-label={t("copyMessage")}
				onClick={() => {
					void copy(text.text);
				}}
			>
				{copied ? <FiCheckCircle /> : <FiCopy />}
			</button>
		) : null;
		return (
			<div className={`msg-text${oneLiner ? " single" : ""}`}>
				{oneLiner ? (
					<>
						<div className="msg-text-main">{body}</div>
						{copyBtn}
					</>
				) : (
					<>
						{copyBtn}
						{body}
						{text.truncated && <div className="trunc-note">{t("truncated")}</div>}
					</>
				)}
			</div>
		);
	}

	const thinking = asThinking(block);
	if (thinking) {
		if (hideProcessBlocks) return null;
		return (
			<ThinkingBlock
				thinking={thinking.thinking}
				streaming={streaming && isLast && isTrailing}
				wrap={thinkingWrap}
				forceOpen={searchActive || forceThinking}
				startTimestamp={parentTimestamp}
				endTimestamp={
					parentTimestamp !== undefined && parentDurationMs !== undefined
						? parentTimestamp + parentDurationMs
						: undefined
				}
				durationMs={parentDurationMs}
				thinkingId={parentId !== undefined ? `${parentId}:thinking:${blockIndex ?? 0}` : undefined}
			/>
		);
	}

	const toolCall = asToolCall(block);
	if (toolCall) {
		const result = toolResults.get(toolCall.id);
		const live = liveOutputs.get(toolCall.id);
		const botDraftDetail =
			toolCall.name === "agent_bot"
				? (parseAgentBotDraftDetail(result?.details) ??
					parseAgentBotDraftDetailText(live?.text) ??
					parseAgentBotDraftArgs(toolCall.argumentsText))
				: null;
		const presentArgs = toolCall.name === PRESENT_FILES_TOOL_NAME ? parsePresentArgs(toolCall.argumentsText) : null;
		const presentNode = presentArgs ? (
			<PresentedFiles
				args={presentArgs}
				details={result?.details}
				toolCallId={result?.toolCallId ?? toolCall.id}
				resultTimestamp={result?.timestamp}
			/>
		) : null;
		if (hideProcessBlocks) {
			if (botDraftDetail) return <BotDraftInlineCard key={toolCall.id} draft={botDraftDetail} />;
			return presentNode;
		}
		const view: ToolView = {
			result,
			liveOutput: live?.text,
			streaming,
			status: toolStatuses.get(toolCall.id),
		};
		return (
			<>
				<ToolCallBlock
					block={toolCall}
					view={view}
					onKillBash={onKillBash}
					wrap={toolsWrap}
					showImages={toolImages ?? true}
					forceOpen={searchActive || forceTools}
					uiContextToolCall={uiContextToolCall}
					uiToolCardFooter={uiToolCardFooter}
					onUiAction={onUiAction}
				/>
				{botDraftDetail && <BotDraftInlineCard key={toolCall.id} draft={botDraftDetail} />}
				{presentNode}
			</>
		);
	}

	const image = asImage(block);
	if (image && image.dataUrl) {
		const src = image.dataUrl.startsWith("/") ? appResourceUrl(image.dataUrl) : image.dataUrl;
		return (
			<div className="msg-image">
				<img
					crossOrigin={appResourceCrossOrigin(src)}
					src={src}
					loading="lazy"
					decoding="async"
					alt="attachment"
					className="msg-image-clickable"
					title={t("toolImageZoom")}
					onClick={() => openImageLightbox({ src, alt: "attachment" })}
				/>
			</div>
		);
	}

	const bash = asBash(block);
	if (bash) {
		if (hideProcessBlocks) return null;
		return (
			<div className="bashblock">
				<div className="bashblock-command">
					<span className="bashblock-prompt">$</span>
					<code>{renderHighlightedCommand(bash.command, t)}</code>
					{bash.exitCode !== undefined && (
						<span className={`bashblock-exit ${bash.exitCode === 0 ? "ok" : "err"}`}>
							{t("exitCode", { code: bash.exitCode })}
						</span>
					)}
					{bash.cancelled && <span className="bashblock-exit err">{t("cancelled")}</span>}
				</div>
				{bash.output && <pre className="bashblock-output">{bash.output}</pre>}
				{bash.truncated && <div className="trunc-note">{t("outputTruncated")}</div>}
			</div>
		);
	}

	return null;
}
