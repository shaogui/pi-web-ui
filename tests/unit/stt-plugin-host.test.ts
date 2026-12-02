import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PluginManager } from "../../server/plugins.js";
import { sttService } from "../../server/stt-service.js";

const engineId = "host-stt-test";
let dir: string;
let manager: PluginManager;
const cleanups: Array<() => void> = [];

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "stt-plugin-host-"));
	const pluginDir = join(dir, "plugins", "stt-fixture");
	mkdirSync(pluginDir, { recursive: true });
	writeFileSync(
		join(pluginDir, "manifest.json"),
		JSON.stringify({
			id: "stt-fixture",
			name: "STT fixture",
			version: "1.0.0",
			apiVersion: 2,
			permissions: [],
			alwaysOn: true,
		}),
	);
	writeFileSync(
		join(pluginDir, "index.mjs"),
		`export default {
	activate(host) {
		const off = host.stt.registerEngine({
			id: ${JSON.stringify(engineId)},
			label: "Host STT test",
			transcribe: ({ audio, signal }) => new Promise((resolve, reject) => {
				globalThis.__sttHostSignal = signal;
				if (Buffer.from(audio).toString() === "pending") {
					signal.addEventListener("abort", () => reject(signal.reason), { once: true });
					return;
				}
				resolve({ text: Buffer.from(audio).toString(), engine: ${JSON.stringify(engineId)} });
			}),
		});
		return () => off();
	},
};
`,
	);
	manager = new PluginManager(dir, dir);
});

afterEach(async () => {
	await manager.dispose();
	while (cleanups.length) cleanups.pop()?.();
	delete (globalThis as Record<string, unknown>).__sttHostSignal;
	rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
	vi.restoreAllMocks();
});

describe("plugin host STT lifecycle", () => {
	it("injects the shared STT client and cleans registrations on dispose", async () => {
		const loaded = await manager.ensureAlwaysOnLoaded();
		expect(loaded.find((plugin) => plugin.id === "stt-fixture")?.active).toBe(true);
		expect(sttService.listEngines()).toContainEqual({ id: engineId, label: "Host STT test" });
		await expect(
			sttService.transcribe({ engine: engineId, audio: Buffer.from("shared"), mime: "audio/wav" }),
		).resolves.toEqual({ text: "shared", engine: engineId });
		await manager.dispose();
		expect(sttService.listEngines().some((engine) => engine.id === engineId)).toBe(false);
		await expect(
			sttService.transcribe({ engine: engineId, audio: Buffer.from("shared"), mime: "audio/wav" }),
		).rejects.toThrow("STT engine unavailable");
	});

	it("reload replaces the registration without duplicate-engine failures", async () => {
		await manager.ensureAlwaysOnLoaded();
		expect(sttService.listEngines().filter((engine) => engine.id === engineId)).toHaveLength(1);
		const reloaded = await manager.reload();
		expect(reloaded.find((plugin) => plugin.id === "stt-fixture")?.error).toBeUndefined();
		expect(sttService.listEngines().filter((engine) => engine.id === engineId)).toHaveLength(1);
	});

	it("unload aborts an in-flight plugin transcription", async () => {
		await manager.ensureAlwaysOnLoaded();
		const pending = sttService.transcribe({ engine: engineId, audio: Buffer.from("pending"), mime: "audio/wav" });
		const outcome = pending.then(
			() => null,
			(error: unknown) => error,
		);
		await vi.waitFor(() => expect((globalThis as Record<string, unknown>).__sttHostSignal).toBeInstanceOf(AbortSignal));
		await manager.dispose();
		const error = await outcome;
		expect(error instanceof Error ? error.message : String(error)).toMatch(/unregistered/);
	});

	it("refuses a plugin engine that would replace an existing registration", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		const off = sttService.registerEngine("outside", {
			id: engineId,
			label: "Existing",
			transcribe: async () => ({ text: "existing", engine: engineId }),
		});
		cleanups.push(off);
		const loaded = await manager.ensureAlwaysOnLoaded();
		expect(loaded.find((plugin) => plugin.id === "stt-fixture")?.error).toContain("STT engine already registered");
		expect(sttService.listEngines().filter((engine) => engine.id === engineId)).toEqual([
			{ id: engineId, label: "Existing" },
		]);
	});
});
