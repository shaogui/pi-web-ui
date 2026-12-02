import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { applyVisibilityDelta, contentFingerprint, pickAlways, type HeightEntry } from "../../../lazy-window";
import type { QuietItem } from "../../../quiet-fold";
import type { UiMessage } from "../../../types";
import { clusterMessages, type ClusterOptions } from "./message-clustering";

const EMPTY_ID_SET: ReadonlySet<string> = new Set();
const EMPTY_FP: ReadonlyMap<string, number> = new Map();

export const VIRTUAL_MIN = 30;
export const LAZY_MOUNT_MARGIN = 1200;
export const LAZY_UNMOUNT_MARGIN = 2400;
export const ALWAYS_BUDGET = 1600;

export interface UseLazyWindowParams {
	scrollRef: RefObject<HTMLDivElement | null>;
	convKey: string;
	previewHandoff: boolean;
	messages: readonly UiMessage[];
	stateMessages: readonly UiMessage[];
	clusteredItems: readonly QuietItem[];
	clusterOptions: ClusterOptions;
	keepRecentCount: number;
	reversePagination: boolean;
	searchOpen: boolean;
	quietActive: boolean;
	expanded: ReadonlySet<string>;
}

/**
 * 基于双阈值 IntersectionObserver 管理对话消息的视口虚拟挂载与卸载，
 * 避免滚动过程中同步遍历 DOM 读取 getBoundingClientRect / offsetHeight。
 */
