import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { PlanState, PlanStep } from "../../protocol.js";
import { PLAN_UPDATE_TOOL_NAME } from "../../tool-names.js";

/**
 * `plan_update` 的宿主面：只认「写进计划真源」这一个动作。
 *
 * 落盘（`plans.json`）、帧（`plan_updated`）与快照刷新都在 `domains/goals` 的 `updatePlan` handler 里
 * ——工具绝不自己写第二份，否则同一条计划会有两个写入点。
 */
export interface PlanUpdateHost {
	updatePlan(steps: PlanStep[], activeStepId?: string | null): PlanState | null;
	/** 人读摘要（格式单源在 domains 的 `formatPlanSummary`；adapters 不跨层 import）。 */
	describePlan?(plan: PlanState | null): string;
}

export function normalizeSolPlanToPlanSteps(steps: unknown[]): {
	steps: PlanStep[];
	activeStepId?: string | null;
} {
	if (!Array.isArray(steps)) return { steps: [] };
	let activeStepId: string | null = null;
	const normalizedSteps: PlanStep[] = steps.map((s, idx) => {
		const step = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
		const id = typeof step.id === "string" && step.id ? step.id : String(idx + 1);
		const rawTitle =
			typeof step.goal === "string" ? step.goal : typeof step.title === "string" ? step.title : `Step ${id}`;
		const rawStatus = typeof step.status === "string" ? step.status : "pending";
		let status: "pending" | "in_progress" | "done" | "failed" = "pending";
		if (rawStatus === "completed" || rawStatus === "done") {
			status = "done";
		} else if (rawStatus === "in_progress") {
			status = "in_progress";
			if (!activeStepId) activeStepId = id;
		} else if (rawStatus === "failed") {
			status = "failed";
		}
		const description = typeof step.description === "string" ? step.description : undefined;
		return { id, title: rawTitle, status, ...(description ? { description } : {}) };
	});
	return { steps: normalizedSteps, activeStepId };
}

export function makePlanUpdateTool(host: PlanUpdateHost): ToolDefinition {
	return {
		name: PLAN_UPDATE_TOOL_NAME,
		label: "plan_update",
		description:
			"Update the structured task plan / step state machine (Plan Mode) and track progress (pending -> in_progress -> done/failed).",
		promptSnippet: "track decision-ready steps, file touch list, and live status",
		promptGuidelines: [
			"Use plan_update early on non-trivial tasks to outline decision-ready steps before coding",
			"Per step: discovery conclusions, files to be touched (File Touch List), rollback strategy",
			"Update step status as work progresses for real-time visibility",
		],
		parameters: Type.Object({
			steps: Type.Array(
				Type.Object({
					id: Type.String(),
					title: Type.String(),
					status: Type.Optional(
						Type.Unsafe<"pending" | "in_progress" | "done" | "failed">({
							type: "string",
							enum: ["pending", "in_progress", "done", "failed"],
						}),
					),
					description: Type.Optional(Type.String()),
				}),
			),
			activeStepId: Type.Optional(Type.String()),
		}),
		execute: async (_toolCallId: string, params: unknown) => {
			const p = params as { steps: PlanStep[]; activeStepId?: string | null };
			const plan = host.updatePlan(p.steps, p.activeStepId);
			const summary = host.describePlan ? host.describePlan(plan) : "";
			return {
				content: [
					{ type: "text", text: summary ? `Plan updated successfully.\n\n${summary}` : "Plan updated successfully." },
				],
				details: { plan },
			};
		},
	};
}
