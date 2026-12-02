import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ClientMessage, UiMessage, UiState } from "../../../types";
import { computeEarlierCount } from "../../../history-window";
import { appSend } from "../../../app-globals";

interface UseReversePaginationParams {
	state: UiState;
	messages: readonly UiMessage[];
	preview: boolean;
	readOnly: boolean;
	reversePagination: boolean;
	flowStream: boolean;
	keepRecentCount: number;
	exportOpen: boolean;
	searchOpen: boolean;
	scrollRef: RefObject<HTMLDivElement | null>;
}

/**
 * 管理消息列表的倒序分页、首屏渐进绘制以及向前加载历史消息时的滚动锚点稳定。
 */
export function useReversePagination({
	state,
	messages,
	preview,
	readOnly,
	reversePagination,
	flowStream,
	keepRecentCount,
	exportOpen,
	searchOpen,
	scrollRef,
}: UseReversePaginationParams) {
	const defaultPageSize = flowStream ? Math.max(240, keepRecentCount * 2) : Math.max(60, keepRecentCount * 2);
	const earlierPageSize = flowStream ? 120 : 30;
	const FIRST_PAINT_COUNT = 10;
	const firstPaintSize = Math.min(defaultPageSize, FIRST_PAINT_COUNT);
	const [visibleCount, setVisibleCount] = useState<number>(() => firstPaintSize);
	const convKey = `${state.conversationId ?? ""}:${state.sessionFile ?? ""}`;
	const [lastPreview, setLastPreview] = useState(preview);
	const previewHandoff = lastPreview && !preview;
	if (lastPreview !== preview) setLastPreview(preview);

	const prevPagingConvKeyRef = useRef(convKey);
	const prevMsgLenRef = useRef(messages.length);
	const prevFirstMsgIdRef = useRef(messages[0]?.id);
	const initialPreloadConvRef = useRef<string | null>(null);
	const pendingAnchorRef = useRef<{
		sh: number;
		st: number;
		id: string | null;
		top: number;
		msgLen: number;
		firstId: string | undefined;
	} | null>(null);
	const pagePendingRef = useRef(false);
	const [anchorLock, setAnchorLock] = useState(false);
	const anchorLockRef = useRef(false);
	const setAnchorLockBoth = useCallback((v: boolean) => {
		anchorLockRef.current = v;
		setAnchorLock(v);
	}, []);
	const settleRafRef = useRef(0);
	const settleBaseRef = useRef<{ id: string | null; top: number; sh: number; st: number } | null>(null);

	const findTopAnchor = useCallback((): { id: string | null; top: number } | null => {
		const el = scrollRef.current;
		if (!el) return null;
		const cTop = el.getBoundingClientRect().top;
		const nodes = el.querySelectorAll<HTMLElement>("[data-lazy-id]");
		for (let i = 0; i < nodes.length; i++) {
			const node = nodes[i];
			const r = node.getBoundingClientRect();
			if (r.bottom > cTop + 2) return { id: node.dataset.lazyId ?? null, top: r.top - cTop };
		}
		return null;
	}, [scrollRef]);

	const cancelSettle = useCallback(() => {
		if (settleRafRef.current) {
			cancelAnimationFrame(settleRafRef.current);
			settleRafRef.current = 0;
		}
		settleBaseRef.current = null;
	}, []);

	const capturePrependAnchor = useCallback(() => {
		const el = scrollRef.current;
		const a = findTopAnchor();
		pendingAnchorRef.current = {
			sh: el ? el.scrollHeight : 0,
			st: el ? el.scrollTop : 0,
			id: a?.id ?? null,
			top: a?.top ?? 0,
			msgLen: messages.length,
			firstId: messages[0]?.id,
		};
	}, [findTopAnchor, messages, scrollRef]);

	const restorePrependAnchor = useCallback(
		(pend: { sh: number; st: number; id: string | null; top: number }) => {
			const el = scrollRef.current;
			if (!el) return;
			if (pend.id) {
				let node: HTMLElement | null = null;
				try {
					node = el.querySelector<HTMLElement>('[data-lazy-id="' + CSS.escape(pend.id) + '"]');
				} catch {
					node = null;
				}
				if (node) {
					const drift = node.getBoundingClientRect().top - el.getBoundingClientRect().top - pend.top;
					if (drift !== 0) el.scrollTop += drift;
					return;
				}
			}
			el.scrollTop = pend.st + (el.scrollHeight - pend.sh);
		},
		[scrollRef],
	);

	const settlePrepend = useCallback(() => {
		const pend = pendingAnchorRef.current;
		const el = scrollRef.current;
		if (!el || !pend) return;
		cancelSettle();
		setAnchorLockBoth(true);
		restorePrependAnchor(pend);
		const cur = findTopAnchor();
		settleBaseRef.current = {
			id: cur?.id ?? null,
			top: cur?.top ?? 0,
			sh: el.scrollHeight,
			st: el.scrollTop,
		};
		let frames = 0;
		let still = 0;
		const step = () => {
			settleRafRef.current = 0;
			const root = scrollRef.current;
			const base = settleBaseRef.current;
			if (!root || !base) {
				setAnchorLockBoth(false);
				return;
			}
			if (Math.abs(root.scrollTop - base.st) > 2) {
				const fresh = findTopAnchor();
				settleBaseRef.current = {
					id: fresh?.id ?? null,
					top: fresh?.top ?? 0,
					sh: root.scrollHeight,
					st: root.scrollTop,
				};
				still = 0;
			} else {
				let drift = 0;
				let found = false;
				if (base.id) {
					let node: HTMLElement | null = null;
					try {
						node = root.querySelector<HTMLElement>('[data-lazy-id="' + CSS.escape(base.id) + '"]');
					} catch {
						node = null;
					}
					if (node) {
						found = true;
						drift = node.getBoundingClientRect().top - root.getBoundingClientRect().top - base.top;
					}
				}
				if (!found) {
					drift = root.scrollHeight - base.sh;
					const fresh = findTopAnchor();
					if (drift !== 0) root.scrollTop += drift;
					settleBaseRef.current = {
						id: fresh?.id ?? null,
						top: fresh?.top ?? 0,
						sh: root.scrollHeight,
						st: root.scrollTop,
					};
				} else {
					if (drift !== 0) root.scrollTop += drift;
					settleBaseRef.current = { ...base, sh: root.scrollHeight, st: root.scrollTop };
				}
				still = drift === 0 ? still + 1 : 0;
			}
			frames++;
			if ((still >= 3 && frames >= 4) || frames >= 30) {
				settleBaseRef.current = null;
				setAnchorLockBoth(false);
				return;
			}
			settleRafRef.current = requestAnimationFrame(step);
		};
		settleRafRef.current = requestAnimationFrame(step);
	}, [cancelSettle, findTopAnchor, restorePrependAnchor, scrollRef, setAnchorLockBoth]);

	if (prevPagingConvKeyRef.current !== convKey || previewHandoff) {
		prevPagingConvKeyRef.current = convKey;
		initialPreloadConvRef.current = null;
		setVisibleCount(
			previewHandoff ? Math.max(firstPaintSize, Math.min(visibleCount, prevMsgLenRef.current)) : firstPaintSize,
		);
		prevMsgLenRef.current = messages.length;
		prevFirstMsgIdRef.current = messages[0]?.id;
		pendingAnchorRef.current = null;
		cancelSettle();
		if (anchorLockRef.current) setAnchorLockBoth(false);
		pagePendingRef.current = false;
	}

	useLayoutEffect(() => {
		const delta = messages.length - prevMsgLenRef.current;
		prevMsgLenRef.current = messages.length;
		const firstId = messages[0]?.id;
		const isPrepend = firstId !== prevFirstMsgIdRef.current;
		prevFirstMsgIdRef.current = firstId;

		if (delta <= 0) return;
		setVisibleCount((cur) => cur + delta);
		if (!isPrepend) return;
		pagePendingRef.current = false;
	}, [messages.length, messages]);

	useLayoutEffect(() => {
		const pend = pendingAnchorRef.current;
		if (!pend) return;
		const firstId = messages[0]?.id;
		const serverArrived = firstId !== pend.firstId;
		const pureLocal = messages.length === pend.msgLen && !serverArrived;
		if (!serverArrived && !pureLocal) return;
		if (pagePendingRef.current && pureLocal) {
			settlePrepend();
			capturePrependAnchor();
			return;
		}
		pendingAnchorRef.current = null;
		settlePrepend();
	}, [visibleCount, messages, capturePrependAnchor, settlePrepend]);

	const isPagingActive = !!reversePagination && !exportOpen && !searchOpen;
	useEffect(() => {
		if (!isPagingActive || visibleCount >= defaultPageSize) return;
		let raf2 = 0;
		const raf1 = requestAnimationFrame(() => {
			raf2 = requestAnimationFrame(() => {
				startTransition(() => setVisibleCount((cur) => (cur < defaultPageSize ? defaultPageSize : cur)));
			});
		});
		return () => {
			cancelAnimationFrame(raf1);
			cancelAnimationFrame(raf2);
		};
	}, [isPagingActive, visibleCount, defaultPageSize, convKey]);

	const effectiveVisibleCount = isPagingActive ? Math.min(messages.length, visibleCount) : messages.length;
	useEffect(() => {
		pagePendingRef.current = false;
	}, [state.historyStart, state.historyTotal]);

	const historyStart = Math.max(0, state.historyStart ?? 0);
	const historyStartRef = useRef(historyStart);
	historyStartRef.current = historyStart;

	const earlierCount = computeEarlierCount({
		isPagingActive,
		totalMessages: messages.length,
		visibleCount,
		historyStart,
	});
	const hasEarlier = !preview && !exportOpen && !searchOpen && earlierCount > 0;
	const visibleMessages =
		isPagingActive && effectiveVisibleCount < messages.length ? messages.slice(-effectiveVisibleCount) : messages;

	const requestServerPage = useCallback(
		(opts: { count?: number; all?: boolean }) => {
			if (preview || readOnly) return;
			if (pagePendingRef.current) return;
			pagePendingRef.current = true;
			cancelSettle();
			capturePrependAnchor();
			const firstMsgId = messages[0]?.id;
			const curStart = historyStartRef.current;
			appSend(
				opts.all
					? ({
							type: "load_earlier_messages",
							all: true,
							conversationId: state.conversationId ?? undefined,
							beforeId: firstMsgId,
							before: curStart,
						} satisfies ClientMessage)
					: ({
							type: "load_earlier_messages",
							count: opts.count ?? earlierPageSize,
							conversationId: state.conversationId ?? undefined,
							beforeId: firstMsgId,
							before: curStart,
						} satisfies ClientMessage),
			);
			setTimeout(() => {
				pagePendingRef.current = false;
			}, 3000);
		},
		[preview, readOnly, messages, earlierPageSize, cancelSettle, capturePrependAnchor, state.conversationId],
	);

	const loadEarlier = useCallback(
		(count?: number) => {
			if (preview) return;
			const page = count ?? earlierPageSize;
			cancelSettle();
			if (isPagingActive && messages.length - visibleCount >= page) {
				capturePrependAnchor();
				setVisibleCount((cur) => Math.min(messages.length, cur + page));
				return;
			}
			if (isPagingActive && messages.length > visibleCount) {
				capturePrependAnchor();
				setVisibleCount(messages.length);
			}
			if (historyStartRef.current > 0) requestServerPage({ count: page });
		},
		[
			preview,
			isPagingActive,
			messages,
			visibleCount,
			requestServerPage,
			earlierPageSize,
			cancelSettle,
			capturePrependAnchor,
		],
	);

	const hasEarlierRef = useRef(hasEarlier);
	hasEarlierRef.current = hasEarlier;
	const loadEarlierRef = useRef(loadEarlier);
	loadEarlierRef.current = loadEarlier;

	useEffect(() => {
		const cid = state.conversationId;
		if (!cid || initialPreloadConvRef.current === cid) return;
		if (!hasEarlier || preview) return;
		const timer = setTimeout(() => {
			if (initialPreloadConvRef.current === cid) return;
			initialPreloadConvRef.current = cid;
			if (hasEarlierRef.current) {
				loadEarlier();
			}
		}, 150);
		return () => clearTimeout(timer);
	}, [state.conversationId, hasEarlier, preview, loadEarlier]);

	const needsFullHistory = !preview && (searchOpen || exportOpen);
	useEffect(() => {
		if (!needsFullHistory) return;
		if (historyStartRef.current > 0) requestServerPage({ all: true });
	}, [needsFullHistory, requestServerPage]);

	return {
		convKey,
		previewHandoff,
		anchorLock,
		anchorLockRef,
		visibleCount,
		setVisibleCount,
		isPagingActive,
		hasEarlier,
		earlierCount,
		visibleMessages,
		hasEarlierRef,
		loadEarlier,
		loadEarlierRef,
		cancelSettle,
	};
}
