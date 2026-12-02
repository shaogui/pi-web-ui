/**
 * 底栏「费用」面板的曲线/汇总**纯逻辑单源**：没有 React、没有存储、没有 i18n。
 *
 * 数据形态：客户端在每个 `stats` 变化点采一条**累计值**样本（会话内的费用与 token 是累计口径，
 * 见 `server/universal/turn-cost.ts` 的成本口径与 `UiState.stats` 的语义）。曲线要「增量」时
 * 由这里按引擎做差分，不回头去猜服务端每一轮发生了什么。
 *
 * 为什么差分基线按**引擎**分：同一会话里切引擎（`switch_engine`）会换掉一套计数器，
 * 跨引擎做差分会把「新引擎从头计数」误读成负数。所以基线只跟同引擎的上一条样本比，
 * 计数器回退（压缩 / `/clear` / 换会话）时取 0 而不是负数。
 */

/** 一条采样：某一刻该会话在该引擎上的累计读数。 */
export interface UsageSample {
	/** 采样时刻（ms epoch）。 */
	t: number;
	engine: string;
	cost: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	/** 上下文占用量（水平值，不是累计量）。 */
	contextTokens: number;
}

export type UsageMetric = "cost" | "input" | "output" | "cacheRead" | "cacheWrite" | "contextTokens";

export const USAGE_METRICS: readonly UsageMetric[] = [
	"cost",
	"input",
	"output",
	"cacheRead",
	"cacheWrite",
	"contextTokens",
];

/** 累计型指标（可加、可做差分）；`contextTokens` 是水平值，不在此列。 */
export const USAGE_ADDITIVE_METRICS: readonly UsageMetric[] = ["cost", "input", "output", "cacheRead", "cacheWrite"];

export type UsageMode = "delta" | "total";

/** 每个会话保留的采样点数上限：超出丢最早的（曲线只关心最近的形状）。 */
export const USAGE_SAMPLE_LIMIT = 240;

/** `UiState.stats` 的窄面：只声明本模块真的读的字段。 */
export interface UsageStatsLike {
	cost?: number;
	tokens?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
	contextUsage?: { tokens?: number | null };
}

