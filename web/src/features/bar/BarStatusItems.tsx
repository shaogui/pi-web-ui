import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { FiCpu, FiDatabase } from "react-icons/fi";
import { LuMessagesSquare } from "react-icons/lu";
import { appSend } from "../../app-globals";
import { cacheMetrics, estimateStreamTokens, streamRate, trimRateSamples, type RateSample } from "../../cache-stats";
import { ContextUsage } from "../../components/ContextUsage";
import { FooterSlotPopover } from "../../components/FooterSlotPopover";
import { UsagePanel } from "../../components/UsagePanel";
import { useFormattedCost } from "../../cost-format";
import { useFooterStatus } from "../../footer-status";
import { formatTokens } from "../../format-tokens";
import { useT } from "../../i18n";
import type { UiSlotEntry } from "../../ui-slots";
import type { ChatState } from "../../use-chat";
import { useUsageSamples } from "../../usage-history";

interface BaseStatusProps {
	id: string;
	custom: string;
	onContextMenu: (e: ReactMouseEvent) => void;
}

export function BarConnItem({
	id,
	chat,
	withName,
	onContextMenu,
}: BaseStatusProps & { chat: ChatState; withName: (v: string) => string }) {
	const t = useT();
	const connClass = chat.ready ? "ok" : chat.status === "closed" ? "error" : "busy";
	const connLabel = chat.ready ? t("connected") : chat.status === "closed" ? t("reconnecting") : t("connecting");
	const hasLatency =
		chat.ready && typeof chat.latencyMs === "number" && Number.isFinite(chat.latencyMs) && chat.latencyMs >= 0;
	const latencyVal = hasLatency ? Math.round(chat.latencyMs as number) : null;
	const latencyText = latencyVal !== null ? `${latencyVal}ms` : null;
	const latencyClass = latencyVal === null ? "" : latencyVal < 100 ? "ok" : latencyVal < 300 ? "mid" : "warn";
	const connTitle = latencyText ? `${connLabel} · ${t("networkLatency")}: ${latencyText}` : connLabel;
	return (
		<span
			className={`bar-item status-item status-conn ${connClass} bar-item-conn`}
			title={connTitle}
			data-tip={connTitle}
			onContextMenu={onContextMenu}
			data-bar-item={id}
		>
			<span className={`status-dot ${connClass}`} />
			<span className="status-conn-label bar-item-text">{withName(connLabel)}</span>
			{latencyText && <span className={`status-latency ${latencyClass}`}>{latencyText}</span>}
		</span>
	);
}

