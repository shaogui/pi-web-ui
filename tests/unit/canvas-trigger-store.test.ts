import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeTestTmpDir } from "../helpers/tmp.js";
import { createDefaultCanvasGraph, saveCanvasGraph } from "../../server/canvas/canvas-store.js";
import {
	CanvasTriggerStore,
	canvasTriggerTokenHash,
	dueCanvasTriggerSources,
} from "../../server/canvas/canvas-trigger-store.js";
import type { CanvasTriggerDraft } from "../../server/protocol.js";

describe("Canvas trigger store", () => {
	let dir: string;
	let store: CanvasTriggerStore;

	beforeEach(async () => {
		dir = await makeTestTmpDir("canvas-trigger-store");
		await saveCanvasGraph(dir, createDefaultCanvasGraph("g"));
		store = new CanvasTriggerStore(dir);
	});

	afterEach(async () => {
		await store.flush();
		await rm(dir, { recursive: true, force: true });
	});

	const draft = (overrides: Partial<CanvasTriggerDraft> = {}): CanvasTriggerDraft => ({
		graphId: "g",
		name: "Audio inbox",
		kind: "webhook",
		enabled: true,
		cwd: dir,
		checkEverySec: 60,
		minGapMs: 0,
		coalesce: "queue",
		hook: { method: "POST", maxBodyBytes: 65536 },
		...overrides,
	});

	it("persists sources, returns a token once, and never exposes its hash", async () => {
		const saved = await store.save(draft());
		expect(saved.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
		expect(saved.source.hook?.tokenHash).toBe(canvasTriggerTokenHash(saved.token!));
		const view = store.listViews("g")[0];
		expect(view.hook).toEqual({ method: "POST", maxBodyBytes: 65536, configured: true });
		expect(JSON.stringify(view)).not.toContain("tokenHash");
		expect(JSON.stringify(view)).not.toContain(saved.token);
		expect(view.runtime).not.toHaveProperty("seen");
		expect(view.runtime).not.toHaveProperty("baseline");

		const reopened = new CanvasTriggerStore(dir);
		expect(reopened.list()).toEqual([saved.source]);
		const updated = await reopened.save(draft({ id: saved.source.id, name: "Renamed" }));
		expect(updated.token).toBeUndefined();
		expect(updated.source.hook?.tokenHash).toBe(saved.source.hook?.tokenHash);
	});

	it("claims idempotency keys atomically and returns the attached run on replay", async () => {
		const { source } = await store.save(draft());
		expect(await store.claim(source.id, "event-1", 1000)).toEqual({ duplicate: false });
		await store.attachRun(source.id, "event-1", "run-1");
		expect(await store.claim(source.id, "event-1", 2000)).toEqual({ duplicate: true, runId: "run-1" });
		expect(store.get(source.id)?.runtime.skipped).toBe(1);
		await store.release(source.id, "event-1");
		expect(await store.claim(source.id, "event-1", 3000)).toEqual({ duplicate: false });
	});

	it("validates graph identity and the minimum check interval", async () => {
		await expect(store.save(draft({ graphId: "missing" }))).rejects.toThrow("Canvas graph not found");
		await expect(store.save(draft({ checkEverySec: 59 }))).rejects.toThrow("between 60 and 86400");
		await expect(store.save(draft({ kind: "watch" }))).rejects.toThrow("Invalid canvas watch source");
	});

	it("keeps a foreign document intact and refuses writes", async () => {
		const file = join(dir, "canvas", "triggers.json");
		const foreign = JSON.stringify({ version: 99, triggers: [] });
		await writeFile(file, foreign);
		const blocked = new CanvasTriggerStore(dir);
		expect(blocked.list()).toEqual([]);
		await expect(blocked.save(draft())).rejects.toThrow("拒绝写入");
		expect(await readFile(file, "utf8")).toBe(foreign);
	});

	it("disables a source after its bounded evaluation retries are exhausted", async () => {
		const { source } = await store.save(
			draft({
				kind: "watch",
				watch: { dir, pattern: "*.wav", recursive: false, stableMs: 0, contentHash: true },
				retry: { attempts: 1, backoffSec: [30] },
			}),
		);
		await store.noteCheck(source.id, { at: 1000, error: "disk offline" });
		expect(store.get(source.id)?.runtime.nextAttemptAt).toBe(31000);
		await store.noteCheck(source.id, { at: 32000, error: "disk offline" });
		expect(store.get(source.id)).toMatchObject({ enabled: false, runtime: { consecutiveFailures: 2 } });
		expect(store.get(source.id)?.runtime.lastError).toContain("retry limit");
	});

	it("disables sources whose graph was deleted and computes due sources", async () => {
		const { source } = await store.save(draft());
		expect(dueCanvasTriggerSources(store.list(), 59_999)).toEqual([]);
		expect(dueCanvasTriggerSources(store.list(), 60_000)).toHaveLength(1);
		await rm(join(dir, "canvas", "g.json"));
		expect(await store.disableMissingGraphs()).toBe(1);
		expect(store.get(source.id)).toMatchObject({ enabled: false, runtime: { lastError: "Canvas graph not found" } });
	});
});
