/**
 * 用量采样的**客户端账本**：会话内每个 `stats` 变化点记一条，供底栏费用面板画曲线。
 *
 * 边界（与需求一致）：只统计**当前会话**，数据只住浏览器（localStorage，跨刷新续上同一会话的曲线），
 * 不上报服务端、不写服务端磁盘。写盘有上限（每会话 `USAGE_SAMPLE_LIMIT` 条、最多
 * `MAX_CONVERSATIONS` 个会话，按最后采样时间淘汰），所以不会无声地撑爆配额。
 *
 * 纯逻辑（差分 / 汇总 / 曲线）在 `usage-series.ts`，这里只负责「存 + 订阅」。
 */
import { useSyncExternalStore } from "react";
import {
	appendUsageSample,
	isContextOnlyChange,
	sameUsageSample,
	shouldRecordContextOnly,
	usageSampleOf,
	type UsageSample,
	type UsageStatsLike,
} from "./usage-series";

const STORAGE_KEY = "pi-web-ui:usage-history:v1";
const MAX_CONVERSATIONS = 8;
const PERSIST_DELAY_MS = 800;
const EMPTY: UsageSample[] = [];

const store = new Map<string, UsageSample[]>();
const listeners = new Set<() => void>();
let loaded = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function isSample(value: unknown): value is UsageSample {
	if (!value || typeof value !== "object") return false;
	const sample = value as Record<string, unknown>;
	return (
		typeof sample.t === "number" &&
		typeof sample.engine === "string" &&
		["cost", "input", "output", "cacheRead", "cacheWrite", "contextTokens"].every(
			(key) => typeof sample[key] === "number",
		)
	);
}

function load(): void {
	if (loaded) return;
	loaded = true;
	try {
		const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
		if (!raw) return;
		const parsed: unknown = JSON.parse(raw);
		if (!parsed || typeof parsed !== "object") return;
		for (const [conversationId, value] of Object.entries(parsed as Record<string, unknown>)) {
			if (!conversationId || !Array.isArray(value)) continue;
			const samples = value.filter(isSample);
			if (samples.length > 0) store.set(conversationId, samples);
		}
	} catch {
		// 配额 / 沙盒拒绝 / 坏 JSON：当作没有历史，曲线从这一刻重新开始。
	}
}

function prune(): void {
	if (store.size <= MAX_CONVERSATIONS) return;
	const ranked = [...store.entries()]
		.map(([conversationId, samples]) => ({ conversationId, t: samples[samples.length - 1]?.t ?? 0 }))
		.sort((a, b) => b.t - a.t);
	for (const { conversationId } of ranked.slice(MAX_CONVERSATIONS)) store.delete(conversationId);
}

function persist(): void {
	if (persistTimer !== null) return;
	persistTimer = setTimeout(() => {
		persistTimer = null;
		prune();
		try {
			globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(store)));
		} catch {
			// 写不进去就只留内存版：面板照常工作，只是刷新后曲线重来。
		}
	}, PERSIST_DELAY_MS);
}

function notify(): void {
	// eslint-disable-next-line unicorn/no-useless-spread -- snapshot: 订阅者可能在回调里退订，先取副本再遍历
	for (const listener of [...listeners]) {
		try {
			listener();
		} catch {
			// 一个订阅者抛错不该影响其它订阅者。
		}
	}
}

/**
 * 记一条采样。读数与上一条完全相同（同一帧重复出、或流式期间 stats 没动）时**什么都不做**，
 * 所以调用方可以放心地挂在每帧上。
 */
export function recordUsageSample(input: {
	conversationId: string;
	engine: string;
	/** 快照里的 `stats`；早期帧 / 桩状态可能没有，缺了就这一帧不记（不造 0 样本）。 */
	stats: UsageStatsLike | null | undefined;
	now?: number;
}): void {
	const { conversationId, engine, stats } = input;
	if (!conversationId || !stats) return;
	load();
	const prev = store.get(conversationId) ?? EMPTY;
	const sample = usageSampleOf(engine, stats, input.now ?? Date.now());
	const last = prev[prev.length - 1];
	if (last) {
		if (sameUsageSample(last, sample)) return;
		// 流式期间只有上下文在长：按「至少隔 2s、至少动 256 token」节流，
		// 免得一场长回复把采样上限刷满、把前面的回合挤掉。
		if (isContextOnlyChange(last, sample) && !shouldRecordContextOnly(last, sample)) return;
	}
	store.set(conversationId, appendUsageSample(prev, sample));
	persist();
	notify();
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** 某个会话的采样（引用稳定：没新样本时返回同一个数组）。 */
export function readUsageSamples(conversationId: string): UsageSample[] {
	load();
	return store.get(conversationId) ?? EMPTY;
}

/** 某个会话的采样订阅（面板用）。 */
export function useUsageSamples(conversationId: string): UsageSample[] {
	return useSyncExternalStore(
		subscribe,
		() => readUsageSamples(conversationId),
		() => EMPTY,
	);
}

/** 单测用：清空内存账本与待写盘定时器。 */
export function resetUsageHistory(): void {
	if (persistTimer !== null) {
		clearTimeout(persistTimer);
		persistTimer = null;
	}
	store.clear();
	loaded = false;
}
