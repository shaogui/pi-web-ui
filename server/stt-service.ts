export interface SttModel {
	id: string;
	label: string;
	labelEn?: string;
}

export interface SttRequest {
	audio: Uint8Array;
	mime: string;
	engine?: string;
	model?: string;
	lang?: string;
	signal?: AbortSignal;
	allowInstall?: boolean;
}

export interface SttTranscription {
	text: string;
	engine: string;
	model?: string;
	truncated?: boolean;
}

export interface SttEngine {
	id: string;
	label: string;
	labelEn?: string;
	listModels?(options: { signal: AbortSignal }): Promise<SttModel[]> | SttModel[];
	transcribe(request: SttRequest & { signal: AbortSignal; engine: string }): Promise<SttTranscription>;
}

export interface SttEngineInfo {
	id: string;
	label: string;
	labelEn?: string;
}

export interface SttClient {
	listEngines(): SttEngineInfo[];
	listModels(engine: string, options?: { signal?: AbortSignal }): Promise<SttModel[]>;
	transcribe(request: SttRequest): Promise<SttTranscription>;
}

function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
	signal.throwIfAborted();
	return new Promise((resolve, reject) => {
		const onAbort = () => reject(signal.reason);
		signal.addEventListener("abort", onAbort, { once: true });
		operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
	});
}

export class SttService implements SttClient {
	private engines = new Map<
		string,
		{ owner: string; engine: SttEngine; lifetime: AbortController; tail: Promise<unknown> }
	>();

	registerEngine(owner: string, engine: SttEngine): () => void {
		if (
			!engine.id?.trim() ||
			!engine.label?.trim() ||
			typeof engine.transcribe !== "function" ||
			(engine.listModels !== undefined && typeof engine.listModels !== "function")
		) {
			throw new Error("STT engine requires id, label, transcribe and an optional listModels function");
		}
		const id = engine.id;
		if (this.engines.has(id)) throw new Error(`STT engine already registered: ${id}`);
		const entry = {
			owner,
			engine: {
				...engine,
				id,
				label: engine.label,
				labelEn: engine.labelEn,
				listModels: engine.listModels?.bind(engine),
				transcribe: engine.transcribe.bind(engine),
			},
			lifetime: new AbortController(),
			tail: Promise.resolve() as Promise<unknown>,
		};
		this.engines.set(id, entry);
		return () => {
			if (this.engines.get(id) !== entry) return;
			this.engines.delete(id);
			entry.lifetime.abort(new Error(`STT engine unregistered: ${id}`));
		};
	}

	listEngines(): SttEngineInfo[] {
		return [...this.engines.values()].map(({ engine: { id, label, labelEn } }) => ({
			id,
			label,
			...(labelEn ? { labelEn } : {}),
		}));
	}

	async listModels(engine: string, { signal }: { signal?: AbortSignal } = {}): Promise<SttModel[]> {
		const entry = this.getEngine(engine);
		if (!entry.engine.listModels) return [];
		const combined = AbortSignal.any([entry.lifetime.signal, AbortSignal.timeout(15000), ...(signal ? [signal] : [])]);
		combined.throwIfAborted();
		const models = await abortable(
			Promise.resolve().then(() => entry.engine.listModels!({ signal: combined })),
			combined,
		);
		if (!Array.isArray(models)) throw new Error(`STT engine returned an invalid model list: ${engine}`);
		return models.map(({ id, label, labelEn }) => ({
			id: String(id),
			label: String(label || id),
			...(labelEn ? { labelEn: String(labelEn) } : {}),
		}));
	}

	async transcribe(request: SttRequest): Promise<SttTranscription> {
		if (!(request.audio instanceof Uint8Array)) throw new Error("STT audio must be a Uint8Array");
		if (!request.audio.byteLength) throw new Error("STT audio is empty");
		if (request.audio.byteLength > 25 * 1024 * 1024) throw new Error("STT audio exceeds 25 MiB");
		const mime = String(request.mime ?? "").trim();
		if (!mime) throw new Error("STT audio mime is empty");
		const audio = Buffer.from(request.audio);
		const id = request.engine || this.engines.keys().next().value || "unspecified";
		const entry = this.getEngine(id);
		const signal = AbortSignal.any([
			entry.lifetime.signal,
			AbortSignal.timeout(180000),
			...(request.signal ? [request.signal] : []),
		]);
		const operation = entry.tail.then(async () => {
			signal.throwIfAborted();
			const result = await abortable(
				Promise.resolve().then(() =>
					entry.engine.transcribe({
						audio,
						mime,
						engine: entry.engine.id,
						model: String(request.model ?? "").trim() || undefined,
						lang: String(request.lang ?? "").trim() || undefined,
						allowInstall: request.allowInstall === true,
						signal,
					}),
				),
				signal,
			);
			const text = typeof result?.text === "string" ? result.text.trim() : "";
			if (!text) throw new Error(`STT engine returned empty transcription: ${entry.engine.id}`);
			if (text.length > 200000) throw new Error("STT transcription exceeds 200000 characters");
			const model = String(result.model ?? request.model ?? "").trim();
			return {
				text,
				engine: entry.engine.id,
				...(model ? { model } : {}),
				...(result.truncated === true ? { truncated: true } : {}),
			};
		});
		entry.tail = operation.catch(() => {});
		return abortable(operation, signal);
	}

	private getEngine(id: string) {
		const entry = this.engines.get(id);
		if (!entry) throw new Error(`STT engine unavailable: ${id}`);
		return entry;
	}
}

export const sttService = new SttService();
