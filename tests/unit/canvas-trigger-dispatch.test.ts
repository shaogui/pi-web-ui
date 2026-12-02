import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rm } from "node:fs/promises";
import { makeTestTmpDir } from "../helpers/tmp.js";
import { CanvasOrchestrator } from "../../server/canvas/canvas-orchestrator.js";
import { handleCanvasTriggerMessage } from "../../server/canvas/canvas-trigger-dispatch.js";
import { CanvasTriggerRunner } from "../../server/canvas/canvas-triggers.js";
import { CanvasTriggerStore } from "../../server/canvas/canvas-trigger-store.js";
import { createDefaultCanvasGraph, saveCanvasGraph } from "../../server/canvas/canvas-store.js";
import type { ClientMessage, ServerMessage } from "../../server/protocol.js";

describe("Canvas trigger dispatch", () => {
	let dir: string;
	let store: CanvasTriggerStore;
	let runner: CanvasTriggerRunner;
	let orchestrator: CanvasOrchestrator;
	const sent: ServerMessage[] = [];
	const broadcasts: ServerMessage[] = [];

	beforeEach(async () => {
		dir = await makeTestTmpDir("canvas-trigger-dispatch");
		const graph = createDefaultCanvasGraph("g");
		graph.nodes = [
			{
				id: "transform",
				title: "Transform",
				role: "transform",
				x: 0,
				y: 0,
				engine: "pi",
				model: "",
				cwd: ".",
				useWorktree: false,
				status: "idle",
				config: { mode: "template", template: "{{input}}" },
			},
		];
		graph.edges = [];
		await saveCanvasGraph(dir, graph);
		orchestrator = new CanvasOrchestrator(dir, dir);
		store = new CanvasTriggerStore(dir);
		runner = new CanvasTriggerRunner(dir, orchestrator, store);
		sent.length = 0;
		broadcasts.length = 0;
	});

	afterEach(async () => {
		orchestrator.stopAll("g");
		await orchestrator.flushRuntimeWrites();
		await store.flush();
		await rm(dir, { recursive: true, force: true });
	});

	const dispatch = (msg: ClientMessage): boolean =>
		handleCanvasTriggerMessage(msg, (message) => sent.push(message), {
			store,
			runner,
			broadcast: (message) => broadcasts.push(message),
		});

	it("lists, saves, toggles and deletes with correlated replies and sanitized state", async () => {
		expect(dispatch({ type: "canvas_trigger_list", requestId: "list", graphId: "g" })).toBe(true);
		expect(sent.at(-1)).toEqual({ type: "canvas_trigger_result", requestId: "list", ok: true, triggers: [] });

		dispatch({
			type: "canvas_trigger_save",
			requestId: "save",
			trigger: {
				graphId: "g",
				name: "Hook",
				kind: "webhook",
				enabled: true,
				cwd: dir,
				checkEverySec: 60,
				minGapMs: 0,
				coalesce: "queue",
				hook: { method: "POST", maxBodyBytes: 65536 },
			},
		});
		await vi.waitFor(() =>
			expect(
				sent.filter((message) => message.type === "canvas_trigger_result" && message.requestId === "save"),
			).toHaveLength(1),
		);
		const saved = sent.find((message) => message.type === "canvas_trigger_result" && message.requestId === "save");
		expect(saved).toMatchObject({ type: "canvas_trigger_result", ok: true, trigger: { kind: "webhook" } });
		if (saved?.type !== "canvas_trigger_result") throw new Error("missing save reply");
		expect(saved.token).toBeTruthy();
		expect(JSON.stringify(broadcasts)).not.toContain(saved.token);
		expect(JSON.stringify(broadcasts)).not.toContain("tokenHash");

		const id = saved.trigger!.id;
		dispatch({ type: "canvas_trigger_toggle", requestId: "toggle", id, enabled: false });
		await vi.waitFor(() =>
			expect(
				sent.some(
					(message) => message.type === "canvas_trigger_result" && message.requestId === "toggle" && message.ok,
				),
			).toBe(true),
		);
		expect(store.get(id)?.enabled).toBe(false);
		dispatch({ type: "canvas_trigger_delete", requestId: "delete", id });
		await vi.waitFor(() =>
			expect(
				sent.some(
					(message) => message.type === "canvas_trigger_result" && message.requestId === "delete" && message.ok,
				),
			).toBe(true),
		);
		expect(store.get(id)).toBeUndefined();
	});

	it("returns a failed result instead of leaving a request pending", async () => {
		dispatch({ type: "canvas_trigger_toggle", requestId: "bad", id: "missing", enabled: true });
		await vi.waitFor(() =>
			expect(sent.at(-1)).toMatchObject({ type: "canvas_trigger_result", requestId: "bad", ok: false }),
		);
	});
});
