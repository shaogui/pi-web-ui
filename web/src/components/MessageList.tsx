import {
	Fragment,
	memo,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from "react";

import type { CSSProperties } from "react";
import { FiArrowDown, FiChevronRight } from "react-icons/fi";
import type { PromptAttachment, ToolStatus, UiMessage, UiState } from "../types";
import { Message } from "./Message";

import { collectQuestionAttachments } from "../question-attachments";
import { questionNavLayout } from "../question-nav";
import { useHideQuestionNav } from "../chat-width-settings";

import { CollapsedMessage } from "./CollapsedMessage";
import { reviewFoldKind } from "../goal-review-fold";
import { useFlowStreamMode } from "../flow-mode";
import { foldQuietItems, summarizeQuietActions, summarizeQuietFold } from "../quiet-fold";
import { useQuietMode } from "../quiet-mode";
import { LazyMount } from "./LazyMount";
import { estimateMessageHeight, getPlaceholderHeight } from "../lazy-window";
import { SearchBar } from "./SearchBar";
import { useChatScroll } from "./use-chat-scroll";
import { EmptyTemplateCards } from "./PromptTemplates";
import { renderSlotToolbar } from "../slot-toolbar";
import { useT } from "../i18n";
import { isExportableMessage, setExportMessageCatalog, useExportImage } from "../export-image-state";
import { SaveImageDialog } from "./SaveImageDialog";
import { SelectionQuoteButton } from "./SelectionQuoteButton";
import { splitQuotedPrompt } from "../../../server/text-quote.js";
import { appSend } from "../app-globals";
import { resolveMessageIdForJump } from "../session-url";
import { CompactionBanner, QueuedMessage } from "../features/messages/list/MessageListBanners";
import {
	clusterMessages,
	estimateClusterHeight,
	isPureToolMessage,
	syncStreamRenderKeys,
	type ClusterOptions,
	type MessageClusterItem,
	type StreamKeyTracker,
} from "../features/messages/list/message-clustering";
import { useLazyWindow } from "../features/messages/list/use-lazy-window";
import { useReversePagination } from "../features/messages/list/use-reverse-pagination";
import { useQuestionNav } from "../features/messages/list/use-question-nav";

const EMPTY_LIVE = new Map<string, { toolName: string; text: string }>();
const EMPTY_STATUSES: ReadonlyMap<string, ToolStatus> = new Map();

const KEEP_RECENT_DEFAULT = 15;
const KEEP_RECENT_MIN = 5;
const KEEP_RECENT_MAX = 100;

export {
	clusterMessages,
	estimateClusterHeight,
	isPureToolMessage,
	syncStreamRenderKeys,
	type ClusterOptions,
	type MessageClusterItem,
	type StreamKeyTracker,
};

function messageHasIdIn(m: UiMessage, map: ReadonlyMap<string, unknown>): boolean {
	if (map.size === 0) return false;
	for (const b of m.content) {
		if (b.type === "toolCall" && typeof b.id === "string" && map.has(b.id)) return true;
	}
	return false;
}

interface LazyToolClusterProps {
	id: string;
	show: boolean;
	placeholderHeight: number;
	attachEl: (el: HTMLDivElement | null) => void;
	onMeasured?: (id: string, h: number) => void;
	variant?: "trail" | "flow" | "contents";
	children: ReactNode;
}

const LazyToolCluster = memo(function LazyToolCluster({
	id,
	show,
	placeholderHeight,
	attachEl,
	onMeasured,
	variant = "trail",
	children,
}: LazyToolClusterProps) {
	const trailRef = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		if (!show) return;
		const el = trailRef.current;
		if (!el) return;
		const boxes = Array.from(el.children, (child) => child.getBoundingClientRect());
		const h =
			variant === "contents" && boxes.length
				? Math.max(...boxes.map((box) => box.bottom)) - Math.min(...boxes.map((box) => box.top))
				: el.offsetHeight;
		if (h > 0) onMeasured?.(id, h);
	}, [show, id, onMeasured, variant]);

	if (!show) {
		return (
			<div
				ref={attachEl}
				className="msg-lazy-ph msg-lazy-ph-cluster"
				data-cluster-id={id}
				data-lazy-id={id}
				style={{ height: placeholderHeight }}
				aria-hidden="true"
			/>
		);
	}

	return (
		<div
			ref={(el) => {
				trailRef.current = el;
				attachEl(el);
			}}
			className={variant === "flow" ? "flow-turn" : variant === "trail" ? "turn-tools-trail" : undefined}
			style={variant === "contents" ? { display: "contents" } : undefined}
			data-cluster-id={id}
			data-lazy-id={id}
		>
			{children}
		</div>
	);
});

