import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import type { SpawnedChild } from "../../spawn-child.js";

interface PendingRequest {
	resolve: (value: any) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
}

export interface CodexServerRequest {
	id: string | number;
	method: string;
	params: Record<string, any>;
}

export interface CodexServerNotification {
	method: string;
	params: Record<string, any>;
}

export class CodexAppServer {
	private readonly pending = new Map<string | number, PendingRequest>();
	private readonly questionControllers = new Set<AbortController>();
	private readonly questionRequests = new Set<Promise<unknown>>();
	private nextId = 1;
	private buffer = "";
	private closed = false;
	private lastError?: Error;
	private stderr = "";
	get closeError(): Error | undefined {
		return this.lastError;
	}
	private readonly decoder = new StringDecoder("utf8");
	readonly closedPromise: Promise<void>;
	private resolveClosed!: () => void;

	constructor(
		readonly child: ChildProcessWithoutNullStreams,
		private readonly spawned: SpawnedChild,
		private readonly onNotification: (notification: CodexServerNotification) => void,
		private readonly onRequest: (request: CodexServerRequest) => Promise<unknown>,
	) {
		this.closedPromise = new Promise<void>((resolve) => {
			this.resolveClosed = resolve;
		});
		child.stdin.on("error", (error) => this.close(error));
		child.stdout.on("data", (chunk: Buffer) => this.read(chunk));
		child.stderr.on("data", (chunk: Buffer) => {
			if (!this.closed) this.stderr = (this.stderr + chunk.toString()).slice(-8000);
		});
		child.on("error", (error) => this.close(error));
		child.on("close", (code) => this.close(new Error(`Codex app-server exited before completion (${code})`)));
	}

	async initialize(): Promise<void> {
		await this.request("initialize", {
			clientInfo: { name: "keel", title: "Keel", version: "1.0.0" },
			capabilities: { experimentalApi: true, requestAttestation: false },
		});
		this.send({ method: "initialized" });
	}

	request<T = any>(method: string, params: unknown, timeoutMs = 30_000): Promise<T> {
		if (this.closed) return Promise.reject(this.closeError ?? new Error("Codex app-server is closed"));
		const id = this.nextId++;
		return new Promise<T>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`Codex app-server request timed out: ${method}`));
			}, timeoutMs);
			timer.unref();
			this.pending.set(id, { resolve, reject, timer });
			if (!this.send({ id, method, params })) {
				this.pending.delete(id);
				clearTimeout(timer);
				reject(new Error("Codex app-server stdin is closed"));
			}
		});
	}

	respond(id: string | number, result: unknown): void {
		this.send({ id, result });
	}

	respondError(id: string | number, message: string): void {
		this.send({ id, error: { code: -32000, message } });
	}

	createQuestionController(): AbortController {
		const controller = new AbortController();
		this.questionControllers.add(controller);
		controller.signal.addEventListener("abort", () => this.questionControllers.delete(controller), { once: true });
		return controller;
	}

	finishQuestionController(controller: AbortController): void {
		this.questionControllers.delete(controller);
	}

	abortQuestions(): void {
		for (const controller of this.questionControllers) controller.abort();
		this.questionControllers.clear();
	}

	async settleQuestions(): Promise<void> {
		this.abortQuestions();
		await Promise.allSettled(this.questionRequests);
	}

	async interrupt(threadId: string, turnId: string): Promise<void> {
		await this.request("turn/interrupt", { threadId, turnId }, 2000).catch(() => undefined);
	}

	async stop(): Promise<void> {
		if (!this.closed) {
			try {
				this.child.stdin.end();
			} catch {}
			try {
				await Promise.race([
					this.spawned.stop({ timeoutMs: 3000 }),
					new Promise<void>((resolve) => {
						const timer = setTimeout(resolve, 3000);
						timer.unref();
					}),
				]);
			} finally {
				this.close(new Error("Codex app-server stopped"));
			}
		}
		await this.closedPromise;
	}

	close(error?: Error): void {
		if (this.closed) return;
		this.closed = true;
		this.lastError = error ?? new Error(this.stderr.trim() || "Codex app-server closed");
		this.abortQuestions();
		for (const entry of this.pending.values()) {
			clearTimeout(entry.timer);
			entry.reject(this.lastError);
		}
		this.pending.clear();
		this.resolveClosed();
	}

	private send(message: Record<string, unknown>): boolean {
		if (this.closed || this.child.stdin.destroyed || this.child.stdin.writableEnded) return false;
		try {
			this.child.stdin.write(`${JSON.stringify(message)}\n`, () => {});
			return true;
		} catch {
			return false;
		}
	}

	private read(chunk: Buffer): void {
		if (this.closed) return;
		try {
			this.buffer += this.decoder.write(chunk);
			if (this.buffer.length > 8 * 1024 * 1024) throw new Error("Codex app-server event exceeds limit");
			let newline: number;
			while ((newline = this.buffer.indexOf("\n")) >= 0) {
				const line = this.buffer.slice(0, newline);
				this.buffer = this.buffer.slice(newline + 1);
				this.handle(line);
			}
		} catch (error) {
			this.close(error instanceof Error ? error : new Error(String(error)));
		}
	}

	private handle(line: string): void {
		if (!line.trim()) return;
		let message: Record<string, any>;
		try {
			message = JSON.parse(line);
		} catch {
			throw new Error("Invalid Codex app-server JSON-RPC message");
		}
		if (message.id !== undefined && message.method === undefined) {
			const entry = this.pending.get(message.id);
			if (!entry) return;
			this.pending.delete(message.id);
			clearTimeout(entry.timer);
			if (message.error) entry.reject(new Error(message.error.message ?? "Codex app-server request failed"));
			else entry.resolve(message.result);
			return;
		}
		if (typeof message.method !== "string") return;
		const params = message.params && typeof message.params === "object" ? message.params : {};
		if (message.id !== undefined) {
			const handling = this.onRequest({ id: message.id, method: message.method, params }).then(
				(result) => this.respond(message.id, result),
				(error) =>
					this.respondError(message.id, error instanceof Error ? error.message : "Unsupported Codex server request"),
			);
			if (message.method === "item/tool/requestUserInput") {
				this.questionRequests.add(handling);
				void handling.then(() => this.questionRequests.delete(handling));
			}
		} else {
			this.onNotification({ method: message.method, params });
		}
	}
}
