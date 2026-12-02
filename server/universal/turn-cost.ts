import type { AgentTurnUsage } from "./driver-base.js";

/** 引擎报的成本读数口径。 */
export type CostBasis = "per-turn" | "cumulative";

/** 一条成本读数（USD）。 */
export interface CostReading {
	usd?: number;
	basis?: CostBasis;
}

/**
 * 引擎自己的价格计算函数的入参。
 *
 * 所有引擎拿到的是同一份输入：本回合用量、本对话已累计成本、上一次的累计读数。
 * 只报 token 不报成本的引擎就用 `usage` 里的 token 数按自家价目表算。
 */
export interface TurnCostInput {
	usage?: AgentTurnUsage;
	/** 引擎报的原始成本读数（`usage.costUSD` + `usage.costBasis` 归一后的结果）。 */
	reading: CostReading;
	/** 本对话已累计的成本（USD）。 */
	spentUSD: number;
	/** 本对话上一次的累计读数；undefined = 还没见过。 */
	lastCumulativeUSD?: number;
}

/** 一次成本结算的结果。 */
export interface TurnCostResult {
	/** 本回合成本增量（USD，非负）。 */
	costUSD: number;
	/** 累计口径读数的最新值，留给下一回合做差分；非累计口径不返回。 */
	lastCumulativeUSD?: number;
}

/**
 * 把一条成本读数换算成「本回合增量」。
 *
 * - **本回合口径**（默认）：读数就是增量，直接采用。
 * - **累计口径**：读数减上次读数。读数没变 = 同一回合重复上报，增量 0（不能重复计）；
 *   读数比上次小 = 引擎的计数器被重置（`/clear`、压缩、换了新会话），这时读数本身就是增量。
 *   第一次见到时基线取「已累计成本」——进程重启后引擎的累计值接着旧转录往下走，
 *   拿它当基线才不会把整段历史重复计一遍。
 */
export function turnCostOf(input: TurnCostInput): TurnCostResult {
	const usd = input.reading.usd;
	if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) return { costUSD: 0 };
	if (input.reading.basis !== "cumulative") return { costUSD: usd };
	const baseline = input.lastCumulativeUSD ?? input.spentUSD;
	const delta = usd - baseline;
	return { costUSD: delta >= 0 ? delta : usd, lastCumulativeUSD: usd };
}