interface MessageListProps {
	messageLabels?: ReadonlyMap<string, string>;
	readOnly?: boolean;
	uiMessageActions?: import("../ui-slots").UiSlotEntry[];
	uiContextMessage?: import("../ui-slots").UiSlotEntry[];
	uiContextToolCall?: import("../ui-slots").UiSlotEntry[];
	uiToolCardFooter?: import("../ui-slots").UiSlotEntry[];
	uiChatEmpty?: import("../ui-slots").UiSlotEntry[];
	onUiAction?: (item: import("../ui-slots").UiSlotEntry) => void;
	state: UiState;
	liveOutputs: ReadonlyMap<string, { toolName: string; text: string }>;
	toolStatuses: ReadonlyMap<string, ToolStatus>;
	onEdit?: (messageId: string, text: string, attachments?: PromptAttachment[]) => void;
	onKillBash?: () => void;
	onRetry?: () => void;
	onRemoveQueued?: (kind: "steer" | "followUp", text: string, index: number, id?: string) => void;
	onRecallQueued?: (kind: "steer" | "followUp", text: string, index: number, id?: string) => void;
	thinkingWrap?: boolean;
	quickAskTranslateEnabled?: boolean;
	toolsWrap?: boolean;
	toolImages?: boolean;
	reversePagination?: boolean;
	keepRecent?: number;
	minimalNewChat?: boolean;
	reasking?: boolean;
	jumpTarget?: { path: string; role: string; timestamp: number } | null;
	onJumpDone?: () => void;
	urlJumpMessageId?: string | null;
	onUrlJumpDone?: () => void;
	preview?: boolean;
	userPromptNonce?: number;
}

