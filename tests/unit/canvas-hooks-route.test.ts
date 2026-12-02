import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { rm } from "node:fs/promises";
import { makeTestTmpDir } from "../helpers/tmp.js";
import { CanvasOrchestrator } from "../../server/canvas/canvas-orchestrator.js";
import { isCanvasHookRequest, registerCanvasHookRoutes } from "../../server/canvas/canvas-hooks.js";
import { createDefaultCanvasGraph, loadCanvasGraph, saveCanvasGraph } from "../../server/canvas/canvas-store.js";
import { CanvasTriggerRunner } from "../../server/canvas/canvas-triggers.js";
import { CanvasTriggerStore } from "../../server/canvas/canvas-trigger-store.js";

describe("Canvas webhook route", () => {
	let dir: string;
	let store: CanvasTriggerStore;
	let runner: CanvasTriggerRunner;
	let orchestrator: CanvasOrchestrator;
	let server: Server;
	let base: string;
	const token = "0123456789abcdef0123456789abcdef";

	beforeEach(async () => {
		dir = await makeTestTmpDir("canvas-hook-route");
		const graph = createDefaultCanvasGraph("g");
		graph.nodes = [
			{
				id: "trigger",
				title: "Trigger",
				role: "trigger",
				x: 0,
				y: 0,
				engine: "pi",
				model: "",
				cwd: ".",
				useWorktree: false,
				status: "idle",
			},
		];
		graph.edges = [];
		await saveCanvasGraph(dir, graph);
		orchestrator = new CanvasOrchestrator(dir, dir);
		store = new CanvasTriggerStore(dir);
		runner = new CanvasTriggerRunner(dir, orchestrator, store);
		const saved = await store.save({
			graphId: "g",
			name: "Hook",
			kind: "webhook",
			enabled: true,
			cwd: dir,
			checkEverySec: 60,
			minGapMs: 0,
			coalesce: "queue",
			hook: { method: "POST", maxBodyBytes: 65536, token },
		});
		const app = express();
		app.use(express.json({ limit: "64kb" }));
		registerCanvasHookRoutes(app, () => runner);
		server = await new Promise<Server>((resolve) => {
			const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
		});
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("missing test server address");
		base = `http://127.0.0.1:${address.port}/api/canvas/hooks/${saved.source.id}`;
	});

	afterEach(async () => {
		orchestrator.stopAll("g");
		await orchestrator.flushRuntimeWrites();
		await store.flush();
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await rm(dir, { recursive: true, force: true });
	});

	it("matches only the exact GET/POST hook path", () => {
		expect(isCanvasHookRequest({ method: "POST", path: "/api/canvas/hooks/abc" })).toBe(true);
		expect(isCanvasHookRequest({ method: "GET", path: "/api/canvas/hooks/abc" })).toBe(true);
		expect(isCanvasHookRequest({ method: "PUT", path: "/api/canvas/hooks/abc" })).toBe(false);
		expect(isCanvasHookRequest({ method: "POST", path: "/api/canvas/hooks/abc/extra" })).toBe(false);
		expect(isCanvasHookRequest({ method: "POST", path: "/api/canvas/graphs" })).toBe(false);
		expect(isCanvasHookRequest({ method: "GET", path: "/api/canvas/media/g/r/a.wav" })).toBe(false);
	});

	it("authenticates before running and strips the token from workflow input", async () => {
		expect((await fetch(base, { method: "POST", body: "{}" })).status).toBe(401);
		expect((await fetch(base.replace(/hooks\/[^/]+$/, "hooks/missing"), { method: "POST", body: "{}" })).status).toBe(
			401,
		);
		expect((await fetch(base, { method: "POST", headers: { Authorization: "Bearer wrong" }, body: "{}" })).status).toBe(
			401,
		);
		const response = await fetch(base, {
			method: "POST",
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": "event-1" },
			body: JSON.stringify({ text: "process this", token, count: 2, meta: { source: "mic" } }),
		});
		expect(response.status).toBe(202);
		const body = (await response.json()) as { runId: string };
		expect(body.runId).toBeTruthy();
		const graph = loadCanvasGraph(dir, "g");
		expect(graph.run?.input?.text).toBe("process this");
		expect(graph.run?.input?.data).toEqual({
			text: "process this",
			count: 2,
			payload: JSON.stringify({ text: "process this", count: 2, meta: { source: "mic" } }),
		});
		expect(JSON.stringify(graph.run?.input)).not.toContain(token);
		await vi.waitFor(() => expect(store.list()[0]?.runtime.history).toHaveLength(1));
	});

	it("returns the original run for an idempotent replay", async () => {
		const headers = {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
			"Idempotency-Key": "event-1",
		};
		const first = (await (
			await fetch(base, { method: "POST", headers, body: JSON.stringify({ text: "once" }) })
		).json()) as {
			runId: string;
		};
		await vi.waitFor(() => expect(store.list()[0]?.runtime.history).toHaveLength(1));
		const replay = await fetch(base, { method: "POST", headers, body: JSON.stringify({ text: "once" }) });
		expect(replay.status).toBe(200);
		expect(await replay.json()).toEqual({ duplicate: true, runId: first.runId });
	});

	it("enforces method and body limits", async () => {
		const wrongMethod = await fetch(base, { headers: { Authorization: `Bearer ${token}` } });
		expect(wrongMethod.status).toBe(405);
		const tooLarge = await fetch(base, {
			method: "POST",
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
			body: JSON.stringify({ text: "x".repeat(70 * 1024) }),
		});
		expect(tooLarge.status).toBe(413);
	});
});
