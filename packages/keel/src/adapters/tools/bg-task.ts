import { defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { bgJobRow } from "../../bg-job-row.js";
import type { BackgroundPort } from "../../contracts/background.js";
import { BG_TASK_TOOL_NAME } from "../../tool-names.js";

const parameters = Type.Object({
	action: Type.String(),
	jobId: Type.Optional(Type.String()),
	tailLines: Type.Optional(Type.Integer()),
	incremental: Type.Optional(Type.Boolean()),
	input: Type.Optional(Type.String()),
});

export function makeBgTaskTool(options: { background: () => BackgroundPort | undefined }): ToolDefinition {
	return defineTool<typeof parameters, Record<string, unknown>>({
		name: BG_TASK_TOOL_NAME,
		label: "Background Tasks",
		description: "Inspect, tail, send stdin to, or stop running background jobs started by bash.",
		promptSnippet: "list, tail, send input to, or stop background jobs",
		promptGuidelines: [
			"Prefer bg_task(action='status', incremental=true) when polling a running job to avoid re-reading old output",
			"Prefer bg_task(action='status'/'kill') over raw ps/kill commands when managing background jobs",
		],
		parameters,
		execute: async (_toolCallId, rawInput) => {
			const bg = options.background();
			if (!bg) throw new Error("Background task port is unavailable");
			const input = (rawInput ?? {}) as {
				action?: string;
				jobId?: string;
				tailLines?: number;
				incremental?: boolean;
				input?: string;
			};
			const action = String(input.action ?? "").trim();

			if (action === "list") {
				const jobs = bg.listJobs?.() ?? [];
				// details 用**规范 job 行**（`bgJobRow`）：前端只按这个形状认任务，不按工具名。
				const details = { action, jobs: jobs.map((j) => bgJobRow(j)) };
				const text = jobs.length
					? jobs
							.map(
								(j) =>
									`${j.id} (pid ${j.pid}) — ${j.command}\n  since: ${new Date(j.since).toISOString()}\n  log: ${j.logPath}`,
							)
							.join("\n")
					: "No running background jobs.";
				return { content: [{ type: "text", text }], details };
			}

			if (action === "status") {
				const jobId = String(input.jobId ?? "").trim();
				if (!jobId) throw new Error("action='status' requires jobId");
				const tailLines =
					typeof input.tailLines === "number" && Number.isFinite(input.tailLines)
						? Math.max(1, Math.min(200, Math.floor(input.tailLines)))
						: 40;
				const incremental = input.incremental === true;
				const res = bg.getJobStatus?.(jobId, tailLines, { incremental });
				if (!res || !res.ok || !res.job) {
					return {
						content: [{ type: "text", text: res?.error ?? `Job "${jobId}" not found` }],
						details: { action, jobId, found: false },
					};
				}
				const j = res.job;
				const outputLabel = incremental ? "New output" : "Tail";
				const emptyLabel = incremental ? "(no new output)" : "(no output yet)";
				const text = [
					`Job ${j.id} (pid ${j.pid}, state=${j.state})`,
					`Command: ${j.command}`,
					`Log: ${j.logPath}`,
					res.tail?.trim() ? `${outputLabel}:\n${res.tail.trim()}` : emptyLabel,
				].join("\n");
				return {
					content: [{ type: "text", text }],
					details: { action, jobId, found: true, incremental, job: bgJobRow(j), tail: res.tail ?? "" },
				};
			}

			if (action === "send_input") {
				const jobId = String(input.jobId ?? "").trim();
				if (!jobId) throw new Error("action='send_input' requires jobId");
				if (input.input === undefined) throw new Error("action='send_input' requires input");
				const res = bg.sendJobInput?.(jobId, String(input.input)) ?? {
					ok: false,
					error: "sendJobInput is unavailable",
				};
				if (!res.ok) {
					return {
						content: [{ type: "text", text: res.error ?? `Failed to send input to "${jobId}"` }],
						details: { action, jobId, ok: false },
					};
				}
				return {
					content: [{ type: "text", text: `Sent input to background job "${jobId}".` }],
					details: { action, jobId, ok: true },
				};
			}

			if (action === "kill") {
				const jobId = String(input.jobId ?? "").trim();
				if (!jobId) throw new Error("action='kill' requires jobId");
				const res = await bg.killJob?.(jobId);
				if (!res?.ok) {
					return {
						content: [{ type: "text", text: `Job "${jobId}" not found or already exited.` }],
						details: { action, jobId, ok: false },
					};
				}
				const text = res.timedOut
					? `Job "${jobId}" stop timed out; force-removed from list.`
					: `Stopped background job "${jobId}".`;
				// details 必须带**停完之后的 job 行**：面板从转录派生，只回 `ok:true` 会让它停在 running
				// （启动时那条 running 证据没人覆盖）。拿不到就以现状为准（不编一个终态）。
				const after = bg.getJobStatus?.(jobId, 1);
				const jobRow = after?.ok && after.job ? bgJobRow(after.job) : undefined;
				return {
					content: [{ type: "text", text }],
					details: {
						action,
						jobId,
						ok: true,
						timedOut: Boolean(res.timedOut),
						...(jobRow ? { job: jobRow } : {}),
					},
				};
			}

			throw new Error(`Unsupported bg_task action "${action}"; expected "list", "status", "send_input", or "kill"`);
		},
	});
}
