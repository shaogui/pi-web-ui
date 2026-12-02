// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LanguageProvider } from "../../web/src/i18n";
import {
	blankTriggerDraft,
	canSaveTriggerDraft,
	TriggersPanel,
	triggerDraftFromView,
	triggerInputFromDraft,
} from "../../web/src/components/TriggersPanel";
import { canvasMediaDownloadPath, mergeCanvasTrigger } from "../../web/src/components/canvas/canvas-client";
import { CanvasNodeDrawer, type CanvasNodeDrawerProps } from "../../web/src/components/canvas/CanvasNodeDrawer";
import type { CanvasNode, CanvasTriggerView } from "../../web/src/types";

let root: Root | undefined;
afterEach(() => {
	act(() => root?.unmount());
	root = undefined;
	document.body.innerHTML = "";
	vi.restoreAllMocks();
});

function trigger(overrides: Partial<CanvasTriggerView> = {}): CanvasTriggerView {
	return {
		id: "trigger_1",
		graphId: "graph-1",
		name: "Deploy hook",
		kind: "webhook",
		enabled: true,
		cwd: "/project",
		hook: { method: "POST", maxBodyBytes: 65536, configured: true },
		checkEverySec: 60,
		minGapMs: 0,
		coalesce: "queue",
		retry: { attempts: 2, backoffSec: [30, 120] },
		createdAt: 1,
		updatedAt: 1,
		runtime: {
			initialized: true,
			consecutiveFailures: 0,
			fired: 3,
			skipped: 1,
			history: [{ at: 2, ok: true, durationMs: 20, runId: "run-1" }],
		},
		...overrides,
	};
}

describe("canvas trigger drafts", () => {
	it("enforces server-side interval, path, webhook and poll constraints before saving", () => {
		const webhook = blankTriggerDraft("graph-1", "/project");
		webhook.name = "Hook";
		expect(canSaveTriggerDraft(webhook)).toBe(true);
		expect(canSaveTriggerDraft({ ...webhook, checkEverySec: "59" })).toBe(false);
		expect(canSaveTriggerDraft({ ...webhook, cwd: "." })).toBe(false);
		expect(canSaveTriggerDraft({ ...webhook, maxBodyBytes: "1023" })).toBe(false);

		const watch = { ...webhook, kind: "watch" as const, watchDir: "C:\\work", pattern: "*.json", stableMs: "0" };
		expect(canSaveTriggerDraft(watch)).toBe(true);
		expect(canSaveTriggerDraft({ ...watch, pattern: "nested/*.json" })).toBe(false);

		const poll = {
			...webhook,
			kind: "poll" as const,
			probe: "http-json" as const,
			url: "https://example.test",
			expect: "ready",
		};
		expect(canSaveTriggerDraft(poll)).toBe(true);
		expect(canSaveTriggerDraft({ ...poll, expect: "" })).toBe(false);
		expect(canSaveTriggerDraft({ ...poll, url: "file:///tmp/data" })).toBe(false);
	});

	it("round-trips views without inventing a webhook token", () => {
		const view = trigger();
		const input = triggerInputFromDraft("graph-1", triggerDraftFromView(view));
		expect(input).toMatchObject({
			id: "trigger_1",
			graphId: "graph-1",
			kind: "webhook",
			hook: { method: "POST", maxBodyBytes: 65536 },
		});
		expect(input.hook).not.toHaveProperty("token");
	});
});

describe("canvas trigger client helpers", () => {
	it("merges runtime updates by stable trigger identity", () => {
		const first = trigger();
		const updated = trigger({ name: "Renamed" });
		expect(mergeCanvasTrigger([first], updated)).toEqual([updated]);
		expect(mergeCanvasTrigger([first], trigger({ id: "trigger_2" }))).toHaveLength(2);
	});

	it("builds media URLs from the run artifact basename on Windows and POSIX", () => {
		expect(canvasMediaDownloadPath("graph-1", "run-1", "C:\\data\\node-1.wav")).toBe(
			"/api/canvas/media/graph-1/run-1/node-1.wav",
		);
		expect(canvasMediaDownloadPath("graph-1", "run-1", "/data/node-1.mp3")).toBe(
			"/api/canvas/media/graph-1/run-1/node-1.mp3",
		);
		expect(canvasMediaDownloadPath("graph-1", "run-1", "../secret?.wav")).toBe("");
	});
});