export const MessageList = memo(function MessageList({
	state,
	liveOutputs,
	toolStatuses,
	onEdit,
	onKillBash,
	onRetry,
	onRemoveQueued,
	onRecallQueued,
	thinkingWrap,
	quickAskTranslateEnabled = true,
	toolsWrap,
	toolImages,
	keepRecent,
	reversePagination = false,
	minimalNewChat = false,
	reasking = false,
	jumpTarget,
	onJumpDone,
	urlJumpMessageId,
	onUrlJumpDone,
	preview = false,
	userPromptNonce,
	messageLabels,
	readOnly = false,
	uiMessageActions,
	uiContextMessage,
	uiContextToolCall,
	uiToolCardFooter,
	uiChatEmpty,
	onUiAction,
}: MessageListProps) {
	const t = useT();
	const exportImage = useExportImage();
	const scrollRef = useRef<HTMLDivElement>(null);
	const stickRef = useRef(true);
	const escapedRef = useRef(false);

	const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
	const [searchOpen, setSearchOpen] = useState(false);
	const messages = useMemo(
		() => (state.streamingMessage ? [...state.messages, state.streamingMessage] : state.messages),
		[state.messages, state.streamingMessage],
	);
	const toolResults = useMemo(() => {
		const m = new Map<string, UiMessage>();
		for (const msg of state.messages) {
			if (msg.role === "toolResult" && msg.toolCallId) m.set(msg.toolCallId, msg);
		}
		return m;
	}, [state.messages]);
	const questionAttachments = useMemo(() => collectQuestionAttachments(state.messages), [state.messages]);
	const precedingQuestions = useMemo(() => {
		const targets = new Map<string, string>();
		let questionId: string | undefined;
		for (const message of state.messages) {
			if (message.role === "user") questionId = message.id;
			if (questionId) targets.set(message.id, questionId);
		}
		return targets;
	}, [state.messages]);
	const [editRequest, setEditRequest] = useState<{ id: string; session: typeof state.sessionFile } | null>(null);
	const lastId = useMemo(() => {
		for (let i = messages.length - 1; i >= 0; i--) {
			if (messages[i].role !== "system") return messages[i].id;
		}
		return null;
	}, [messages]);
	const keepRecentCount = Math.min(
		KEEP_RECENT_MAX,
		Math.max(KEEP_RECENT_MIN, Math.floor(Number(keepRecent) || KEEP_RECENT_DEFAULT)),
	);

	const collapsedIds = useMemo(() => {
		const s = new Set<string>();
		for (const m of state.messages) {
			if (m.role === "toolResult") continue;
			const fold = reviewFoldKind(m);
			if (fold && !expanded.has(m.id)) {
				s.add(m.id);
			}
		}
		return s;
	}, [state.messages, expanded]);

	const flowStream = useFlowStreamMode();
	const quietMode = useQuietMode();
	// 安静模式：纯展示层开关（issue #956）。搜索 / 导出图片时必须看到全量活动，
	// 与 needsFullHistory 同一条约定；历史与执行链路一条不动。
	const quietActive = quietMode.enabled && !searchOpen && !exportImage.open;
	const [quietExpanded, setQuietExpanded] = useState<Set<string>>(() => new Set());
	const toggleQuietFold = useCallback((id: string) => {
		setQuietExpanded((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}, []);
	const clusterOptions = useMemo<ClusterOptions>(() => ({ mergeTurns: true }), []);
	const [pinned, setPinned] = useState<Set<string>>(() => new Set());

	const {
		convKey,
		previewHandoff,
		anchorLock,
		visibleCount,
		setVisibleCount,
		isPagingActive,
		hasEarlier,
		visibleMessages,
		loadEarlier,
		cancelSettle,
	} = useReversePagination({
		state,
		messages,
		preview,
		readOnly,
		reversePagination,
		flowStream,
		keepRecentCount,
		exportOpen: exportImage.open,
		searchOpen,
		scrollRef,
	});

	const clusteredItems = useMemo(() => {
		const items = clusterMessages(visibleMessages, clusterOptions);
		if (!quietActive) return items;
		// 安静模式下流式工具过程同样折叠进单行摘要，仅保留已有正文输出或带交互草案卡的消息（hideProcessBlocks 隐藏其中过程胶囊）。
		return foldQuietItems(items, { toolResults });
	}, [visibleMessages, clusterOptions, quietActive, toolResults]);

	// 冷开时服务端窗口可能整页都是 toolResult（前端聚类会跳过它们，见 issue #1070）。
	// 此时自动继续向前补页，避免消息区一直没有可渲染内容；每页仍走既有节流。
	useEffect(() => {
		if (readOnly || preview || state.messages.length === 0 || clusteredItems.length > 0 || !hasEarlier) return;
		const timer = setTimeout(() => loadEarlier(), 150);
		return () => clearTimeout(timer);
	}, [readOnly, preview, state.messages.length, state.historyStart, clusteredItems.length, hasEarlier, loadEarlier]);

	const {
		virtualOn,
		effectiveHidden,
		alwaysSet,
		fingerprints,
		heightsRef,
		heightMetaRef,
		elsRef,
		attachEl,
		storeHeight,
	} = useLazyWindow({
		scrollRef,
		convKey,
		previewHandoff,
		messages,
		stateMessages: state.messages,
		clusteredItems,
		clusterOptions,
		keepRecentCount,
		reversePagination,
		searchOpen,
		quietActive,
		expanded,
	});

	const streamKeyTrackerRef = useRef<StreamKeyTracker>({
		convKey,
		pending: null,
		finalizedMap: new Map(),
	});
	const stableKeyMap = syncStreamRenderKeys(
		streamKeyTrackerRef.current,
		convKey,
		state.messages,
		state.streamingMessage,
		(fromStreamKey, toMessageId) => {
			const h = heightsRef.current.get(fromStreamKey);
			if (h !== undefined && !heightsRef.current.has(toMessageId)) {
				heightsRef.current.set(toMessageId, h);
			}
		},
	);

	useEffect(
		() => () => {
			cancelSettle();
		},
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[],
	);

	const expand = useCallback((id: string) => {
		setExpanded((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
	}, []);

	const { questions, qnIndex, activeIdx, jumpTo } = useQuestionNav({
		messages: state.messages,
		visibleCount,
		setVisibleCount,
		isPagingActive,
		scrollRef,
		stickRef,
		escapedRef,
		elsRef,
		expand,
		setPinned,
	});

	useLayoutEffect(() => {
		setExportMessageCatalog(
			state.messages.filter(isExportableMessage).map((m) => ({ id: m.id, role: m.role, content: m.content })),
		);
	}, [state.messages]);

	useEffect(() => {
		if (!exportImage.open) return;
		for (const id of exportImage.selectedIds) expand(id);
		setPinned((prev) => {
			let changed = false;
			const next = new Set(prev);
			for (const id of exportImage.selectedIds) {
				if (!next.has(id)) {
					next.add(id);
					changed = true;
				}
			}
			return changed ? next : prev;
		});
	}, [exportImage.open, exportImage.selectedIds, expand]);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "f") return;
			const target = e.target as HTMLElement | null;
			if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
			e.preventDefault();
			setSearchOpen(true);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);
	const collapse = useCallback((id: string) => {
		setExpanded((prev) => {
			if (!prev.has(id)) return prev;
			const next = new Set(prev);
			next.delete(id);
			return next;
		});
	}, []);

	const rollbackEdit = useCallback(
		(messageId: string) => {
			const id = precedingQuestions.get(messageId);
			if (!id || !onEdit) return;
			jumpTo(id);
			setEditRequest({ id, session: state.sessionFile });
		},
		[precedingQuestions, onEdit, jumpTo, state.sessionFile],
	);

	const [freshCompactionId, setFreshCompactionId] = useState<string | null>(null);
	const compactionSeenRef = useRef<{ convId: string; ids: Set<string> } | null>(null);
	const jumpedCompactionRef = useRef<string | null>(null);
	useEffect(() => {
		const cur = compactionSeenRef.current;
		if (!cur || cur.convId !== state.conversationId) {
			compactionSeenRef.current = {
				convId: state.conversationId,
				ids: new Set(state.messages.filter((m) => m.role === "compactionSummary").map((m) => m.id)),
			};
			jumpedCompactionRef.current = null;
			setFreshCompactionId(null);
			return;
		}
		for (const m of state.messages) {
			if (m.role === "compactionSummary" && !cur.ids.has(m.id)) {
				cur.ids.add(m.id);
				setFreshCompactionId(m.id);
				break;
			}
		}
	}, [state.messages, state.conversationId]);
	useEffect(() => {
		if (!freshCompactionId || jumpedCompactionRef.current === freshCompactionId) return;
		jumpedCompactionRef.current = freshCompactionId;
		jumpTo(freshCompactionId);
	}, [freshCompactionId, jumpTo]);

	const jumpMsgId = useMemo(() => {
		if (!jumpTarget) return null;
		return state.messages.find((m) => m.role === jumpTarget.role && m.timestamp === jumpTarget.timestamp)?.id ?? null;
	}, [state.messages, jumpTarget]);

	useEffect(() => {
		if (!jumpTarget) return;
		if (jumpMsgId) {
			jumpTo(jumpMsgId);
			onJumpDone?.();
			return;
		}
		if (state.sessionFile === jumpTarget.path && state.messages.length > 0) {
			onJumpDone?.();
		}
	}, [jumpMsgId, jumpTo, onJumpDone, jumpTarget, state.sessionFile, state.messages.length]);

	useEffect(() => {
		if (!urlJumpMessageId) return;
		const resolved = resolveMessageIdForJump(state.messages, urlJumpMessageId);
		if (resolved) {
			jumpTo(resolved);
			onUrlJumpDone?.();
			return;
		}
		if (state.messages.length > 0) {
			onUrlJumpDone?.();
		}
	}, [urlJumpMessageId, state.messages, jumpTo, onUrlJumpDone]);

	const {
		railRef,
		stickBottom,
		scrollToBottom,
		pauseForSelection,
		handleWheel,
		handleTouchStart,
		handleTouchMove,
		handlePointerDown,
		onScroll,
	} = useChatScroll({
		scrollRef,
		stickRef,
		escapedRef,
		messages,
		isStreaming: state.isStreaming,
		liveOutputs,
		toolStatuses,
		queue: state.queue,
		conversationId: state.conversationId,
		sessionFile: state.sessionFile,
		questions,
		jumpTarget,
		urlJumpMessageId,
		hasEarlier,
		loadEarlier,
		userPromptNonce,
	});

	const hideQuestionNav = useHideQuestionNav();
	const [railH, setRailH] = useState(0);
	const hasQuestions = questions.length > 0 && !hideQuestionNav;
	useLayoutEffect(() => {
		const rail = railRef.current;
		if (!rail) return;
		const update = () => setRailH(rail.clientHeight);
		update();
		const observer = new ResizeObserver(update);
		observer.observe(rail);
		return () => observer.disconnect();
	}, [hasQuestions, railRef]);
	const {
		indices: railIndices,
		gap: railGap,
		many,
	} = useMemo(() => questionNavLayout(questions.length, railH, activeIdx), [questions.length, railH, activeIdx]);

	const renderMessageCard = (m: UiMessage, isDenseCluster = false, allowProcess = false) => {
		const isStreamingThis =
			(state.streamingMessage ? m.id === state.streamingMessage.id : state.isStreaming && m.id === lastId) &&
			(m.role === "assistant" || !m.role);
		const renderKey = stableKeyMap.get(m.id) ?? m.id;
		const effectiveToolsWrap = isDenseCluster ? (isStreamingThis ? toolsWrap : false) : toolsWrap;
		return (
			<Message
				uiMessageActions={uiMessageActions}
				uiContextMessage={uiContextMessage}
				uiContextToolCall={uiContextToolCall}
				uiToolCardFooter={uiToolCardFooter}
				onUiAction={readOnly ? undefined : onUiAction}
				key={renderKey}
				message={m}
				toolResults={toolResults}
				liveOutputs={messageHasIdIn(m, liveOutputs) ? liveOutputs : EMPTY_LIVE}
				toolStatuses={messageHasIdIn(m, toolStatuses) ? toolStatuses : EMPTY_STATUSES}
				streaming={isStreamingThis}
				onKillBash={readOnly ? undefined : onKillBash}
				onRetry={!readOnly && m.id === lastId ? onRetry : undefined}
				toolsWrap={effectiveToolsWrap}
				toolImages={toolImages}
				thinkingWrap={thinkingWrap}
				isLast={m.id === lastId}
				onEdit={readOnly ? undefined : onEdit}
				readOnly={readOnly}
				messageLabel={messageLabels?.get(m.id)}
				onRollbackEdit={rollbackEdit}
				canRollbackEdit={!readOnly && !!onEdit && precedingQuestions.has(m.id)}
				questionAttachments={questionAttachments.get(m.id)}
				editRequest={
					editRequest && editRequest.session === state.sessionFile && editRequest.id === m.id ? editRequest : undefined
				}
				searchActive={searchOpen}
				hideProcessBlocks={quietActive && !allowProcess}
			/>
		);
	};

	return (
		<div className={`messages-wrap${exportImage.open ? " messages-exporting" : ""}`}>
			<SelectionQuoteButton
				rootRef={scrollRef}
				sessionId={state.sessionId}
				enabled={!exportImage.open}
				translateEnabled={quickAskTranslateEnabled}
				onSelect={pauseForSelection}
			/>
			<div
				className={`messages${searchOpen || anchorLock ? "" : stickBottom && !escapedRef.current ? "" : " anchor-live"}`}
				data-chat-transcript=""
				ref={scrollRef}
				onScroll={onScroll}
				onWheel={handleWheel}
				onTouchStart={handleTouchStart}
				onTouchMove={handleTouchMove}
				onPointerDown={handlePointerDown}
			>
				{state.messages.length === 0 &&
					!state.streamingMessage &&
					!state.isStreaming &&
					!minimalNewChat &&
					!reasking && (
						<div className="empty-state">
							<EmptyTemplateCards />
							{!readOnly && uiChatEmpty && uiChatEmpty.length > 0 && (
								<div className="chat-empty-slots">{renderSlotToolbar(uiChatEmpty, onUiAction)}</div>
							)}
						</div>
					)}

				{clusteredItems.map((item) => {
					// 安静模式折叠项（issue #956）：同一份判定，两种呈现 —— fold 折叠行 / zero 零痕迹。
					if (item.type === "quiet_fold") {
						const open = quietExpanded.has(item.id);
						const summary = summarizeQuietFold(item.messages);
						const label = t("quietHidden", { count: summary.total });
						const actions = summarizeQuietActions(item.messages);
						const actionSummary =
							actions.length > 0
								? actions.length <= 3
									? actions.join(", ")
									: `${actions.slice(0, 3).join(", ")} +${actions.length - 3}`
								: summary.thinking > 0
									? t("thinking")
									: "";
						const displayLabel = actionSummary ? `${label} · ${actionSummary}` : label;
						const chips: string[] = [];
						if (summary.thinking) chips.push(`${t("thinking")} ${summary.thinking}`);
						if (summary.tools) chips.push(`${t("toolCalls")} ${summary.tools}`);
						if (summary.bash) chips.push(`${t("bashRuns")} ${summary.bash}`);
						if (summary.collab) chips.push(`${t("subagentBadge")} ${summary.collab}`);
						const toggle = () => toggleQuietFold(item.id);
						const onKeyDown = (e: React.KeyboardEvent) => {
							if (e.key !== "Enter" && e.key !== " ") return;
							e.preventDefault();
							toggle();
						};
						return (
							<Fragment key={item.id}>
								{quietMode.style === "zero" ? (
									<div
										className="quiet-gap"
										role="button"
										tabIndex={0}
										aria-expanded={open}
										title={displayLabel}
										aria-label={displayLabel}
										onClick={toggle}
										onKeyDown={onKeyDown}
									/>
								) : (
									<button
										type="button"
										className={`quiet-fold-toggle${open ? " is-open" : ""}`}
										aria-expanded={open}
										title={chips.length > 0 ? `${displayLabel} (${chips.join(" · ")})` : displayLabel}
										onClick={toggle}
									>
										<span>{displayLabel}</span>
										<FiChevronRight className="quiet-fold-chevron" aria-hidden="true" />
									</button>
								)}
								{open && (
									<div className="turn-tools-trail">{item.messages.map((m) => renderMessageCard(m, false, true))}</div>
								)}
							</Fragment>
						);
					}
					if (item.type === "tool_cluster") {
						const streamingId = state.streamingMessage?.id;
						const isStreamingCluster =
							(streamingId ? item.messages.some((m) => m.id === streamingId) : false) ||
							(state.isStreaming && item.messages.some((m) => m.id === lastId));
						const isClusterPinned = item.messages.some((m) => pinned.has(m.id));
						const isClusterAlways = item.messages.some((m) => alwaysSet.has(m.id));
						const isClusterHidden = effectiveHidden.has(item.id);
						const transparent = !flowStream && !item.messages.every(isPureToolMessage);
						const showCluster =
							!virtualOn || isStreamingCluster || isClusterPinned || isClusterAlways || !isClusterHidden;
						const isDenseCluster = item.messages.filter(isPureToolMessage).length >= 4;

						return (
							<LazyToolCluster
								key={`cluster-${stableKeyMap.get(item.messages[0].id) ?? item.messages[0].id}`}
								id={item.id}
								show={showCluster}
								placeholderHeight={getPlaceholderHeight(
									item.id,
									fingerprints.get(item.id) ?? -1,
									heightMetaRef.current,
									estimateClusterHeight(item.messages, flowStream),
								)}
								attachEl={attachEl}
								onMeasured={storeHeight}
								variant={flowStream ? "flow" : transparent ? "contents" : "trail"}
							>
								{item.messages.map((m) => renderMessageCard(m, isDenseCluster))}
							</LazyToolCluster>
						);
					}

					const m = item.message;
					const fold = reviewFoldKind(m);
					if (fold && !expanded.has(m.id)) {
						return (
							<CollapsedMessage
								key={m.id}
								message={m}
								onExpand={expand}
								summary={
									fold.kind === "prompt"
										? t("goalBarReviewing")
										: fold.verdict === "pass"
											? t("goalBarPassed")
											: t("goalBarFailed")
								}
							/>
						);
					}
					const qIdx = m.role === "user" ? qnIndex.get(m.id) : undefined;
					const show = !virtualOn || alwaysSet.has(m.id) || pinned.has(m.id) || !effectiveHidden.has(m.id);
					const isStreamingThis =
						(state.streamingMessage ? m.id === state.streamingMessage.id : state.isStreaming && m.id === lastId) &&
						(m.role === "assistant" || !m.role);
					const renderKey = stableKeyMap.get(m.id) ?? m.id;
					return (
						<LazyMount
							key={renderKey}
							id={m.id}
							show={show}
							height={getPlaceholderHeight(
								m.id,
								fingerprints.get(m.id) ?? -1,
								heightMetaRef.current,
								estimateMessageHeight(m.role, m.customType),
							)}
							containerRef={scrollRef}
							onMeasured={storeHeight}
							lazyRef={attachEl}
						>
							<Message
								uiMessageActions={uiMessageActions}
								uiContextMessage={uiContextMessage}
								uiContextToolCall={uiContextToolCall}
								uiToolCardFooter={uiToolCardFooter}
								onUiAction={readOnly ? undefined : onUiAction}
								key={renderKey}
								message={m}
								qnIndex={qIdx}
								qnActive={qIdx !== undefined ? qIdx === activeIdx : undefined}
								onJump={jumpTo}
								toolResults={toolResults}
								liveOutputs={messageHasIdIn(m, liveOutputs) ? liveOutputs : EMPTY_LIVE}
								toolStatuses={messageHasIdIn(m, toolStatuses) ? toolStatuses : EMPTY_STATUSES}
								streaming={isStreamingThis}
								onKillBash={readOnly ? undefined : onKillBash}
								onRetry={!readOnly && m.id === lastId ? onRetry : undefined}
								toolsWrap={toolsWrap}
								toolImages={toolImages}
								thinkingWrap={thinkingWrap}
								isLast={m.id === lastId}
								onEdit={readOnly ? undefined : onEdit}
								readOnly={readOnly}
								messageLabel={messageLabels?.get(m.id)}
								onRollbackEdit={rollbackEdit}
								canRollbackEdit={!readOnly && !!onEdit && precedingQuestions.has(m.id)}
								editRequest={
									editRequest && editRequest.session === state.sessionFile && editRequest.id === m.id
										? editRequest
										: undefined
								}
								questionAttachments={questionAttachments.get(m.id)}
								onCollapse={fold ? collapse : undefined}
								searchActive={searchOpen}
								autoExpand={m.id === freshCompactionId}
							/>
						</LazyMount>
					);
				})}
				{state.retry && state.isStreaming && (
					<div className="retry-notice" role="status" title={state.retry.errorMessage || undefined}>
						<span className="retry-pulse" />
						<span className="retry-text">
							{state.retry.maxAttempts > 0
								? t("retryingApi", {
										attempt: Math.max(1, state.retry.attempt),
										max: state.retry.maxAttempts,
										error: state.retry.errorMessage,
									})
								: t("retryingApiSoon", { error: state.retry.errorMessage })}
						</span>
					</div>
				)}
				{state.compaction && <CompactionBanner compaction={state.compaction} />}
				{(state.isStreaming || reasking) && messages.length === 0 && (
					<div className="streaming-wait">{t("waitingResponse")}</div>
				)}
				{(state.queue.entries?.steering ?? state.queue.steering).map((item, i) => {
					const isObj = typeof item !== "string";
					const text = isObj ? item.text : item;
					const id = isObj ? item.id : undefined;
					return (
						<QueuedMessage
							key={id || `q-steer-${i}`}
							kind="steer"
							text={text}
							parsed={splitQuotedPrompt(text)}
							index={i}
							id={id}
							onRemoveQueued={readOnly ? undefined : onRemoveQueued}
							onRecallQueued={readOnly ? undefined : onRecallQueued}
						/>
					);
				})}
				{(state.queue.entries?.followUp ?? state.queue.followUp).map((item, i) => {
					const isObj = typeof item !== "string";
					const text = isObj ? item.text : item;
					const id = isObj ? item.id : undefined;
					return (
						<QueuedMessage
							key={id || `q-fu-${i}`}
							kind="followUp"
							text={text}
							parsed={splitQuotedPrompt(text)}
							index={i}
							id={id}
							onRemoveQueued={readOnly ? undefined : onRemoveQueued}
							onRecallQueued={readOnly ? undefined : onRecallQueued}
						/>
					);
				})}
				{!readOnly && state.actionSuggestions && state.actionSuggestions.length > 0 && (
					<div className="action-suggestions" aria-label={t("actionSuggestions")}>
						<div className="action-suggestions-list">
							{state.actionSuggestions.map((action) => (
								<button
									key={action.id}
									type="button"
									className="action-suggestion-chip"
									title={
										action.prompt !== action.label ? t("actionSuggestionsTip", { prompt: action.prompt }) : action.label
									}
									disabled={state.isStreaming}
									onClick={() => {
										scrollToBottom();
										appSend({ type: "prompt", text: action.prompt });
									}}
								>
									<span className="action-suggestion-label">{action.label}</span>
									<span className="action-suggestion-icon" aria-hidden="true">
										↵
									</span>
								</button>
							))}
						</div>
					</div>
				)}
			</div>
			{!stickBottom && (
				<button
					type="button"
					className="scroll-bottom"
					title={t("backToBottom")}
					aria-label={t("backToBottom")}
					onClick={scrollToBottom}
				>
					<FiArrowDown />
					<span className="scroll-bottom-label">{t("backToBottom")}</span>
				</button>
			)}
			<SearchBar
				containerRef={scrollRef}
				messages={messages}
				collapsedIds={collapsedIds}
				toolResults={toolResults}
				onExpand={expand}
				onProgrammaticScroll={() => {
					pauseForSelection();
				}}
				open={searchOpen}
				onClose={() => setSearchOpen(false)}
			/>
			{questions.length > 0 && !hideQuestionNav && (
				<div
					className={`qn-rail ${many ? "many" : ""}`}
					ref={railRef}
					aria-label={t("questionNavTitle")}
					style={{ "--rail-gap": `${railGap}px` } as CSSProperties}
				>
					{railIndices.map((i) => {
						const q = questions[i];
						return (
							<button
								type="button"
								key={q.id}
								className={`qn-bar ${i === activeIdx ? "active" : ""}`}
								aria-label={`${i + 1}. ${q.text}`}
								onClick={() => jumpTo(q.id)}
							>
								<span className="qn-bar-text">
									{i + 1}. {q.text}
								</span>
							</button>
						);
					})}
					{many && (
						<div className="qn-list">
							{questions.map((q, i) => (
								<button
									type="button"
									key={q.id}
									className={`qn-list-item ${i === activeIdx ? "active" : ""}`}
									aria-label={`${i + 1}. ${q.text}`}
									onClick={() => jumpTo(q.id)}
								>
									<span className="qn-list-idx">{i + 1}</span>
									<span className="qn-list-text">{q.text}</span>
								</button>
							))}
						</div>
					)}
				</div>
			)}
			<SaveImageDialog />
		</div>
	);
});