export function useLazyWindow({
	scrollRef,
	convKey,
	previewHandoff,
	messages,
	stateMessages,
	clusteredItems,
	clusterOptions,
	keepRecentCount,
	reversePagination,
	searchOpen,
	quietActive,
	expanded,
}: UseLazyWindowParams) {
	const [hidden, setHidden] = useState<Set<string>>(() => {
		if (reversePagination || stateMessages.length <= VIRTUAL_MIN) return new Set();
		const always = pickAlways(stateMessages, new Map(), Math.max(ALWAYS_BUDGET, keepRecentCount * 120));
		const init = new Set<string>();
		for (const m of stateMessages) {
			if (!always.has(m.id)) init.add(m.id);
		}
		for (const it of clusterMessages(stateMessages, clusterOptions)) {
			if (it.type === "tool_cluster" && it.messages.every((m) => !always.has(m.id))) {
				init.add(it.id);
			}
		}
		return init;
	});

	const heightsRef = useRef(new Map<string, number>());
	const heightMetaRef = useRef(new Map<string, HeightEntry>());
	const elsRef = useRef(new Map<string, HTMLDivElement>());

	const virtualOn = !reversePagination && stateMessages.length > VIRTUAL_MIN && !searchOpen && !quietActive;
	const virtualOnRef = useRef(virtualOn);
	virtualOnRef.current = virtualOn;

	const baseAlways = useMemo(
		() =>
			virtualOn
				? pickAlways(messages, heightsRef.current, Math.max(ALWAYS_BUDGET, keepRecentCount * 120))
				: EMPTY_ID_SET,
		[virtualOn, messages, keepRecentCount],
	);
	const alwaysSet = useMemo(() => {
		const set = new Set(baseAlways);
		for (const it of clusteredItems) {
			if (it.type === "tool_cluster" && it.messages.some((m) => baseAlways.has(m.id))) {
				set.add(it.id);
			}
		}
		return set;
	}, [baseAlways, clusteredItems]);
	const alwaysRef = useRef(alwaysSet);
	alwaysRef.current = alwaysSet;

	const fingerprints = useMemo(() => {
		if (!virtualOn) return EMPTY_FP;
		const m = new Map<string, number>();
		for (const msg of stateMessages) m.set(msg.id, contentFingerprint(msg));
		for (const it of clusteredItems) {
			if (it.type === "tool_cluster") {
				let sum = 0;
				for (const msg of it.messages) sum += m.get(msg.id) ?? 0;
				m.set(it.id, sum);
			}
		}
		return m;
	}, [virtualOn, stateMessages, clusteredItems]);

	const fpRef = useRef(fingerprints);
	fpRef.current = fingerprints;

	const hiddenRef = useRef(hidden);
	let effectiveHidden = hidden;
	const prevLazyConvKeyRef = useRef(convKey);
	if (prevLazyConvKeyRef.current !== convKey || previewHandoff) {
		prevLazyConvKeyRef.current = convKey;
		const keep = new Set(stateMessages.map((m) => m.id));
		for (const it of clusterMessages(stateMessages, clusterOptions)) {
			if (it.type === "tool_cluster") keep.add(it.id);
		}
		for (const id of elsRef.current.keys()) {
			if (!keep.has(id)) elsRef.current.delete(id);
		}
		if (!reversePagination && stateMessages.length > VIRTUAL_MIN) {
			const newAlways = pickAlways(stateMessages, heightsRef.current, Math.max(ALWAYS_BUDGET, keepRecentCount * 120));
			const mountedNow = previewHandoff ? new Set(elsRef.current.keys()) : null;
			const nextHidden = new Set<string>();
			for (const m of stateMessages) {
				if (!newAlways.has(m.id) && !mountedNow?.has(m.id)) nextHidden.add(m.id);
			}
			for (const it of clusterMessages(stateMessages, clusterOptions)) {
				if (
					it.type === "tool_cluster" &&
					!mountedNow?.has(it.id) &&
					it.messages.every((m) => !newAlways.has(m.id) && !mountedNow?.has(m.id))
				) {
					nextHidden.add(it.id);
				}
			}
			effectiveHidden = nextHidden;
			setHidden(nextHidden);
			hiddenRef.current = nextHidden;
		} else if (hidden.size > 0) {
			const empty = new Set<string>();
			effectiveHidden = empty;
			setHidden(empty);
			hiddenRef.current = empty;
		}
	}
	hiddenRef.current = effectiveHidden;

	const recordMeasured = useCallback((id: string, h: number, fp?: number) => {
		if (fp === undefined) return;
		heightMetaRef.current.set(id, { h, len: fp });
		heightsRef.current.set(id, h);
	}, []);

	const storeHeight = useCallback(
		(id: string, h: number) => {
			recordMeasured(id, h, fpRef.current.get(id));
		},
		[recordMeasured],
	);

	const mountObserverRef = useRef<IntersectionObserver | null>(null);
	const unmountObserverRef = useRef<IntersectionObserver | null>(null);

	useEffect(() => {
		if (!virtualOn) {
			setHidden((prev) => (prev.size ? new Set<string>() : prev));
			return;
		}
		const root = scrollRef.current;
		if (!root || typeof IntersectionObserver === "undefined") return;

		const mountObs = new IntersectionObserver(
			(entries) => {
				if (!virtualOnRef.current) return;
				const show: string[] = [];
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;
					const id = (entry.target as HTMLElement).dataset.lazyId;
					if (id && hiddenRef.current.has(id)) show.push(id);
				}
				if (show.length > 0) {
					setHidden((prev) => applyVisibilityDelta(prev, show, []));
				}
			},
			{
				root,
				rootMargin: `${LAZY_MOUNT_MARGIN}px 0px ${LAZY_MOUNT_MARGIN}px 0px`,
				threshold: 0,
			},
		);

		const unmountObs = new IntersectionObserver(
			(entries) => {
				if (!virtualOnRef.current) return;
				const hide: string[] = [];
				for (const entry of entries) {
					if (entry.isIntersecting) continue;
					const id = (entry.target as HTMLElement).dataset.lazyId;
					if (id && !alwaysRef.current.has(id) && !hiddenRef.current.has(id)) {
						hide.push(id);
					}
				}
				if (hide.length > 0) {
					setHidden((prev) => applyVisibilityDelta(prev, [], hide));
				}
			},
			{
				root,
				rootMargin: `${LAZY_UNMOUNT_MARGIN}px 0px ${LAZY_UNMOUNT_MARGIN}px 0px`,
				threshold: 0,
			},
		);

		mountObserverRef.current = mountObs;
		unmountObserverRef.current = unmountObs;
		for (const el of elsRef.current.values()) {
			mountObs.observe(el);
			unmountObs.observe(el);
		}

		return () => {
			mountObs.disconnect();
			unmountObs.disconnect();
			mountObserverRef.current = null;
			unmountObserverRef.current = null;
		};
	}, [virtualOn, scrollRef, convKey]);

	const attachEl = useCallback((el: HTMLDivElement | null) => {
		if (!el) return;
		const id = el.dataset.lazyId ?? "";
		if (!id) return;
		const prev = elsRef.current.get(id);
		if (prev === el) return;
		if (prev) {
			mountObserverRef.current?.unobserve(prev);
			unmountObserverRef.current?.unobserve(prev);
		}
		elsRef.current.set(id, el);
		mountObserverRef.current?.observe(el);
		unmountObserverRef.current?.observe(el);
	}, []);

	useEffect(() => {
		const ids = new Set(stateMessages.map((m) => m.id));
		for (const it of clusteredItems) {
			if (it.type === "tool_cluster") ids.add(it.id);
		}
		for (const [id, el] of elsRef.current) {
			if (ids.has(id)) continue;
			mountObserverRef.current?.unobserve(el);
			unmountObserverRef.current?.unobserve(el);
			elsRef.current.delete(id);
			heightsRef.current.delete(id);
			heightMetaRef.current.delete(id);
		}
		setHidden((prev) => {
			let changed = false;
			const next = new Set<string>();
			for (const id of prev) {
				if (ids.has(id)) next.add(id);
				else changed = true;
			}
			return changed ? next : prev;
		});
	}, [stateMessages, clusteredItems, expanded]);

	return {
		virtualOn,
		effectiveHidden,
		alwaysSet,
		fingerprints,
		heightsRef,
		heightMetaRef,
		elsRef,
		attachEl,
		storeHeight,
	};
}
