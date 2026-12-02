import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeTestTmpDir } from "../helpers/tmp.js";
import { CanvasOrchestrator } from "../../server/canvas/canvas-orchestrator.js";
import { makeCanvasTool } from "../../server/canvas/canvas-agent-tool.js";
import { createDefaultCanvasGraph, loadCanvasGraph, saveCanvasGraph } from "../../server/canvas/canvas-store.js";
import { assertCanvasGraph } from "../../server/canvas/canvas-validation.js";
import { resolveCanvasMediaFile } from "../../server/canvas/canvas-media.js";
import { sttService } from "../../server/stt-service.js";
import { ttsService } from "../../server/tts-service.js";
import type { CanvasGraph, CanvasNode } from "../../server/protocol.js";

function node(id: string, role: CanvasNode["role"], config: CanvasNode["config"] = {}): CanvasNode {
	return {
		id,
		title: id,
		role,
		x: 0,
		y: 0,
		engine: "pi",
		model: "",
		cwd: ".",
		useWorktree: false,
		status: "idle",
		config,
	};
}

describe("Canvas speech nodes", () => {
	let dir: string;
	let orchestrator: CanvasOrchestrator;

	beforeEach(async () => {
		dir = await makeTestTmpDir("canvas-speech");
		orchestrator = new CanvasOrchestrator(dir, dir);
	});

	afterEach(async () => {
		orchestrator.stopAll("g");
		vi.restoreAllMocks();
		await orchestrator.flushRuntimeWrites();
		await rm(dir, { recursive: true, force: true });
	});

	async function graph(nodes: CanvasNode[], edges: CanvasGraph["edges"] = []): Promise<CanvasGraph> {
		const value = createDefaultCanvasGraph("g");
		value.nodes = nodes;
		value.edges = edges;
		await saveCanvasGraph(dir, value);
		return value;
	}

	it("turns trigger text into downloadable audio and passes the media reference downstream", async () => {
		const audio = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);
		const synthesize = vi
			.spyOn(ttsService, "synthesize")
			.mockResolvedValue({ buffer: audio, format: "wav", durationMs: 1250 });
		const g = await graph(
			[
				node("tts", "speech", { mode: "tts", provider: "builtin", model: "system-default", voice: "v", rate: 1.1 }),
				node("end", "end"),
			],
			[{ id: "e", sourceNodeId: "tts", targetNodeId: "end", type: "handoff" }],
		);
		await orchestrator.runAll(g, undefined, dir, undefined, {
			source: "webhook",
			triggerId: "hook",
			at: Date.now(),
			text: "Speak this note",
		});
		expect(synthesize).toHaveBeenCalledWith(
			expect.objectContaining({
				text: "Speak this note",
				engine: "builtin",
				model: "system-default",
				voice: "v",
				rate: 1.1,
			}),
		);
		expect(g.status).toBe("completed");
		const media = g.nodes[0].artifact?.media;
		expect(media).toMatchObject({ kind: "audio", mime: "audio/wav", bytes: audio.byteLength, durationMs: 1250 });
		expect(media?.sha256).toMatch(/^[a-f0-9]{64}$/);
		expect(existsSync(media!.path)).toBe(true);
		expect(await readFile(media!.path)).toEqual(Buffer.from(audio));
		expect(resolveCanvasMediaFile(dir, "g", g.run!.id, media!.path.split(/[\\/]/).pop()!)).toBe(media!.path);
		expect(g.edges[0].lastHandoffSummary).toContain("[audio]");
		expect(g.edges[0].lastHandoffSummary).toContain(media!.path);
		expect(g.nodes[1].artifact?.text).toContain(media!.path);
	});

	it("passes TTS audio into an STT node and keeps the transcript as artifact text", async () => {
		const audio = new Uint8Array([82, 73, 70, 70, 9, 8, 7, 6]);
		vi.spyOn(ttsService, "synthesize").mockResolvedValue({ buffer: audio, format: "wav" });
		const transcribe = vi.spyOn(sttService, "transcribe").mockResolvedValue({
			text: "A clean transcript",
			engine: "voice-input-remote",
			model: "whisper-1",
		});
		const g = await graph(
			[
				node("tts", "speech", { mode: "tts", provider: "builtin" }),
				node("stt", "speech", { mode: "stt", provider: "voice-input-remote", model: "whisper-1", lang: "en" }),
				node("end", "end"),
			],
			[
				{ id: "e1", sourceNodeId: "tts", targetNodeId: "stt", type: "handoff" },
				{ id: "e2", sourceNodeId: "stt", targetNodeId: "end", type: "handoff" },
			],
		);
		await orchestrator.runAll(g, undefined, dir, undefined, {
			source: "manual",
			at: Date.now(),
			text: "original note",
		});
		expect(transcribe).toHaveBeenCalledWith(
			expect.objectContaining({
				engine: "voice-input-remote",
				model: "whisper-1",
				lang: "en",
				mime: "audio/wav",
				allowInstall: false,
			}),
		);
		expect(new Uint8Array(transcribe.mock.calls[0][0].audio)).toEqual(audio);
		expect(g.nodes[1].artifact?.text).toBe("A clean transcript");
		expect(g.nodes[1].artifact?.media?.text).toBe("A clean transcript");
		expect(g.edges[1].lastHandoffSummary).toContain("A clean transcript");
		expect(g.edges[1].lastHandoffSummary).toContain("[audio]");
	});

	it("reads an explicit workspace audio file for STT", async () => {
		await writeFile(join(dir, "note.wav"), new Uint8Array([1, 2, 3, 4]));
		vi.spyOn(sttService, "transcribe").mockResolvedValue({ text: "workspace audio", engine: "voice-input-local" });
		const g = await graph([
			node("stt", "speech", { mode: "stt", provider: "voice-input-local", inputPath: "note.wav" }),
		]);
		await orchestrator.runAll(g);
		expect(g.nodes[0].artifact).toMatchObject({
			text: "workspace audio",
			media: { bytes: 4, mime: "audio/wav" },
		});
		expect(g.nodes[0].artifact?.media?.path).toContain(join("canvas", "media", "g", g.run!.id));
	});

	it("fails explicitly when a speech engine is unavailable", async () => {
		const g = await graph([node("tts", "speech", { mode: "tts", provider: "missing-engine" })]);
		await orchestrator.runAll(g, undefined, dir, undefined, { source: "manual", at: Date.now(), text: "hello" });
		expect(g.status).toBe("error");
		expect(g.nodes[0].error).toContain("TTS engine unavailable");
		expect(g.nodes[0].artifact?.media).toBeUndefined();
	});

	it("does not publish media or continue downstream after cancellation", async () => {
		let finish!: (value: { text: string; engine: string }) => void;
		const pending = new Promise<{ text: string; engine: string }>((resolve) => {
			finish = resolve;
		});
		const transcribe = vi.spyOn(sttService, "transcribe").mockImplementation(() => pending);
		await writeFile(join(dir, "note.wav"), new Uint8Array([1, 2, 3, 4]));
		const g = await graph(
			[
				node("stt", "speech", { mode: "stt", provider: "voice-input-local", inputPath: "note.wav" }),
				node("end", "end"),
			],
			[{ id: "e", sourceNodeId: "stt", targetNodeId: "end", type: "handoff" }],
		);
		const running = orchestrator.runAll(g);
		await vi.waitFor(() => expect(transcribe).toHaveBeenCalled());
		orchestrator.stopAll(g.id);
		finish({ text: "late", engine: "voice-input-local" });
		await running;
		expect(g.nodes[0].artifact?.media).toBeUndefined();
		expect(g.nodes[1].status).not.toBe("done");
	});

	it("keeps the root instruction and appends trigger input as an independent block", async () => {
		const g = await graph([{ ...node("root", "coder"), instruction: "Keep this instruction" }]);
		const execute = vi.spyOn(orchestrator as any, "executeRealEngineNode").mockResolvedValue("done");
		await orchestrator.runAll(g, undefined, dir, undefined, {
			source: "watch",
			at: Date.now(),
			text: "event payload",
			data: { count: 2 },
		});
		const prompt = execute.mock.calls[0][3] as string;
		expect(prompt).toContain("Keep this instruction");
		expect(prompt).toContain("[Trigger input]");
		expect(prompt).toContain("event payload");
		expect(prompt).toContain('"count":2');
	});

	it("lets the Canvas agent create a configured speech node in one step", async () => {
		await graph([node("end", "end")]);
		const tool = makeCanvasTool({ dataDir: dir, lang: () => "zh" });
		const result = await tool.execute(
			"call-speech",
			{
				action: "add_node",
				graphId: "g",
				title: "Transcribe",
				role: "speech",
				config: { mode: "stt", provider: "voice-input-local", model: "base" },
			},
			undefined as any,
			undefined as any,
			{} as any,
		);
		expect(String((result as any)?.content?.[0]?.text)).toContain("已加节点");
		expect(loadCanvasGraph(dir, "g").nodes.find((item) => item.title === "Transcribe")?.config).toEqual({
			mode: "stt",
			provider: "voice-input-local",
			model: "base",
		});
	});

	it("validates speech configuration and preserves run media across stale topology saves", async () => {
		const invalid = createDefaultCanvasGraph("g");
		invalid.nodes = [node("speech", "speech", { mode: "other" })];
		expect(() => assertCanvasGraph(invalid)).toThrow("Speech nodes require mode");
		invalid.nodes[0].config = { mode: "tts", rate: 3 };
		expect(() => assertCanvasGraph(invalid)).toThrow("between 0.5 and 2");

		vi.spyOn(ttsService, "synthesize").mockResolvedValue({ buffer: new Uint8Array([1, 2]), format: "wav" });
		const g = await graph([node("tts", "speech", { mode: "tts", provider: "builtin" })]);
		await orchestrator.runAll(g, undefined, dir, undefined, { source: "manual", at: Date.now(), text: "hello" });
		const stale = structuredClone(g);
		stale.nodes[0].artifact = undefined;
		stale.run = undefined;
		await saveCanvasGraph(dir, stale, { expectedRev: g.rev });
		const persisted = loadCanvasGraph(dir, "g");
		expect(persisted.nodes[0].artifact?.media).toEqual(g.nodes[0].artifact?.media);
		expect(persisted.run?.input).toEqual(g.run?.input);
	});
});
