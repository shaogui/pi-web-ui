import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { makeTestTmpDir } from "../helpers/tmp.js";
import { CanvasOrchestrator } from "../../server/canvas/canvas-orchestrator.js";
import { createDefaultCanvasGraph, loadCanvasGraph, saveCanvasGraph } from "../../server/canvas/canvas-store.js";
import { CanvasTriggerRunner } from "../../server/canvas/canvas-triggers.js";
import { CanvasTriggerStore } from "../../server/canvas/canvas-trigger-store.js";
import { ttsService } from "../../server/tts-service.js";
import type { CanvasRunInput } from "../../server/protocol.js";

describe("Canvas trigger run entry", () => {
	let dir: string;
	let orchestrator: CanvasOrchestrator;
	let store: CanvasTriggerStore;
	let runner: CanvasTriggerRunner;

	beforeEach(async () => {
		dir = await makeTestTmpDir("canvas-trigger-run");
		const graph = createDefaultCanvasGraph("g");
		graph.executionMode = "simulate";
		graph.nodes = [
			{
				id: "speech",
				title: "Speak",
				role: "speech",
				x: 0,
				y: 0,
				engine: "pi",
				model: "",
				cwd: ".",
				useWorktree: false,
				status: "idle",
				config: { mode: "tts", provider: "test-canvas-queue" },
			},
			{ ...graph.nodes[3], id: "end", role: "end", status: "idle" },
		];
		graph.edges = [{ id: "e", sourceNodeId: "speech", targetNodeId: "end", type: "handoff" }];
		await saveCanvasGraph(dir, graph);
		orchestrator = new CanvasOrchestrator(dir, dir);
		store = new CanvasTriggerStore(dir);
		runner = new CanvasTriggerRunner(dir, orchestrator, store);
	});

	afterEach(async () => {
		orchestrator.stopAll("g");
		vi.restoreAllMocks();
		await orchestrator.flushRuntimeWrites();
		await store.flush();
		await rm(dir, { recursive: true, force: true });
	});

	async function source() {
		return (
			await store.save({
				graphId: "g",
				name: "Hook",
				kind: "webhook",
				enabled: true,
				cwd: dir,
				checkEverySec: 60,
				minGapMs: 0,
				coalesce: "queue",
				hook: { method: "POST", maxBodyBytes: 65536 },
			})
		).source;
	}

	const input = (text: string, key: string): CanvasRunInput => ({
		source: "webhook",
		triggerId: "pending",
		dedupeKey: key,
		at: Date.now(),
		text,
	});

	it("runs the latest graph with structured input and replays idempotency keys", async () => {
		vi.spyOn(ttsService, "synthesize").mockResolvedValue({ buffer: new Uint8Array([1, 2, 3, 4]), format: "wav" });
		const trigger = await source();
		const event = { ...input("read this note", "event-1"), triggerId: trigger.id };
		const first = await runner.start(trigger, event);
		expect(first.runId).toBeTruthy();
		await vi.waitFor(() => expect(store.get(trigger.id)?.runtime.history).toHaveLength(1));
		const graph = loadCanvasGraph(dir, "g");
		expect(graph.status).toBe("completed");
		expect(graph.run?.input).toEqual(event);
		expect(graph.nodes[0].artifact?.text).toContain("read this note");
		expect(graph.nodes[0].artifact?.media?.sha256).toMatch(/^[a-f0-9]{64}$/);

		const replay = await runner.start(trigger, event);
		expect(replay).toEqual({ duplicate: true, runId: first.runId });
		expect(store.get(trigger.id)?.runtime.skipped).toBe(1);
	});

	it("queues a second event while the graph is running and drains it automatically", async () => {
		let release!: (audio: { buffer: Uint8Array; format: "wav" }) => void;
		const pending = new Promise<{ buffer: Uint8Array; format: "wav" }>((resolve) => {
			release = resolve;
		});
		const synthesize = vi
			.fn()
			.mockImplementationOnce(() => pending)
			.mockResolvedValue({ buffer: new Uint8Array([1, 2, 3, 4]), format: "wav" });
		const unregister = ttsService.registerEngine("test-canvas-queue", {
			id: "test-canvas-queue",
			label: "Test",
			getVoices: () => [],
			synthesize,
		});
		try {
			const trigger = await source();
			const first = await runner.start(trigger, { ...input("first", "event-1"), triggerId: trigger.id });
			expect(first.runId).toBeTruthy();
			await vi.waitFor(() => expect(synthesize).toHaveBeenCalledTimes(1));
			const second = await runner.start(trigger, { ...input("second", "event-2"), triggerId: trigger.id });
			expect(second).toEqual({ queued: true });
			release({ buffer: new Uint8Array([5, 6, 7, 8]), format: "wav" });
			await vi.waitFor(() => expect(synthesize).toHaveBeenCalledTimes(2));
			await vi.waitFor(() => expect(store.get(trigger.id)?.runtime.history).toHaveLength(2));
			expect(synthesize).toHaveBeenCalledTimes(2);
			expect(store.get(trigger.id)?.runtime.history.every((item) => item.ok)).toBe(true);
		} finally {
			unregister();
		}
	});

	it("releases a claimed key when a running graph drops the event", async () => {
		let release!: (audio: { buffer: Uint8Array; format: "wav" }) => void;
		const pending = new Promise<{ buffer: Uint8Array; format: "wav" }>((resolve) => {
			release = resolve;
		});
		const unregister = ttsService.registerEngine("test-canvas-queue", {
			id: "test-canvas-queue",
			label: "Test",
			getVoices: () => [],
			synthesize: () => pending,
		});
		try {
			const saved = await store.save({
				graphId: "g",
				name: "Drop",
				kind: "webhook",
				enabled: true,
				cwd: dir,
				checkEverySec: 60,
				minGapMs: 0,
				coalesce: "drop",
				hook: { method: "POST", maxBodyBytes: 65536 },
			});
			const trigger = saved.source;
			await runner.start(trigger, { ...input("first", "event-1"), triggerId: trigger.id });
			await vi.waitFor(() => expect(orchestrator.isGraphRunning("g")).toBe(true));
			expect(await runner.start(trigger, { ...input("dropped", "event-2"), triggerId: trigger.id })).toEqual({
				dropped: true,
			});
			expect(store.get(trigger.id)?.runtime.seen.some((item) => item.key === "event-2")).toBe(false);
			expect(store.get(trigger.id)?.runtime.skipped).toBe(1);
			release({ buffer: new Uint8Array([1]), format: "wav" });
			await vi.waitFor(() => expect(orchestrator.isGraphRunning("g")).toBe(false));
		} finally {
			unregister();
		}
	});

	it("fails explicitly instead of recreating a deleted default graph", async () => {
		const trigger = await source();
		trigger.graphId = "default";
		expect(await runner.start(trigger, { ...input("x", "x"), triggerId: trigger.id })).toEqual({
			error: "Canvas graph not found",
		});
	});
});
