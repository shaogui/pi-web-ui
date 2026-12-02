import { createHash } from "node:crypto";
import { open, readdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { safeFetch } from "../net-guard.js";
import type { CanvasRunInput, CanvasTriggerSource } from "../protocol.js";
import type { CanvasTriggerRunner } from "./canvas-triggers.js";
import { dueCanvasTriggerSources, type CanvasTriggerStore } from "./canvas-trigger-store.js";

const MAX_WATCH_ENTRIES = 5000;
const HASH_BYTES = 1024 * 1024;
const MAX_POLL_BYTES = 64 * 1024;

interface WatchFile {
	path: string;
	bytes: number;
	mtimeMs: number;
	key: string;
}

export interface CanvasTriggerPollerOptions {
	intervalMs?: number;
	now?: () => number;
	fetch?: typeof safeFetch;
	log?: (level: "warning" | "error", message: string) => void;
}

export class CanvasTriggerPoller {
	private timer: ReturnType<typeof setInterval> | null = null;
	private evaluating = false;
	private readonly now: () => number;
	private readonly fetch: typeof safeFetch;
	private readonly log: NonNullable<CanvasTriggerPollerOptions["log"]>;

	constructor(
		private readonly store: CanvasTriggerStore,
		private readonly runner: CanvasTriggerRunner,
		private readonly options: CanvasTriggerPollerOptions = {},
	) {
		this.now = options.now ?? Date.now;
		this.fetch = options.fetch ?? safeFetch;
		this.log = options.log ?? ((level, message) => console.error(`[canvas-triggers:${level}] ${message}`));
	}

	start(): void {
		if (this.timer) return;
		void this.evaluate().catch((error) => this.log("error", String(error)));
		this.timer = setInterval(
			() => void this.evaluate().catch((error) => this.log("error", String(error))),
			this.options.intervalMs ?? 30000,
		);
		this.timer.unref?.();
	}

	stop(): void {
		if (!this.timer) return;
		clearInterval(this.timer);
		this.timer = null;
	}

	health(): { ok: boolean; detail: string; stats: Record<string, unknown> } {
		const sources = this.store.list();
		const enabled = sources.filter((source) => source.enabled);
		const failed = sources.filter((source) => source.runtime.lastError);
		return {
			ok: failed.length === 0,
			detail: `${sources.length} source(s), ${enabled.length} enabled, ${failed.length} failed`,
			stats: {
				sources: sources.length,
				enabled: enabled.length,
				failed: failed.length,
				fired: sources.reduce((sum, source) => sum + source.runtime.fired, 0),
				skipped: sources.reduce((sum, source) => sum + source.runtime.skipped, 0),
			},
		};
	}

	async evaluate(): Promise<void> {
		if (this.evaluating) return;
		this.evaluating = true;
		try {
			await this.store.disableMissingGraphs();
			for (const source of dueCanvasTriggerSources(this.store.list(), this.now())) {
				try {
					await this.evaluateSource(source);
				} catch (error) {
					await this.store.noteCheck(source.id, {
						at: this.now(),
						error: error instanceof Error ? error.message : String(error),
					});
				}
			}
		} finally {
			this.evaluating = false;
		}
	}

	private async evaluateSource(source: CanvasTriggerSource): Promise<void> {
		if (source.kind === "watch") await this.evaluateWatch(source);
		else await this.evaluatePoll(source);
		await this.store.noteCheck(source.id, { at: this.now() });
	}

	private async evaluateWatch(source: CanvasTriggerSource): Promise<void> {
		const config = source.watch!;
		const files = await scanWatchDirectory(config.dir, config.recursive);
		const now = this.now();
		const matches = files.filter((file) => matchPattern(file.path.split(/[\\/]/).pop() || "", config.pattern));
		const fingerprintFiles = config.contentHash
			? await Promise.all(matches.map((file) => withContentHash(file)))
			: matches.map((file) => ({
					...file,
					key: `file:${createHash("sha256")
						.update(`${relative(config.dir, file.path)}:${file.bytes}:${file.mtimeMs}`)
						.digest("hex")}`,
				}));
		if (!source.runtime.initialized) {
			await this.store.baselineWatch(
				source.id,
				fingerprintFiles.map((file) => file.key),
				now,
			);
			return;
		}
		const known = new Set([...source.runtime.baseline, ...source.runtime.seen.map((item) => item.key)]);
		for (const file of fingerprintFiles) {
			if (now - file.mtimeMs < config.stableMs || known.has(file.key)) continue;
			const input: CanvasRunInput = {
				source: "watch",
				triggerId: source.id,
				dedupeKey: file.key,
				at: now,
				eventId: relative(config.dir, file.path).slice(0, 300),
				text: `Watched file created: ${file.path}`,
				files: [{ path: file.path, bytes: file.bytes, mime: mimeFromPath(file.path) }],
			};
			const result = await this.runner.start(source, input);
			if (result.error) throw new Error(result.error);
		}
	}

	private async evaluatePoll(source: CanvasTriggerSource): Promise<void> {
		const config = source.poll!;
		const state = await evaluateProbe(config, this.fetch);
		const previous = source.runtime.lastFingerprint;
		const rising = state.hit && (!source.runtime.initialized || previous !== state.hash);
		await this.store.noteFingerprint(source.id, state.hash);
		if (!rising) return;
		const input: CanvasRunInput = {
			source: "poll",
			triggerId: source.id,
			dedupeKey: `poll:${previous ?? "initial"}:${state.hash}:${this.now()}`,
			at: this.now(),
			eventId: state.hash,
			text: state.text.slice(0, 8000),
			data: state.data,
		};
		const result = await this.runner.start(source, input);
		if (result.error) throw new Error(result.error);
	}
}

async function scanWatchDirectory(dir: string, recursive: boolean): Promise<WatchFile[]> {
	const output: WatchFile[] = [];
	const walk = async (current: string): Promise<void> => {
		const entries = await readdir(current, { withFileTypes: true });
		for (const entry of entries) {
			if (output.length >= MAX_WATCH_ENTRIES) throw new Error("Canvas watch directory exceeds 5000 entries");
			const path = join(current, entry.name);
			if (entry.isDirectory()) {
				if (recursive) await walk(path);
				continue;
			}
			if (!entry.isFile()) continue;
			const info = await stat(path);
			output.push({ path, bytes: info.size, mtimeMs: info.mtimeMs, key: "" });
		}
	};
	await walk(dir);
	return output;
}

async function withContentHash(file: WatchFile): Promise<WatchFile> {
	const handle = await open(file.path, "r");
	try {
		const buffer = Buffer.alloc(Math.min(file.bytes, HASH_BYTES));
		const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
		return { ...file, key: `content:${createHash("sha256").update(buffer.subarray(0, bytesRead)).digest("hex")}` };
	} finally {
		await handle.close();
	}
}

function matchPattern(name: string, pattern: string): boolean {
	const escaped = pattern
		.replace(/[.+^${}()|[\]\\]/g, "\\$&")
		.replaceAll("*", ".*")
		.replaceAll("?", ".");
	return new RegExp(`^${escaped}$`, "i").test(name);
}

function mimeFromPath(path: string): string | undefined {
	const ext = path.toLowerCase().split(".").pop();
	const types: Record<string, string> = {
		wav: "audio/wav",
		mp3: "audio/mpeg",
		m4a: "audio/mp4",
		aac: "audio/aac",
		ogg: "audio/ogg",
		opus: "audio/ogg",
		flac: "audio/flac",
		webm: "audio/webm",
		mp4: "video/mp4",
	};
	return ext ? types[ext] : undefined;
}

async function evaluateProbe(
	config: NonNullable<CanvasTriggerSource["poll"]>,
	fetch: typeof safeFetch,
): Promise<{ hit: boolean; hash: string; text: string; data: Record<string, string | number | boolean> }> {
	if (config.probe === "file-exists" || config.probe === "file-size-gte") {
		const path = config.path!;
		let exists = false;
		let size = 0;
		try {
			const info = await stat(path);
			exists = info.isFile();
			size = info.size;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
		const threshold = Number(config.expect || 0);
		if (config.probe === "file-size-gte" && (!Number.isFinite(threshold) || threshold < 0))
			throw new Error("Canvas file-size condition must be a non-negative number");
		const hit = config.probe === "file-exists" ? exists : exists && size >= threshold;
		const hash = config.probe === "file-exists" ? `exists:${exists}` : `size:${exists ? size : -1}`;
		return { hit, hash, text: `${path}: ${exists ? `${size} bytes` : "missing"}`, data: { path, exists, size } };
	}
	const response = await fetch(config.url!, {
		method: "GET",
		headers: { Accept: "application/json, text/plain, */*" },
	});
	const body = await readLimited(response.body, MAX_POLL_BYTES);
	if (config.probe === "http-status") {
		const expected = Number(config.expect || 200);
		if (!Number.isInteger(expected) || expected < 100 || expected > 599)
			throw new Error("Invalid HTTP status condition");
		const hit = response.status === expected;
		return {
			hit,
			hash: `status:${response.status}`,
			text: `${config.url}: HTTP ${response.status}`,
			data: { url: config.url!, status: response.status },
		};
	}
	let value: unknown;
	try {
		value = JSON.parse(body);
	} catch {
		throw new Error("Canvas HTTP JSON probe returned invalid JSON");
	}
	const condition = config.expect!.trim();
	const separator = condition.indexOf("=");
	const path = separator >= 0 ? condition.slice(0, separator).trim() : condition;
	const expected = separator >= 0 ? condition.slice(separator + 1).trim() : "true";
	const actual = path ? valueAtPath(value, path) : value;
	const hit = String(actual) === expected;
	return {
		hit,
		hash: createHash("sha256").update(body).digest("hex"),
		text: body,
		data: { url: config.url!, condition },
	};
}

function valueAtPath(value: unknown, path: string): unknown {
	return path.split(".").reduce<unknown>((current, key) => {
		if (!current || typeof current !== "object") return undefined;
		return (current as Record<string, unknown>)[key];
	}, value);
}

async function readLimited(body: ReadableStream<Uint8Array> | null, limit: number): Promise<string> {
	if (!body) return "";
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > limit) throw new Error("Canvas poll response exceeds 64 KiB");
			chunks.push(value);
		}
	} finally {
		await reader.cancel().catch(() => {});
	}
	return Buffer.concat(chunks).toString("utf8");
}
