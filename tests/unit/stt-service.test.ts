import { afterEach, describe, expect, it, vi } from "vitest";
import { SttService, type SttEngine } from "../../server/stt-service.js";

function engine(id = "test"): SttEngine {
	return {
		id,
		label: id,
		listModels: vi.fn(() => [{ id: "model-1", label: "Model 1" }]),
		transcribe: vi.fn(async (request) => ({ text: "hello", engine: id, model: request.model })),
	};
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

const audio = () => Buffer.from("audio");

afterEach(() => {
	vi.restoreAllMocks();
});

describe("shared STT engine center", () => {
	it("reports a diagnostic error when no engine is available", async () => {
		const center = new SttService();
		await expect(center.transcribe({ audio: audio(), mime: "audio/wav" })).rejects.toThrow(
			"STT engine unavailable: unspecified",
		);
		await expect(center.listModels("missing")).rejects.toThrow("STT engine unavailable: missing");
	});

	it("exposes engines and models and forwards transcription options", async () => {
		const center = new SttService();
		const provider = engine("voice-input-remote");
		vi.mocked(provider.transcribe).mockResolvedValueOnce({
			text: "hello",
			engine: "voice-input-remote",
			model: "whisper-custom",
			truncated: true,
		});
		center.registerEngine("voice-input", provider);
		expect(center.listEngines()).toEqual([{ id: "voice-input-remote", label: "voice-input-remote" }]);
		expect(await center.listModels("voice-input-remote")).toEqual([{ id: "model-1", label: "Model 1" }]);
		const input = audio();
		const result = await center.transcribe({
			audio: input,
			mime: "audio/webm",
			model: " whisper-custom ",
			lang: " en-US ",
			allowInstall: true,
		});
		expect(result).toEqual({
			text: "hello",
			engine: "voice-input-remote",
			model: "whisper-custom",
			truncated: true,
		});
		expect(provider.transcribe).toHaveBeenCalledWith(
			expect.objectContaining({
				audio: expect.any(Uint8Array),
				mime: "audio/webm",
				engine: "voice-input-remote",
				model: "whisper-custom",
				lang: "en-US",
				allowInstall: true,
				signal: expect.any(AbortSignal),
			}),
		);
		input.fill(0);
		expect(Buffer.from(vi.mocked(provider.transcribe).mock.calls[0]![0].audio).toString()).toBe("audio");
	});

	it("prevents engine replacement and disposes only the exact registration", () => {
		const center = new SttService();
		const provider = engine();
		const off = center.registerEngine("a", provider);
		expect(() => center.registerEngine("b", engine())).toThrow("STT engine already registered: test");
		provider.id = "mutated";
		off();
		center.registerEngine("b", engine());
		off();
		expect(center.listEngines()).toHaveLength(1);
	});

	it("keeps requests serial per engine while different engines run in parallel", async () => {
		const center = new SttService();
		const first = deferred<{ text: string; engine: string }>();
		const provider = engine("serial");
		const other = engine("parallel");
		vi.mocked(provider.transcribe)
			.mockImplementationOnce(() => first.promise)
			.mockRejectedValueOnce(new Error("failure"))
			.mockResolvedValueOnce({ text: "third", engine: "serial" });
		center.registerEngine("a", provider);
		center.registerEngine("b", other);
		const a = center.transcribe({ engine: "serial", audio: audio(), mime: "audio/wav" });
		const b = center.transcribe({ engine: "serial", audio: audio(), mime: "audio/wav" });
		const expectedB = expect(b).rejects.toThrow("failure");
		await vi.waitFor(() => expect(provider.transcribe).toHaveBeenCalledTimes(1));
		expect(await center.transcribe({ engine: "parallel", audio: audio(), mime: "audio/wav" })).toMatchObject({
			engine: "parallel",
		});
		expect(provider.transcribe).toHaveBeenCalledTimes(1);
		first.resolve({ text: "first", engine: "serial" });
		await a;
		await expectedB;
		await expect(center.transcribe({ engine: "serial", audio: audio(), mime: "audio/wav" })).resolves.toEqual({
			text: "third",
			engine: "serial",
		});
		expect(vi.mocked(provider.transcribe).mock.calls.map(([request]) => request.engine)).toEqual([
			"serial",
			"serial",
			"serial",
		]);
	});

	it("unloading cancels running and queued transcription and rejects future calls", async () => {
		const center = new SttService();
		const provider = engine();
		vi.mocked(provider.transcribe).mockImplementation(() => new Promise(() => {}));
		const off = center.registerEngine("plugin", provider);
		const running = center.transcribe({ engine: "test", audio: audio(), mime: "audio/wav" });
		const queued = center.transcribe({ engine: "test", audio: audio(), mime: "audio/wav" });
		const expected = [expect(running).rejects.toThrow(/unregistered/), expect(queued).rejects.toThrow(/unregistered/)];
		await vi.waitFor(() => expect(provider.transcribe).toHaveBeenCalledTimes(1));
		const signal = vi.mocked(provider.transcribe).mock.calls[0]![0].signal;
		off();
		await Promise.all(expected);
		expect(signal.aborted).toBe(true);
		expect(provider.transcribe).toHaveBeenCalledTimes(1);
		await expect(center.transcribe({ engine: "test", audio: audio(), mime: "audio/wav" })).rejects.toThrow(
			"STT engine unavailable: test",
		);
	});

	it("honors caller cancellation while queued without invoking the provider", async () => {
		const center = new SttService();
		const first = deferred<{ text: string; engine: string }>();
		const provider = engine();
		vi.mocked(provider.transcribe).mockImplementationOnce(() => first.promise);
		center.registerEngine("p", provider);
		const a = center.transcribe({ engine: "test", audio: audio(), mime: "audio/wav" });
		const controller = new AbortController();
		const b = center.transcribe({ engine: "test", audio: audio(), mime: "audio/wav", signal: controller.signal });
		const expected = expect(b).rejects.toThrow(/cancel/);
		controller.abort(new Error("cancel"));
		await expected;
		first.resolve({ text: "ok", engine: "test" });
		await a;
		await center.transcribe({ engine: "test", audio: audio(), mime: "audio/wav" });
		expect(provider.transcribe).toHaveBeenCalledTimes(2);
	});

	it("enforces the 180 second total deadline", async () => {
		const timeout = new AbortController();
		const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
		const center = new SttService();
		const provider = engine();
		vi.mocked(provider.transcribe).mockImplementation(() => new Promise(() => {}));
		center.registerEngine("p", provider);
		const pending = center.transcribe({ engine: "test", audio: audio(), mime: "audio/wav" });
		const expected = expect(pending).rejects.toThrow("deadline");
		await vi.waitFor(() => expect(provider.transcribe).toHaveBeenCalledTimes(1));
		expect(timeoutSpy).toHaveBeenCalledWith(180000);
		timeout.abort(new Error("deadline"));
		await expected;
	});

	it("rejects invalid audio and enforces the 25 MiB input limit", async () => {
		const center = new SttService();
		const provider = engine();
		center.registerEngine("p", provider);
		await expect(center.transcribe({ audio: new Uint8Array(), mime: "audio/wav" })).rejects.toThrow("audio is empty");
		await expect(center.transcribe({ audio: "audio" as never, mime: "audio/wav" })).rejects.toThrow("Uint8Array");
		await expect(center.transcribe({ audio: audio(), mime: " " })).rejects.toThrow("mime is empty");
		await expect(center.transcribe({ audio: new Uint8Array(25 * 1024 * 1024 + 1), mime: "audio/wav" })).rejects.toThrow(
			"25 MiB",
		);
		expect(provider.transcribe).not.toHaveBeenCalled();
		await expect(
			center.transcribe({ audio: new Uint8Array(25 * 1024 * 1024), mime: "audio/wav" }),
		).resolves.toMatchObject({ text: "hello" });
	});

	it("rejects empty and oversized transcription results", async () => {
		const center = new SttService();
		const provider = engine();
		center.registerEngine("p", provider);
		vi.mocked(provider.transcribe).mockResolvedValueOnce({ text: "  ", engine: "wrong" });
		await expect(center.transcribe({ engine: "test", audio: audio(), mime: "audio/wav" })).rejects.toThrow(
			"empty transcription",
		);
		vi.mocked(provider.transcribe).mockResolvedValueOnce({ text: "x".repeat(200001), engine: "wrong" });
		await expect(center.transcribe({ engine: "test", audio: audio(), mime: "audio/wav" })).rejects.toThrow(
			"200000 characters",
		);
		vi.mocked(provider.transcribe).mockResolvedValueOnce({ text: "x".repeat(200000), engine: "wrong" });
		await expect(center.transcribe({ engine: "test", audio: audio(), mime: "audio/wav" })).resolves.toEqual({
			text: "x".repeat(200000),
			engine: "test",
		});
	});
});
