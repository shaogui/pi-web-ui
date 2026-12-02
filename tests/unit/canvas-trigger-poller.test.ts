import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeTestTmpDir } from "../helpers/tmp.js";
import { CanvasOrchestrator } from "../../server/canvas/canvas-orchestrator.js";
import { createDefaultCanvasGraph, saveCanvasGraph } from "../../server/canvas/canvas-store.js";
import { CanvasTriggerPoller } from "../../server/canvas/canvas-trigger-poller.js";
import { CanvasTriggerRunner } from "../../server/canvas/canvas-triggers.js";
import { CanvasTriggerStore } from "../../server/canvas/canvas-trigger-store.js";
import type { safeFetch } from "../../server/net-guard.js";

describe("Canvas trigger poller", () => {
	let dir: string;
	let watchDir: string;
	let now: number;
	let store: CanvasTriggerStore;
	let runner: CanvasTriggerRunner;
	let orchestrator: CanvasOrchestrator;

	beforeEach(async () => {
		dir = await makeTestTmpDir("canvas-trigger-poller");
		watchDir = join(dir, "inbox");
		await mkdir(watchDir);
		const graph = createDefaultCanvasGraph("g");
		graph.nodes = [
			{
				id: "format",
				title: "Format",
				role: "transform",
				x: 0,
				y: 0,
				engine: "pi",
				model: "",
				cwd: ".",
				useWorktree: false,
				status: "idle",
				config: { mode: "template", template: "Note: {{input}}" },
			},
		];
		graph.edges = [];
		await saveCanvasGraph(dir, graph);
		orchestrator = new CanvasOrchestrator(dir, dir);
		store = new CanvasTriggerStore(dir);
		runner = new CanvasTriggerRunner(dir, orchestrator, store);
		now = Date.now();
	});

	afterEach(async () => {
		orchestrator.stopAll("g");
		await orchestrator.flushRuntimeWrites();
		await store.flush();
		await rm(dir, { recursive: true, force: true });
	});

	const watchSource = async () =>
		(
			await store.save({
				graphId: "g",
				name: "Inbox",
				kind: "watch",
				enabled: true,
				cwd: dir,
				checkEverySec: 60,
				minGapMs: 0,
				coalesce: "queue",
				watch: { dir: watchDir, pattern: "*.wav", recursive: false, stableMs: 0, contentHash: true },
			})
		).source;

	it("baselines existing files, runs each new audio once, and dedupes renamed equal content", async () => {
		await writeFile(join(watchDir, "old.wav"), "old");
		const source = await watchSource();
		const poller = new CanvasTriggerPoller(store, runner, { now: () => now });
		await poller.evaluate();
		expect(store.get(source.id)?.runtime).toMatchObject({ initialized: true, fired: 0, skipped: 0 });

		await writeFile(join(watchDir, "a.wav"), "same-audio");
		now += 60_000;
		await poller.evaluate();
		await vi.waitFor(() => expect(store.get(source.id)?.runtime.history).toHaveLength(1));
		expect(store.get(source.id)?.runtime.fired).toBe(1);

		await rename(join(watchDir, "a.wav"), join(watchDir, "b.wav"));
		now += 60_000;
		await poller.evaluate();
		expect(store.get(source.id)?.runtime.history).toHaveLength(1);

		await writeFile(join(watchDir, "ignored.txt"), "not audio");
		await writeFile(join(watchDir, "c.wav"), "new-audio");
		now += 60_000;
		await poller.evaluate();
		await vi.waitFor(() => expect(store.get(source.id)?.runtime.history).toHaveLength(2));
		expect(store.get(source.id)?.runtime.fired).toBe(2);
	});

	it("triggers a poll only on a rising edge or a changed satisfied state", async () => {
		const source = (
			await store.save({
				graphId: "g",
				name: "Service",
				kind: "poll",
				enabled: true,
				cwd: dir,
				checkEverySec: 60,
				minGapMs: 0,
				coalesce: "queue",
				poll: { probe: "http-status", url: "https://example.test/health", expect: "200" },
			})
		).source;
		let status = 503;
		const fetch = vi.fn(async () => new Response("", { status })) as unknown as typeof safeFetch;
		const poller = new CanvasTriggerPoller(store, runner, { now: () => now, fetch });
		await poller.evaluate();
		expect(store.get(source.id)?.runtime.history).toHaveLength(0);

		status = 200;
		now += 60_000;
		await poller.evaluate();
		await vi.waitFor(() => expect(store.get(source.id)?.runtime.history).toHaveLength(1));
		now += 60_000;
		await poller.evaluate();
		expect(store.get(source.id)?.runtime.history).toHaveLength(1);

		status = 503;
		now += 60_000;
		await poller.evaluate();
		status = 200;
		now += 60_000;
		await poller.evaluate();
		await vi.waitFor(() => expect(store.get(source.id)?.runtime.history).toHaveLength(2));
		expect(store.get(source.id)?.runtime.fired).toBe(2);
	});

	it("reports failed sources in health", async () => {
		const source = await watchSource();
		await store.noteCheck(source.id, { at: now, error: "directory missing" });
		expect(new CanvasTriggerPoller(store, runner).health()).toMatchObject({
			ok: false,
			stats: { sources: 1, enabled: 1, failed: 1 },
		});
	});
});