export function BarCtxItem({
	bar,
	chat,
	custom,
	onContextMenu,
}: {
	bar: "top" | "bottom" | "left" | "right";
	chat: ChatState;
	custom: string;
	onContextMenu: (e: ReactMouseEvent) => void;
}) {
	const t = useT();
	const state = chat.state;
	const context = state?.stats?.contextUsage;
	const cap = context?.softCap ?? null;
	const hasCap = cap !== null && cap > 0 && cap < (context?.contextWindow ?? 0);
	const effectiveMax = hasCap ? cap : (context?.contextWindow ?? 0);
	const ctxPercent =
		context?.tokens !== null && context?.tokens !== undefined && effectiveMax > 0
			? Math.min(100, Math.round((context.tokens / effectiveMax) * 100))
			: null;
	const usedFormatted = context?.tokens !== null && context?.tokens !== undefined ? formatTokens(context.tokens) : null;
	const maxFormatted = effectiveMax > 0 ? formatTokens(effectiveMax) : null;
	const ctxSource = context?.contextWindowSource;
	const ctxText =
		usedFormatted !== null && maxFormatted !== null && ctxPercent !== null
			? `${usedFormatted} / ${maxFormatted}`
			: usedFormatted !== null && effectiveMax <= 0
				? `${usedFormatted} / ${t("unknown")}`
				: "—";
	const ctxRingClass = ctxPercent === null ? "" : ctxPercent >= 80 ? "warn" : ctxPercent >= 50 ? "mid" : "ok";
	const sourceLabel =
		ctxSource === "discovered"
			? "CLI"
			: ctxSource === "override"
				? t("settings")
				: ctxSource === "unknown"
					? t("unknown")
					: "";
	const ctxTitle = hasCap
		? `${t("contextUsage")}: ${formatTokens(context?.tokens ?? 0)} / ${formatTokens(cap)} (${t("softCapMarker")}, max ${formatTokens(context?.contextWindow ?? 0)})`
		: cap !== null && cap > 0
			? `${t("contextUsage")}: ${ctxText} · ${t("softCapMarker")}: ${formatTokens(cap)}`
			: `${t("contextUsage")}: ${ctxText}${sourceLabel ? ` (${sourceLabel})` : ""}`;
	const strokeDashoffset =
		ctxPercent !== null && ctxPercent > 0 ? +(31.42 * (1 - Math.min(ctxPercent, 100) / 100)).toFixed(2) : 31.42;

	return (
		<ContextUsage
			key={`${chat.engine}:${state?.conversationId ?? state?.sessionId ?? ""}`}
			context={context}
			bar={bar}
			title={ctxTitle}
			onContextMenu={onContextMenu}
		>
			<svg className={`ctx-ring ${ctxRingClass}`} viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
				<circle className="ctx-ring-bg" cx="7" cy="7" r="5" />
				{ctxPercent !== null && ctxPercent > 0 && (
					<circle
						className="ctx-ring-fill"
						cx="7"
						cy="7"
						r="5"
						strokeDasharray={31.42}
						strokeDashoffset={strokeDashoffset}
						data-percent={ctxPercent}
					/>
				)}
			</svg>
			<span className="bar-item-text">
				{custom ? `${custom} ` : ""}
				{usedFormatted !== null && maxFormatted !== null ? (
					<>
						<span className="ctx-val">{usedFormatted}</span>
						<span className="status-sep">/</span>
						<span className="ctx-max">{maxFormatted}</span>
					</>
				) : (
					ctxText
				)}
			</span>
		</ContextUsage>
	);
}

export function BarCacheItem({ id, chat, custom, onContextMenu }: BaseStatusProps & { chat: ChatState }) {
	const t = useT();
	const cache = cacheMetrics(
		chat.state?.stats?.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	);
	const hitPct = cache.hitRate * 100;
	const hitClass = cache.totalInput === 0 ? "" : cache.hitRate >= 0.7 ? "ok" : cache.hitRate >= 0.4 ? "mid" : "warn";
	const hitText = cache.totalInput > 0 ? `${hitPct.toFixed(1)}%` : "—";
	const cacheTip = t("cacheHitTip", {
		read: formatTokens(cache.read),
		write: formatTokens(cache.write),
		miss: formatTokens(cache.miss),
		input: formatTokens(cache.totalInput),
	});
	const cacheTitle = cache.totalInput > 0 ? `${t("cacheHit")}: ${hitText} · ${cacheTip}` : t("cacheHit");
	const isZero = cache.totalInput === 0;

	return (
		<span
			className={`bar-item status-item status-cache bar-item-cache${isZero ? " is-zero" : ""}`}
			title={cacheTitle}
			data-tip={cacheTitle}
			onContextMenu={onContextMenu}
			data-bar-item={id}
		>
			<FiDatabase className="bar-item-icon" />
			<span className="bar-item-text">
				{custom ? `${custom} ` : ""}
				<b className={`cache-pct ${hitClass}`}>{hitText}</b>
			</span>
		</span>
	);
}