describe("TriggersPanel", () => {
	it("shows runtime history and reveals a regenerated token once", () => {
		const onRequest = vi.fn();
		const host = document.createElement("div");
		document.body.append(host);
		root = createRoot(host);
		const render = (
			result: Extract<import("../../web/src/types").ServerMessage, { type: "canvas_trigger_result" }> | null,
		) =>
			act(() =>
				root!.render(
					createElement(
						LanguageProvider,
						null,
						createElement(TriggersPanel, {
							graphId: "graph-1",
							cwd: "/project",
							nodes: [],
							triggers: [trigger()],
							pendingCount: 0,
							error: "",
							result,
							onRequest,
							onBind: vi.fn(),
							onClose: vi.fn(),
						}),
					),
				),
			);
		render(null);
		expect(document.body.textContent).toContain("Fired 3 times");
		expect(document.body.textContent).toContain("run-1");
		const button = [...document.body.querySelectorAll("button")].find((item) =>
			item.textContent?.includes("Regenerate token"),
		)!;
		act(() => button.click());
		const request = onRequest.mock.calls[0][0];
		expect(request).toMatchObject({ type: "canvas_trigger_regenerate_token", id: "trigger_1" });
		render({
			type: "canvas_trigger_result",
			requestId: request.requestId,
			ok: true,
			trigger: trigger(),
			token: "one-time-secret",
		});
		expect(document.body.textContent).toContain("one-time-secret");
		expect(document.body.textContent).toContain("Shown only once");
	});
});

function drawerNode(role: CanvasNode["role"], config: CanvasNode["config"] = {}): CanvasNode {
	return {
		id: "node-1",
		title: "Example node",
		role,
		x: 0,
		y: 0,
		engine: "pi",
		model: "",
		cwd: "/project",
		useWorktree: false,
		status: "idle",
		config,
	};
}

function mountDrawer(node: CanvasNode, overrides: Partial<CanvasNodeDrawerProps> = {}) {
	const host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	act(() =>
		root!.render(
			createElement(
				LanguageProvider,
				null,
				createElement(CanvasNodeDrawer, {
					graphId: "graph-1",
					node,
					edges: [],
					allNodes: [node],
					models: [],
					projects: [],
					onClose: vi.fn(),
					onUpdate: vi.fn(),
					onRun: vi.fn(),
					onStop: vi.fn(),
					onSteer: vi.fn(),
					...overrides,
				}),
			),
		),
	);
	return host;
}

describe("Canvas node drawer speech and trigger anchors", () => {
	it("plays artifact media through the graph/run download route", () => {
		const node = drawerNode("speech", { mode: "tts", provider: "builtin" });
		node.artifact = {
			runId: "run-1",
			attempt: 1,
			summary: "Audio ready",
			media: { kind: "audio", path: "C:\\data\\node-1.wav", mime: "audio/wav", bytes: 2048, sha256: "abc" },
			createdAt: 1,
		};
		const host = mountDrawer(node);
		const consoleButton = [...host.querySelectorAll("button")].find((button) =>
			button.textContent?.includes("Live Console"),
		)!;
		act(() => consoleButton.click());
		const audio = host.querySelector("audio")!;
		expect(audio.hasAttribute("controls")).toBe(true);
		expect(audio.getAttribute("src")).toContain("/api/canvas/media/graph-1/run-1/node-1.wav");
	});

	it("switches speech provider defaults with the selected mode", () => {
		const onUpdate = vi.fn();
		const host = mountDrawer(drawerNode("speech", { mode: "stt", provider: "voice-input-local" }), { onUpdate });
		const mode = [...host.querySelectorAll("label")]
			.find((label) => label.textContent?.startsWith("Mode"))!
			.querySelector("select")!;
		act(() => {
			mode.value = "tts";
			mode.dispatchEvent(new Event("change", { bubbles: true }));
		});
		expect(onUpdate).toHaveBeenCalledWith("node-1", { config: { mode: "tts", provider: "builtin" } });
	});

	it("opens reusable schedule and trigger managers from a cron anchor", () => {
		const onManageSchedule = vi.fn();
		const onManageTriggers = vi.fn();
		const node = drawerNode("cron", { cron: "0 9 * * *", triggerId: "trigger_1" });
		const host = mountDrawer(node, { onManageSchedule, onManageTriggers });
		const schedule = [...host.querySelectorAll("button")].find((button) =>
			button.textContent?.includes("Edit schedule"),
		)!;
		const triggers = [...host.querySelectorAll("button")].find((button) =>
			button.textContent?.includes("Manage triggers"),
		)!;
		act(() => schedule.click());
		act(() => triggers.click());
		expect(onManageSchedule).toHaveBeenCalledWith(node);
		expect(onManageTriggers).toHaveBeenCalledWith(node);
	});
});
