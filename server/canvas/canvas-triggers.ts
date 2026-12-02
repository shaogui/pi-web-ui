import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CanvasGraph, CanvasRunInput, CanvasTriggerSource } from "../protocol.js";
import type { CanvasOrchestrator } from "./canvas-orchestrator.js";
import { loadCanvasGraph } from "./canvas-store.js";
import { assertCanvasGraph, assertCanvasRunInput } from "./canvas-validation.js";
import type { CanvasTriggerStore } from "./canvas-trigger-store.js";

export interface CanvasTriggerRunResult {
	runId?: string;
	queued?: boolean;
	duplicate?: boolean;
	dropped?: boolean;
	error?: string;
}

interface PendingRun {
	source: CanvasTriggerSource;
	input: CanvasRunInput;
}

function loadTriggerGraph(dataDir: string, graphId: string): CanvasGraph {
	if (!existsSync(join(dataDir, "canvas", `${graphId}.json`))) throw new Error("Canvas graph not found");
	const graph = loadCanvasGraph(dataDir, graphId);
	assertCanvasGraph(graph);
	return graph;
}

export class CanvasTriggerRunner {
	private readonly jobs = new Map<string, Promise<void>>();
	private readonly queues = new Map<string, PendingRun[]>();

	constructor(
		readonly dataDir: string,
		private readonly orchestrator: CanvasOrchestrator,
		readonly store: CanvasTriggerStore,
	) {}

	async start(
		source: CanvasTriggerSource,
		input: CanvasRunInput,
		allowDisabled = false,
	): Promise<CanvasTriggerRunResult> {
		try {
			assertCanvasRunInput(input);
			if (!allowDisabled && !source.enabled) return { error: "Canvas trigger is disabled" };
			loadTriggerGraph(this.dataDir, source.graphId);
			const now = Date.now();
			if (source.minGapMs > 0 && source.runtime.lastFireAt && now - source.runtime.lastFireAt < source.minGapMs) {
				await this.store.noteSkipped(source.id);
				return { dropped: true };
			}
			if (input.dedupeKey) {
				const claim = await this.store.claim(source.id, input.dedupeKey, now);
				if (claim.duplicate) return { duplicate: true, ...(claim.runId ? { runId: claim.runId } : {}) };
			}
			const pending = { source, input };
			if (this.orchestrator.graphStatus(source.graphId) === "waiting_approval")
				return this.rejectClaim(source, input, "Canvas graph is waiting for approval");
			if (this.orchestrator.isGraphRunning(source.graphId) || this.jobs.has(source.graphId)) {
				const queue = this.queues.get(source.graphId) ?? [];
				if (source.coalesce === "drop") return this.rejectClaim(source, input);
				if (source.coalesce === "latest") {
					if (queue.length >= 32) {
						const dropped = queue.splice(0, queue.length - 31);
						await Promise.all(
							dropped.map(async (item) => {
								if (item.input.dedupeKey) await this.store.release(source.id, item.input.dedupeKey);
								await this.store.noteSkipped(source.id);
							}),
						);
					}
					queue.push(pending);
				} else {
					if (queue.length >= 32) return this.rejectClaim(source, input);
					queue.push(pending);
				}
				this.queues.set(source.graphId, queue);
				return { queued: true };
			}
			const result = this.launch(pending);
			if (result.error) return this.rejectClaim(source, input, result.error);
			if (result.runId && input.dedupeKey) await this.store.attachRun(source.id, input.dedupeKey, result.runId);
			return result;
		} catch (error) {
			return { error: error instanceof Error ? error.message : String(error) };
		}
	}

	async runNow(id: string): Promise<CanvasTriggerRunResult> {
		const source = this.store.get(id);
		if (!source) return { error: "Canvas trigger not found" };
		return this.start(
			source,
			{
				source: source.kind,
				triggerId: source.id,
				at: Date.now(),
				text: `Manual trigger test: ${source.name}`,
				eventId: `manual-${Date.now()}`,
				dedupeKey: `manual-${Date.now()}-${Math.random()}`,
			},
			true,
		);
	}

	private async rejectClaim(
		source: CanvasTriggerSource,
		input: CanvasRunInput,
		error?: string,
	): Promise<CanvasTriggerRunResult> {
		if (input.dedupeKey) await this.store.release(source.id, input.dedupeKey);
		if (!error) await this.store.noteSkipped(source.id);
		return error ? { error } : { dropped: true };
	}

	private launch(pending: PendingRun): CanvasTriggerRunResult {
		try {
			const graph = loadTriggerGraph(this.dataDir, pending.source.graphId);
			const startedAt = Date.now();
			const operation = this.orchestrator.runAll(graph, undefined, pending.source.cwd, undefined, pending.input);
			const runId = graph.run?.id;
			const job = (async () => {
				let error: string | undefined;
				try {
					await operation;
					const current = loadTriggerGraph(this.dataDir, pending.source.graphId);
					if (!runId || current.run?.id !== runId) error = "Canvas run was replaced before completion";
					else if (current.status !== "completed") error = current.run?.error || `Canvas run ${current.status}`;
				} catch (caught) {
					error = caught instanceof Error ? caught.message : String(caught);
				}
				await this.store
					.noteRun(pending.source.id, {
						at: Date.now(),
						ok: !error,
						...(runId ? { runId } : {}),
						durationMs: Date.now() - startedAt,
						...(error ? { error } : {}),
					})
					.catch(() => {});
			})();
			const tracked = job.finally(() => {
				if (this.jobs.get(pending.source.graphId) === tracked) this.jobs.delete(pending.source.graphId);
				const next = this.queues.get(pending.source.graphId)?.shift();
				if (next) this.launchQueued(next);
				else this.queues.delete(pending.source.graphId);
			});
			this.jobs.set(pending.source.graphId, tracked);
			return { runId };
		} catch (error) {
			return { error: error instanceof Error ? error.message : String(error) };
		}
	}

	private launchQueued(pending: PendingRun): void {
		const latest = this.store.get(pending.source.id);
		if (!latest?.enabled) {
			if (pending.input.dedupeKey) void this.store.release(pending.source.id, pending.input.dedupeKey).catch(() => {});
			void this.store.noteSkipped(pending.source.id).catch(() => {});
			const next = this.queues.get(pending.source.graphId)?.shift();
			if (next) this.launchQueued(next);
			else this.queues.delete(pending.source.graphId);
			return;
		}
		const result = this.launch({ source: latest, input: pending.input });
		if (result.error) {
			void this.store
				.noteRun(latest.id, { at: Date.now(), ok: false, durationMs: 0, error: result.error })
				.catch(() => {});
			const next = this.queues.get(pending.source.graphId)?.shift();
			if (next) this.launchQueued(next);
			else this.queues.delete(pending.source.graphId);
		}
	}
}