export function BarCostItem({
	id,
	entry,
	chat,
	custom,
	onUiAction,
	onContextMenu,
}: BaseStatusProps & {
	entry: UiSlotEntry;
	chat: ChatState;
	onUiAction?: (item: UiSlotEntry, value?: string) => void;
}) {
	const t = useT();
	const cost = chat.state?.stats?.cost ?? 0;
	const costDisplay = useFormattedCost(cost);
	const footerStatus = useFooterStatus();
	const [footerPopoverOpen, setFooterPopoverOpen] = useState(false);
	const footerSlotRef = useRef<HTMLSpanElement | null>(null);
	const footerPopoverContent = footerStatus?.content ?? null;
	const [usageOpen, setUsageOpen] = useState(false);
	const usageAnchorRef = useRef<HTMLButtonElement | null>(null);
	const usageSamples = useUsageSamples(chat.state?.conversationId ?? "");
	useEffect(() => {
		if (!footerPopoverContent) setFooterPopoverOpen(false);
	}, [footerPopoverContent]);

	const costTip = costDisplay.tooltip || t("cumulativeCost");
	const isZero = cost <= 0;
	const quota = footerStatus;
	const quotaClickable = Boolean(quota?.text) && Boolean(quota?.content || quota?.action);
	const openQuota = () => {
		setUsageOpen(false);
		if (quota?.content) {
			setFooterPopoverOpen((open) => !open);
			return;
		}
		if (quota?.action) onUiAction?.({ ...entry, action: quota.action, source: `plugin:${quota.pluginId ?? ""}` });
	};

	return (
		<span
			className={`bar-item status-item status-cost bar-item-cost${isZero ? " is-zero" : ""}${custom ? " has-name" : ""}`}
			title={costTip}
			data-tip={costTip}
			onContextMenu={onContextMenu}
			data-bar-item={id}
		>
			{custom ? <span className="bar-item-text">{custom}</span> : null}
			<button
				ref={usageAnchorRef}
				type="button"
				className="bar-item-cost-btn"
				aria-label={t("usagePanelOpen")}
				aria-haspopup="dialog"
				aria-expanded={usageOpen}
				onClick={() => {
					setFooterPopoverOpen(false);
					setUsageOpen((open) => !open);
				}}
			>
				{costDisplay.symbol ? <span className="bar-item-char">{costDisplay.symbol}</span> : null}
				<span className="bar-item-text">{costDisplay.value}</span>
			</button>
			{quota ? (
				<span
					ref={footerSlotRef}
					className={`cost-quota${quotaClickable ? " is-clickable" : ""}`}
					data-bar-item="host:cost-quota"
					data-plugin={quota.pluginId ?? ""}
					title={quota.tip || quota.text}
					data-tip={quota.tip || quota.text}
					role={quotaClickable ? "button" : undefined}
					tabIndex={quotaClickable ? 0 : undefined}
					aria-haspopup={quota?.content ? "dialog" : undefined}
					aria-expanded={quota?.content ? footerPopoverOpen : undefined}
					onClick={quotaClickable ? openQuota : undefined}
					onKeyDown={
						quotaClickable
							? (e) => {
									if (e.key !== "Enter" && e.key !== " ") return;
									e.preventDefault();
									e.stopPropagation();
									openQuota();
								}
							: undefined
					}
				>
					<span className="bar-item-char">/</span>
					<span className="bar-item-text">{quota.text}</span>
				</span>
			) : null}
			{quota?.content && footerPopoverOpen ? (
				<FooterSlotPopover
					anchor={footerSlotRef.current}
					content={quota.content}
					onClose={() => setFooterPopoverOpen(false)}
				/>
			) : null}
			{usageOpen ? (
				<UsagePanel samples={usageSamples} anchor={usageAnchorRef} onClose={() => setUsageOpen(false)} />
			) : null}
		</span>
	);
}

export function BarMsgCountItem({
	id,
	chat,
	withName,
	onContextMenu,
}: BaseStatusProps & { chat: ChatState; withName: (v: string) => string }) {
	const t = useT();
	const count = chat.state?.stats?.totalMessages ?? 0;
	const tip = `${t("sessionMessages")}: ${count}`;
	const isZero = count === 0;
	return (
		<span
			className={`bar-item status-item status-msg-count bar-item-msg-count${isZero ? " is-zero" : ""}`}
			title={tip}
			data-tip={tip}
			onContextMenu={onContextMenu}
			data-bar-item={id}
		>
			<LuMessagesSquare className="bar-item-icon" />
			<span className="bar-item-text">{withName(String(count))}</span>
		</span>
	);
}

