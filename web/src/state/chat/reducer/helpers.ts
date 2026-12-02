import type { GoalStatus, ToolStatus, UiState } from "../../../types";

export const MAX_LIVE_OUTPUT = 200_000;
export const LIVE_OMIT_MARK = "LIVE_OMIT";

export const DEFAULT_GOAL: GoalStatus = {
	conversationId: null,
	goal: null,
	reviewModel: null,
	maxRounds: 3,
	locked: true,
	reviewing: false,
	round: 0,
	status: "",
	verdict: "pending",
	wizard: {
		active: false,
		draft: "",
		model: null,
		step: 0,
		maxSteps: 6,
		status: "",
	},
};

export function pruneLiveOutputs(
	live: Map<string, { toolName: string; text: string }>,
	state: UiState,
): Map<string, { toolName: string; text: string }> {
	const completed = new Set<string>();
	for (const m of state.messages) {
		if (m.role === "toolResult" && m.toolCallId) completed.add(m.toolCallId);
		if (m.role === "bashExecution") completed.add(`bash-${m.id}`);
	}
	let next: Map<string, { toolName: string; text: string }> | null = null;
	for (const id of live.keys()) {
		if (completed.has(id)) {
			if (!next) next = new Map(live);
			next.delete(id);
		}
	}
	return next ?? live;
}

export function pruneToolStatuses(statuses: Map<string, ToolStatus>, state: UiState): Map<string, ToolStatus> {
	if (statuses.size === 0) return statuses;
	const landed = new Set<string>();
	for (const m of state.messages) {
		if (m.role === "toolResult" && m.toolCallId) landed.add(m.toolCallId);
	}
	let next: Map<string, ToolStatus> | null = null;
	for (const id of statuses.keys()) {
		if (landed.has(id)) {
			if (!next) next = new Map(statuses);
			next.delete(id);
		}
	}
	return next ?? statuses;
}

export function updateGlobalPending<T extends { id: string; owner?: string }>(
	items: T[],
	id: string,
	owner: string | undefined,
	item?: T,
): T[] {
	const next = items.filter((entry) => entry.id !== id || entry.owner !== owner);
	if (item) next.push(item);
	return next;
}
