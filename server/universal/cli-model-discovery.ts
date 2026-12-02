import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeJsonAtomic } from "../atomic-file.js";

export type ContextWindowSource = "discovered" | "override" | "unknown";
export type DiscoverySource = "discovered" | "override" | "cache" | "builtin";
export type DiscoveryStatus = "ok" | "stale" | "error" | "empty";

export interface DiscoveredCliModel {
	id: string;
	name: string;
	provider?: string;
	reasoning?: boolean;
	vision?: boolean;
	input?: string[];
	supportedThinkingLevels?: string[];
	defaultThinkingLevel?: string;
	contextWindow?: number;
	contextWindowSource?: ContextWindowSource;
	discoverySource?: DiscoverySource;
	/** 当 CLI 将同一模型按思考强度拆为不同 model id 时，映射 level -> 实际 CLI model id */
	thinkingVariants?: Record<string, string>;
}

export interface CliModelOverride {
	name?: string;
	input?: string[];
	supportedThinkingLevels?: string[];
	defaultThinkingLevel?: string;
	contextWindow?: number;
}

export interface CliEngineDiscoveryState {
	engine: string;
	status: DiscoveryStatus;
	updatedAt: number;
	error?: string;
	models: DiscoveredCliModel[];
	overrides: Record<string, CliModelOverride>;
}

interface DiscoveryStoreFile {
	version: 1;
	engines: Record<string, CliEngineDiscoveryState>;
}

const STORE_FILENAME = "cli-model-discovery.json";

function emptyEngineState(engine: string): CliEngineDiscoveryState {
	return {
		engine,
		status: "empty",
		updatedAt: 0,
		models: [],
		overrides: {},
	};
}

function storePathFor(dir: string): string {
	return join(dir, STORE_FILENAME);
}

const memStores = new Map<string, DiscoveryStoreFile>();
const writeChains = new Map<string, Promise<void>>();

function readStoreFile(dir: string): DiscoveryStoreFile {
	const cached = memStores.get(dir);
	if (cached) return cached;
	const file = storePathFor(dir);
	if (!existsSync(file)) return { version: 1, engines: {} };
	try {
		const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<DiscoveryStoreFile>;
		if (raw && typeof raw === "object" && raw.engines && typeof raw.engines === "object") {
			const parsed: DiscoveryStoreFile = { version: 1, engines: raw.engines };
			memStores.set(dir, parsed);
			return parsed;
		}
	} catch {}
	return { version: 1, engines: {} };
}

function writeStoreFile(dir: string, data: DiscoveryStoreFile): void {
	const snapshot = structuredClone(data);
	memStores.set(dir, snapshot);
	const prev = writeChains.get(dir) ?? Promise.resolve();
	const next = prev.then(() => writeJsonAtomic(storePathFor(dir), snapshot)).catch(() => {});
	writeChains.set(dir, next);
}

function cloneModel(m: DiscoveredCliModel): DiscoveredCliModel {
	return {
		...m,
		...(m.input ? { input: [...m.input] } : {}),
		...(m.supportedThinkingLevels ? { supportedThinkingLevels: [...m.supportedThinkingLevels] } : {}),
		...(m.thinkingVariants ? { thinkingVariants: { ...m.thinkingVariants } } : {}),
	};
}

/** 将用户手动覆盖合并到自动发现结果上，同时保留未覆盖字段的自动发现值。 */
export function mergeDiscoveryWithOverrides(
	models: readonly DiscoveredCliModel[],
	overrides: Record<string, CliModelOverride>,
): DiscoveredCliModel[] {
	return models.map((raw) => {
		const m = cloneModel(raw);
		const ov = overrides[m.id];
		if (!ov) {
			if (!m.contextWindowSource) {
				m.contextWindowSource = typeof m.contextWindow === "number" && m.contextWindow > 0 ? "discovered" : "unknown";
			}
			if (!m.discoverySource) m.discoverySource = "discovered";
			return m;
		}
		if (typeof ov.name === "string" && ov.name.trim()) m.name = ov.name.trim();
		if (Array.isArray(ov.input) && ov.input.length > 0) {
			m.input = [...ov.input];
			m.vision = m.input.includes("image");
		}
		if (Array.isArray(ov.supportedThinkingLevels) && ov.supportedThinkingLevels.length > 0) {
			m.supportedThinkingLevels = [...ov.supportedThinkingLevels];
			m.reasoning = m.supportedThinkingLevels.some((l) => l !== "off");
		}
		if (typeof ov.defaultThinkingLevel === "string" && ov.defaultThinkingLevel.trim()) {
			m.defaultThinkingLevel = ov.defaultThinkingLevel.trim();
		}
		if (typeof ov.contextWindow === "number" && ov.contextWindow > 0) {
			m.contextWindow = ov.contextWindow;
			m.contextWindowSource = "override";
		} else if (!m.contextWindowSource) {
			m.contextWindowSource = typeof m.contextWindow === "number" && m.contextWindow > 0 ? "discovered" : "unknown";
		}
		m.discoverySource = "override";
		return m;
	});
}

export class CliModelDiscoveryStore {
	constructor(private readonly dir: string) {}

	getState(engine: string): CliEngineDiscoveryState {
		const store = readStoreFile(this.dir);
		const raw = store.engines[engine] ?? emptyEngineState(engine);
		return {
			...raw,
			models: mergeDiscoveryWithOverrides(raw.models ?? [], raw.overrides ?? {}),
			overrides: { ...(raw.overrides ?? {}) },
		};
	}

	recordSuccess(engine: string, discovered: DiscoveredCliModel[]): CliEngineDiscoveryState {
		const store = readStoreFile(this.dir);
		const prev = store.engines[engine] ?? emptyEngineState(engine);
		const next: CliEngineDiscoveryState = {
			engine,
			status: discovered.length > 0 ? "ok" : "empty",
			updatedAt: Date.now(),
			models: discovered.map((m) => ({
				...cloneModel(m),
				contextWindowSource: typeof m.contextWindow === "number" && m.contextWindow > 0 ? "discovered" : "unknown",
				discoverySource: "discovered",
			})),
			overrides: prev.overrides ?? {},
		};
		store.engines[engine] = next;
		try {
			writeStoreFile(this.dir, store);
		} catch {}
		return this.getState(engine);
	}

	recordFailure(engine: string, error: string): CliEngineDiscoveryState {
		const store = readStoreFile(this.dir);
		const prev = store.engines[engine] ?? emptyEngineState(engine);
		const hasCache = Array.isArray(prev.models) && prev.models.length > 0;
		const next: CliEngineDiscoveryState = {
			engine,
			status: hasCache ? "stale" : "error",
			updatedAt: prev.updatedAt || Date.now(),
			error,
			models: hasCache
				? prev.models.map((m) => ({
						...cloneModel(m),
						discoverySource: "cache",
					}))
				: [],
			overrides: prev.overrides ?? {},
		};
		store.engines[engine] = next;
		try {
			writeStoreFile(this.dir, store);
		} catch {}
		return this.getState(engine);
	}

	setOverride(engine: string, modelId: string, override: CliModelOverride | null): CliEngineDiscoveryState {
		const store = readStoreFile(this.dir);
		const prev = store.engines[engine] ?? emptyEngineState(engine);
		const overrides = { ...(prev.overrides ?? {}) };
		if (!override) {
			delete overrides[modelId];
		} else {
			overrides[modelId] = { ...override };
		}
		store.engines[engine] = {
			...prev,
			overrides,
		};
		try {
			writeStoreFile(this.dir, store);
		} catch {}
		return this.getState(engine);
	}
}