export function BarWorkingItem({
	id,
	chat,
	named,
	onContextMenu,
}: {
	id: string;
	chat: ChatState;
	named: (fallback: string) => string;
	onContextMenu: (e: ReactMouseEvent) => void;
}) {
	const t = useT();
	const state = chat.state;
	const isStreaming = state?.isStreaming ?? false;
	const timing = state?.turnTiming;
	const timingRunning = !!timing && timing.finishedAt === undefined;
	const [clockNow, setClockNow] = useState(Date.now);

	useEffect(() => {
		if (!timingRunning) return;
		setClockNow(Date.now());
		const timer = window.setInterval(() => setClockNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, [timingRunning, timing?.startedAt]);

	const samplesRef = useRef<RateSample[]>([]);
	const streamEst = state?.streamingMessage ? estimateStreamTokens(state.streamingMessage.content) : 0;
	useEffect(() => {
		if (!isStreaming) {
			samplesRef.current = [];
			return;
		}
		const now = Date.now();
		const prev = samplesRef.current;
		const last = prev[prev.length - 1];
		if (last && now - last.t < 250) return;
		samplesRef.current = trimRateSamples([...prev, { t: now, out: streamEst }], now);
	}, [isStreaming, streamEst]);

	const rate = isStreaming ? streamRate(samplesRef.current) : 0;

	if (!isStreaming && !timing) return null;
	const working = isStreaming || timingRunning;
	const label = working ? t("working") : t("done");
	const seconds = timing ? Math.max(0, Math.floor(((timing.finishedAt ?? clockNow) - timing.startedAt) / 1000)) : 0;
	const duration =
		seconds < 3600
			? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
			: `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
	const queueTotal = (state?.queue?.steering?.length ?? 0) + (state?.queue?.followUp?.length ?? 0);

	return (
		<span
			className={`bar-item status-item bar-item-working${working ? " working" : ""}`}
			title={`${label}${timing ? ` · ${duration}` : ""}`}
			data-tip={`${label}${timing ? ` · ${duration}` : ""}`}
			onContextMenu={onContextMenu}
			data-bar-item={id}
		>
			{working && <span className="working-spin" />}
			<span className="bar-item-text">
				{named(label)}
				{queueTotal > 0 && ` ⏳ ${queueTotal}`}
			</span>
			{timing && <span className="bar-item-duration">{duration}</span>}
			{working && rate > 0 && (
				<span className="status-rate bar-item-rate" title={t("rateTip")}>
					{`${Math.round(rate)}${t("tps")}`}
				</span>
			)}
		</span>
	);
}

export function BarDelegateItem({
	id,
	chat,
	named,
	onContextMenu,
}: {
	id: string;
	chat: ChatState;
	named: (fallback: string) => string;
	onContextMenu: (e: ReactMouseEvent) => void;
}) {
	const t = useT();
	const state = chat.state;
	if (!state?.delegateMode) return null;
	return (
		<span
			className="bar-item status-item delegate-badge bar-item-delegate"
			title={state.delegateConvId ? t("delegateModeOpenTip") : t("delegateModeBadgeTip")}
			data-tip={state.delegateConvId ? t("delegateModeOpenTip") : t("delegateModeBadgeTip")}
			onContextMenu={onContextMenu}
			data-bar-item={id}
		>
			<span className="bar-item-icon">🔎</span>
			<span className="bar-item-text">{named(t("delegateModeBadge"))}</span>
			{state.delegateConvId ? (
				<button
					type="button"
					className="delegate-badge-open"
					title={t("delegateModeOpenTip")}
					onClick={() => appSend({ type: "switch_conversation", id: state.delegateConvId as string })}
				>
					↗
				</button>
			) : null}
		</span>
	);
}

export function BarHostMetricsItem({
	id,
	chat,
	withName,
	onContextMenu,
}: {
	id: string;
	chat: ChatState;
	withName: (v: string) => string;
	onContextMenu: (e: ReactMouseEvent) => void;
}) {
	const t = useT();
	const metrics = chat.hostMetrics;
	if (!metrics) return null;
	const cpu =
		metrics.cpuPercent === null || !Number.isFinite(metrics.cpuPercent) ? "—" : `${Math.round(metrics.cpuPercent)}%`;
	const memory = Number.isFinite(metrics.memoryPercent) ? `${Math.round(metrics.memoryPercent)}%` : "—";
	return (
		<span
			className="bar-item status-item status-host-metrics bar-item-host-metrics"
			title={`${t("hostResourcesTip")}\n${t("hostProcessor")}: ${cpu} · ${t("hostMemory")}: ${memory}`}
			data-tip={`${t("hostResourcesTip")}\n${t("hostProcessor")}: ${cpu} · ${t("hostMemory")}: ${memory}`}
			onContextMenu={onContextMenu}
			data-bar-item={id}
		>
			<FiCpu className="bar-item-icon" />
			<span className="bar-item-text">{withName(`${cpu} · ${memory}`)}</span>
		</span>
	);
}