function num(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function usageSampleOf(engine: string, stats: UsageStatsLike, t: number): UsageSample {
	return {
		t,
		engine: engine || "pi",
		cost: num(stats.cost),
		input: num(stats.tokens?.input),
		output: num(stats.tokens?.output),
		cacheRead: num(stats.tokens?.cacheRead),
		cacheWrite: num(stats.tokens?.cacheWrite),
		contextTokens: num(stats.contextUsage?.tokens),
	};
}

/** 两条样本的读数是否完全一致（一致就不必再记一条）。 */
export function sameUsageSample(a: UsageSample, b: UsageSample): boolean {
	return (
		a.engine === b.engine &&
		a.cost === b.cost &&
		a.input === b.input &&
		a.output === b.output &&
		a.cacheRead === b.cacheRead &&
		a.cacheWrite === b.cacheWrite &&
		a.contextTokens === b.contextTokens
	);
}

/**
 * 追加一条样本：与上一条读数相同 → 原样返回同一个数组（引用不变，订阅者不必重渲染）。
 * 超过 `limit` 时丢最早的。
 */
export function appendUsageSample(
	list: readonly UsageSample[],
	sample: UsageSample,
	limit = USAGE_SAMPLE_LIMIT,
): UsageSample[] {
	const last = list[list.length - 1];
	if (last && sameUsageSample(last, sample)) return list as UsageSample[];
	const next = [...list, sample];
	return next.length > limit ? next.slice(next.length - limit) : next;
}

/** 只有上下文在动（流式期间）时，采样节流：太密或动得太小就先不记。 */
export const CONTEXT_ONLY_MIN_INTERVAL_MS = 2000;
export const CONTEXT_ONLY_MIN_TOKENS = 256;

/** 除上下文以外读数全一致（说明这一帧只是上下文在长）。 */
export function isContextOnlyChange(prev: UsageSample, next: UsageSample): boolean {
	return (
		prev.engine === next.engine &&
		prev.cost === next.cost &&
		prev.input === next.input &&
		prev.output === next.output &&
		prev.cacheRead === next.cacheRead &&
		prev.cacheWrite === next.cacheWrite &&
		prev.contextTokens !== next.contextTokens
	);
}

/** 上下文单独在长时要不要记一条：至少隔 2s、至少动 256 token。 */
export function shouldRecordContextOnly(prev: UsageSample, next: UsageSample): boolean {
	return (
		next.t - prev.t >= CONTEXT_ONLY_MIN_INTERVAL_MS &&
		Math.abs(next.contextTokens - prev.contextTokens) >= CONTEXT_ONLY_MIN_TOKENS
	);
}

export interface UsagePoint {
	t: number;
	engine: string;
	/** 该点各指标的读数（`delta` 模式是增量，`total` 模式是累计/水平值）。 */
	values: Record<UsageMetric, number>;
}

/**
 * 把累计样本换算成绘图点。
 *
 * - `total`：读数原样（费用/token 是会话累计，上下文是当时占用）；
 * - `delta`：与**同引擎**上一条样本差分，回退或首条按 0 计；上下文仍是水平值。
 */
export function usagePoints(list: readonly UsageSample[], mode: UsageMode): UsagePoint[] {
	const prevByEngine = new Map<string, UsageSample>();
	return list.map((sample) => {
		const prev = prevByEngine.get(sample.engine);
		prevByEngine.set(sample.engine, sample);
		const values = {} as Record<UsageMetric, number>;
		for (const metric of USAGE_METRICS) {
			if (metric === "contextTokens" || mode === "total") {
				values[metric] = sample[metric];
				continue;
			}
			values[metric] = prev ? Math.max(0, sample[metric] - prev[metric]) : 0;
		}
		return { t: sample.t, engine: sample.engine, values };
	});
}

export interface UsageChart {
	/** x 轴点数（= 选中的样本数）。 */
	count: number;
	times: number[];
	/** 与 x 对齐的真实值序列。 */
	series: Array<{ metric: UsageMetric; values: number[] }>;
}

/**
 * 画图用序列：可按引擎过滤，多引擎时把**可加指标**相加（累计值取各引擎最新值之和，
 * 增量只累加本点变化的那个引擎）；上下文是水平值，取本点样本自己的读数，不相加。
 */
export function usageChart(
	list: readonly UsageSample[],
	options: { mode: UsageMode; engines?: readonly string[]; metrics?: readonly UsageMetric[] },
): UsageChart {
	const wanted = options.engines && options.engines.length > 0 ? new Set(options.engines) : null;
	const filtered = wanted ? list.filter((sample) => wanted.has(sample.engine)) : [...list];
	const points = usagePoints(filtered, options.mode);
	const metrics = options.metrics && options.metrics.length > 0 ? options.metrics : USAGE_METRICS;
	const series = metrics.map((metric) => ({ metric, values: [] as number[] }));
	const latest = new Map<string, UsagePoint["values"]>();
	for (const point of points) {
		if (options.mode === "total") latest.set(point.engine, point.values);
		for (const line of series) {
			const { metric } = line;
			if (metric === "contextTokens" || options.mode === "delta") {
				line.values.push(point.values[metric]);
				continue;
			}
			let sum = 0;
			for (const values of latest.values()) sum += values[metric];
			line.values.push(sum);
		}
	}
	return { count: points.length, times: points.map((point) => point.t), series };
}

export interface UsageEngineSummary {
	engine: string;
	/** 该引擎的采样点数。 */
	samples: number;
	cost: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	contextTokens: number;
}

/**
 * 按引擎汇总：`total` 取该引擎最后一条读数（会话真实累计），`delta` 取各点增量之和
 * （首条没有基线，按 0 计，所以不会把「打开面板之前的历史」重复算一遍）。
 */
export function summarizeUsage(list: readonly UsageSample[], mode: UsageMode): UsageEngineSummary[] {
	const points = usagePoints(list, mode);
	const rows = new Map<string, UsageEngineSummary>();
	for (const point of points) {
		let row = rows.get(point.engine);
		if (!row) {
			row = {
				engine: point.engine,
				samples: 0,
				cost: 0,
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				contextTokens: 0,
			};
			rows.set(point.engine, row);
		}
		row.samples += 1;
		if (mode === "total") {
			row.cost = point.values.cost;
			row.input = point.values.input;
			row.output = point.values.output;
			row.cacheRead = point.values.cacheRead;
			row.cacheWrite = point.values.cacheWrite;
		} else {
			row.cost += point.values.cost;
			row.input += point.values.input;
			row.output += point.values.output;
			row.cacheRead += point.values.cacheRead;
			row.cacheWrite += point.values.cacheWrite;
		}
		row.contextTokens = point.values.contextTokens;
	}
	return [...rows.values()];
}

/** 曲线的峰值（缩放用）：空序列给 0。 */
export function maxOf(values: readonly number[]): number {
	let max = 0;
	for (const value of values) if (value > max) max = value;
	return max;
}
