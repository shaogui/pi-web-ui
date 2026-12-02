/**
 * 后台任务注册表：`bash({ background: true })` 一类长驻命令的**唯一真值源**。
 *
 * 改造自 `pi-background-tasks` v2.6.10（ISC，© 2026 Ismail）的 `src/core/registry.ts`：
 * 只保留 shell 任务的机件（起进程 / 输出落盘 / 硬超时 / 空闲看门狗 / 终态真值 / 停止整棵树 / 持久化），
 * delegate / fusion / attested / 遥测 / EventBus 宿主接口一律不带过来。
 *
 * 与 keel 原 `JobRegistry` 的两处关键差别（也是换芯的收益）：
 *   1. **终态任务留在列表里**（原实现 `finish()` 里直接删记录，所以面板永远只能看到运行中的）；
 *   2. **元数据落盘**（`<dataDir>/bg-tasks/<id>.json`），server 重启后仍能列出「上次跑到哪」，
 *      失联任务按 failed 收场（不复活、不接管 pid）。
 *
 * 红线遵守：
 *   · 子进程只走 `server/spawn-child.ts`（异步 spawn + 一个 `stop()` 收整棵树），禁同步子进程；
 *   · metadata 只走 `versioned-doc`（见 `./durable.ts`）；
 *   · 定时器一律 1s 轮询（`setInterval` + `unref`），不用远期 `setTimeout`（>6h 分片红线的正解）；
 *   · **终态只报告，不投递**：`onTerminal` 只是挂点，真正喂给会话要走 `conversation-delivery` + `session-turns`。
 */
import type { ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import type { WriteStream } from "node:fs";
import { sleep } from "../async-utils.js";
import { MAX_BACKGROUND_TIMEOUT_SEC } from "../bash-timeout.js";
import { pidAlive } from "../process-utils.js";
import { spawnChild, type SpawnedChild } from "../spawn-child.js";
import {
	ensureTaskDir,
	listTaskMetadata,
	outputSize,
	readFromOffset,
	readTailText,
	removeTaskFiles,
	taskPaths,
	writeTaskMetadata,
} from "./durable.js";
import { bootCommand } from "./shell.js";
import { isTerminalStatus, type BgTaskRegistryOptions, type BgTaskSnapshot, type BgTaskSpec } from "./types.js";

const FIRST_OUTPUT_WAIT_MS = 600;
const TAIL_DEFAULT = 40;
/** 终态任务默认保留条数：面板能回看，磁盘也不会被日志堆满。 */
const DEFAULT_MAX_RETAINED = 200;

/** 收场原因：`killed` 只来自用户停止，timeout / idle 算 failed（真值口径与插件一致）。 */
type KillReason = "killed" | "timeout" | "idle";

interface TaskRecord {
	snapshot: BgTaskSnapshot;
	child?: ChildProcess;
	stop?: SpawnedChild["stop"];
	stream?: WriteStream;
	timeoutSec: number;
	idleTimeoutSec: number;
	progressNotifySec: number;
	lastOutputAt: number;
	timer: ReturnType<typeof setInterval> | null;
	killReason?: KillReason;
	readCursor: number;
	waiters: Array<(snap: BgTaskSnapshot) => void>;
}

export class BgTaskRegistry {
	private readonly tasks = new Map<string, TaskRecord>();
	private seq = 0;
	private disposed = false;
	private readonly opts: BgTaskRegistryOptions;
	private readonly now: () => number;

	constructor(opts: BgTaskRegistryOptions) {
		this.opts = opts;
		this.now = opts.now ?? Date.now;
		this.reconcile();
	}

	/**
	 * 事后补挂回调（宿主先建单例做重启对账，服务装配时再把 onChange / onTerminal 挂上）。
	 * 只覆盖**传了值**的那几项，不把未传的当成「取消」。
	 */
	setHooks(hooks: Pick<BgTaskRegistryOptions, "onChange" | "onTerminal" | "onProgress">): void {
		if (hooks.onChange) this.opts.onChange = hooks.onChange;
		if (hooks.onTerminal) this.opts.onTerminal = hooks.onTerminal;
		if (hooks.onProgress) this.opts.onProgress = hooks.onProgress;
	}

	/** 运行中的任务数（旧 `JobRegistry.size` 语义）。 */
	get size(): number {
		let n = 0;
		for (const record of this.tasks.values()) if (record.snapshot.status === "running") n++;
		return n;
	}

	/** 起一个后台任务：立即返回快照，不等命令结束。 */
	start(spec: BgTaskSpec): BgTaskSnapshot {
		if (this.disposed) throw new Error("Background task registry is disposed");
		const command = String(spec.command ?? "").trim();
		if (!command) throw new Error("background task requires a non-empty command");
		const dir = ensureTaskDir(this.opts.dir());
		const id = `${Date.now().toString(36)}${(++this.seq).toString(36).padStart(2, "0")}`;
		const name = (spec.name ?? command).replace(/\s+/g, " ").trim().slice(0, 120) || command.slice(0, 120);
		const { metadataPath, outputPath } = taskPaths(dir, id);
		const startedAt = this.now();
		const timeoutSec = Math.min(Math.max(0, Math.floor(spec.timeoutSec ?? 0)), MAX_BACKGROUND_TIMEOUT_SEC);
		const record: TaskRecord = {
			snapshot: {
				id,
				name,
				command,
				status: "running",
				cwd: spec.cwd,
				outputPath,
				metadataPath,
				startTime: startedAt,
				...(spec.origin ? { origin: spec.origin } : {}),
				...(spec.clientId ? { clientId: spec.clientId } : {}),
				notified: false,
				bytesWritten: 0,
				timeoutSec,
			},
			timeoutSec,
			idleTimeoutSec: Math.max(0, Math.floor(spec.idleTimeoutSec ?? 0)),
			progressNotifySec: Math.max(0, Math.floor(spec.progressNotifySec ?? 0)),
			lastOutputAt: startedAt,
			timer: null,
			readCursor: 0,
			waiters: [],
		};
		this.tasks.set(id, record);
		void this.persist(record);

		const stream = createWriteStream(outputPath, { flags: "a" });
		// WriteStream 的 error（磁盘满 / 权限回收）没有监听会变 uncaughtException：打一行就好，
		// 后续写入由 writeOutput 的守卫拦下。
		stream.on("error", (error) => {
			console.error(`[bg-task] output stream error (${id}): ${error.message}`);
		});
		record.stream = stream;
		stream.write(
			`[bg-task] ${new Date(startedAt).toISOString()} cwd=${spec.cwd} timeout=${timeoutSec}s\n$ ${command}\n`,
		);

		let spawned: SpawnedChild;
		try {
			const target = bootCommand(command);
			spawned = spawnChild({
				cmd: target.file,
				args: target.args,
				cwd: spec.cwd,
				// stdin 接入 pipe，支持交互确认 / send_input；pager 仍由环境变量禁用
				stdio: ["pipe", "pipe", "pipe"],
				env: { PAGER: "cat", GIT_PAGER: "cat", CI: process.env.CI ?? "true" },
			});
		} catch (error) {
			this.finalize(record, "failed", { error: `spawn failed: ${(error as Error).message}` });
			return this.copy(record);
		}

		const child = spawned.child;
		child.stdin?.on("error", () => {});
		record.child = child;
		record.stop = spawned.stop;
		record.snapshot.pid = child.pid ?? undefined;
		void this.persist(record);

		const onData = (chunk: Buffer | string) => {
			record.lastOutputAt = this.now();
			this.writeOutput(record, String(chunk));
		};
		child.stdout?.on("data", onData);
		child.stderr?.on("data", onData);
		child.once("error", (error) => {
			this.writeOutput(record, `\n[bg-task] SPAWN_ERROR ${error.message}\n`);
			this.finalize(record, "failed", { error: error.message });
		});
		child.once("close", (code, signal) => {
			this.finalize(record, this.statusForClose(record, code), {
				exitCode: code ?? null,
				signal: signal ?? null,
			});
		});
		if (record.timeoutSec > 0 || record.idleTimeoutSec > 0 || record.progressNotifySec > 0) {
			record.timer = setInterval(() => this.check(record), 1000);
			record.timer.unref?.();
		}
		this.opts.onChange?.();
		return this.copy(record);
	}

	/** 只列运行中的（旧 `JobRegistry.list()` 语义，bg_servers 面板行用它）。 */
	list(): BgTaskSnapshot[] {
		return this.sorted().filter((task) => task.status === "running");
	}

	/** 列全部保留的任务（运行中在前，其余按开始时间倒序）。 */
	listAll(): BgTaskSnapshot[] {
		return this.sorted();
	}

	get(id: string): BgTaskSnapshot | undefined {
		const record = this.tasks.get(id);
		return record ? this.copy(record) : undefined;
	}

	/** 非破坏性读尾部（只回尾部，避免上下文被日志淹没）。 */
	tail(id: string, lines = TAIL_DEFAULT): string {
		const record = this.tasks.get(id);
		return record ? readTailText(record.snapshot.outputPath, lines) : "";
	}

	/** 增量读：默认推进游标，下一次只回新输出。 */
	readNew(id: string, opts: { advance?: boolean } = {}): string {
		const record = this.tasks.get(id);
		if (!record) return "";
		const { text, next } = readFromOffset(record.snapshot.outputPath, record.readCursor);
		if (opts.advance !== false) record.readCursor = next;
		return text.trimEnd();
	}

	/** 起任务后等首屏输出：服务类命令通常几百毫秒内会打印 listening 行。 */
	async awaitFirstOutput(id: string, ms = FIRST_OUTPUT_WAIT_MS): Promise<string> {
		const record = this.tasks.get(id);
		if (!record) return "";
		const deadline = Date.now() + Math.max(0, ms);
		while (Date.now() < deadline) {
			const text = readTailText(record.snapshot.outputPath, TAIL_DEFAULT);
			if (text) return text;
			if (isTerminalStatus(record.snapshot.status)) break;
			await sleep(100);
		}
		return readTailText(record.snapshot.outputPath, TAIL_DEFAULT);
	}

	/** 等任务在 `waitMs` 内结束；超时仍在跑就返回当前快照与尾部输出（任务继续在后台跑）。 */
	async awaitCompletionOrTimeout(
		id: string,
		waitMs: number,
		signal?: AbortSignal,
	): Promise<{ completed: boolean; snapshot?: BgTaskSnapshot; tail: string }> {
		const record = this.tasks.get(id);
		if (!record) return { completed: true, tail: "" };
		if (isTerminalStatus(record.snapshot.status)) {
			return { completed: true, snapshot: this.copy(record), tail: readTailText(record.snapshot.outputPath, 200) };
		}
		return await new Promise((resolvePromise) => {
			let settled = false;
			const finishWait = (completed: boolean, snap?: BgTaskSnapshot) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
				const idx = record.waiters.indexOf(onExit);
				if (idx >= 0) record.waiters.splice(idx, 1);
				resolvePromise({
					completed,
					snapshot: snap ?? this.copy(record),
					tail: readTailText(record.snapshot.outputPath, completed ? 200 : TAIL_DEFAULT),
				});
			};
			const onExit = (snap: BgTaskSnapshot) => finishWait(true, snap);
			const onAbort = () => {
				this.stop(id);
				finishWait(false);
			};
			record.waiters.push(onExit);
			if (signal?.aborted) {
				onAbort();
				return;
			}
			signal?.addEventListener("abort", onAbort, { once: true });
			const timer = setTimeout(() => finishWait(false), Math.max(0, waitMs));
			timer.unref?.();
		});
	}

	/** 向运行中的后台任务标准输入写入数据。 */
	writeInput(id: string, input: string): { ok: boolean; error?: string } {
		const record = this.tasks.get(id);
		if (!record) return { ok: false, error: `Job "${id}" not found` };
		if (record.snapshot.status !== "running") {
			return { ok: false, error: `Job "${id}" is not running (status=${record.snapshot.status})` };
		}
		const stdin = record.child?.stdin;
		if (!stdin || !stdin.writable || stdin.destroyed) {
			return { ok: false, error: `Job "${id}" stdin is not writable` };
		}
		stdin.write(input);
		return { ok: true };
	}

	/** 停止一个运行中的任务（整棵进程树）。返回是否真的发出了停止。 */
	stop(id: string): boolean {
		const record = this.tasks.get(id);
		if (!record || record.snapshot.status !== "running") return false;
		record.killReason ??= "killed";
		const pid = record.snapshot.pid ?? 0;
		if (pid > 1 && record.stop) {
			void record
				.stop()
				.catch(() => {})
				.finally(() => {
					// taskkill 是异步的：close 到了 `finalize` 会自然收场；迟迟不退出就兜底强制收场，
					// 避免面板上「点了停止但一直转」。
					setTimeout(() => {
						const cur = this.tasks.get(id);
						if (!cur || cur.snapshot.status !== "running") return;
						if ((cur.snapshot.pid ?? 0) > 1 && cur.stop) void cur.stop().catch(() => {});
						setTimeout(() => {
							const again = this.tasks.get(id);
							if (again && again.snapshot.status === "running") {
								this.finalize(again, again.killReason === "killed" ? "killed" : "failed", { exitCode: null });
							}
						}, 3000).unref?.();
					}, 4000).unref?.();
				});
		} else {
			this.finalize(record, record.killReason === "killed" ? "killed" : "failed", { exitCode: null });
		}
		return true;
	}

	/**
	 * 删掉一条**终态**记录（连 metadata 与输出一起清）。运行中的不删 —— 那是「停止」的活。
	 * 面板上的「清除」只针对已结束的行：保留是为了回看，清掉是因为不想再看见。
	 */
	forget(id: string): boolean {
		const record = this.tasks.get(id);
		if (!record || !isTerminalStatus(record.snapshot.status)) return false;
		this.tasks.delete(id);
		removeTaskFiles(this.opts.dir(), id);
		this.opts.onChange?.();
		return true;
	}

	/** 同步语义的停止：发信号后轮询确认进程真没了才返回（面板停止按钮要明确成败）。 */
	async stopAndWait(id: string, timeoutMs = 8000): Promise<{ ok: boolean; exited: boolean; timedOut: boolean }> {
		const record = this.tasks.get(id);
		if (!record) return { ok: false, exited: true, timedOut: false };
		if (record.snapshot.status !== "running") return { ok: false, exited: true, timedOut: false };
		this.stop(id);
		const deadline = Date.now() + Math.max(1000, timeoutMs);
		while (Date.now() < deadline) {
			const cur = this.tasks.get(id);
			if (!cur || cur.snapshot.status !== "running") return { ok: true, exited: true, timedOut: false };
			const pid = cur.snapshot.pid ?? 0;
			if (pid > 1 && !pidAlive(pid)) {
				const grace = Date.now() + 1500;
				while (Date.now() < grace) {
					const again = this.tasks.get(id);
					if (!again || again.snapshot.status !== "running") return { ok: true, exited: true, timedOut: false };
					await sleep(200);
				}
				const still = this.tasks.get(id);
				if (still && still.snapshot.status === "running") {
					this.finalize(still, still.killReason === "killed" ? "killed" : "failed", { exitCode: null });
				}
				return { ok: true, exited: true, timedOut: false };
			}
			await sleep(250);
		}
		return { ok: true, exited: false, timedOut: true };
	}

	/** 停掉所有运行中的任务，返回被停的 id。 */
	stopAll(): string[] {
		const ids = [...this.tasks.values()]
			.filter((record) => record.snapshot.status === "running")
			.map((record) => record.snapshot.id);
		for (const id of ids) this.stop(id);
		return ids;
	}

	/** 服务器退出前收场：杀整棵进程树，别留孤儿。 */
	async dispose(): Promise<void> {
		this.disposed = true;
		const stops: Promise<unknown>[] = [];
		for (const record of this.tasks.values()) {
			if (record.timer) clearInterval(record.timer);
			record.timer = null;
			if ((record.snapshot.pid ?? 0) > 1 && record.stop) stops.push(record.stop().catch(() => false));
		}
		await Promise.allSettled(stops);
	}

	// ── 内部 ────────────────────────────────────────────────────────────────

	/**
	 * 重启对账：metadata 说还在跑，但进程已经不在了（或者压根没被本进程接管）。
	 * **不复活、不接管**（存盘 pid 可能被系统复用，拿它去杀陌生进程比漏报危险得多）：
	 * 一律按 failed 收场，把 pid 留在快照里让人自己判断。
	 */
	private reconcile(): void {
		let tasks: BgTaskSnapshot[];
		try {
			tasks = listTaskMetadata(this.opts.dir());
		} catch {
			return;
		}
		for (const task of tasks) {
			if (isTerminalStatus(task.status)) {
				this.tasks.set(task.id, this.detachedRecord(task));
				continue;
			}
			const pid = task.pid ?? 0;
			const alive = pid > 1 && pidAlive(pid);
			const recovered: BgTaskSnapshot = {
				...task,
				status: "failed",
				endTime: task.startTime,
				bytesWritten: outputSize(task.outputPath),
				error: alive
					? "server restarted: process is still alive but not owned by this server (not adopted)"
					: "server restarted before the task finished (process not adopted)",
			};
			const record = this.detachedRecord(recovered);
			this.tasks.set(recovered.id, record);
			void this.persist(record);
		}
		this.pruneTerminal();
	}

	private detachedRecord(snapshot: BgTaskSnapshot): TaskRecord {
		return {
			snapshot,
			timeoutSec: snapshot.timeoutSec,
			idleTimeoutSec: 0,
			progressNotifySec: 0,
			lastOutputAt: snapshot.startTime,
			timer: null,
			readCursor: 0,
			waiters: [],
		};
	}

	private check(record: TaskRecord): void {
		const snapshot = record.snapshot;
		if (snapshot.status !== "running" || record.killReason) return;
		const now = this.now();
		if (record.timeoutSec > 0 && now - snapshot.startTime >= record.timeoutSec * 1000) {
			snapshot.error = `timeout after ${record.timeoutSec}s`;
			record.killReason = "timeout";
			this.stop(snapshot.id);
			return;
		}
		if (record.idleTimeoutSec > 0 && now - record.lastOutputAt >= record.idleTimeoutSec * 1000) {
			snapshot.error = `no output for ${record.idleTimeoutSec}s (idle watchdog)`;
			record.killReason = "idle";
			this.stop(snapshot.id);
			return;
		}
		if (
			record.progressNotifySec > 0 &&
			!snapshot.notified &&
			now - snapshot.startTime >= record.progressNotifySec * 1000
		) {
			snapshot.notified = true;
			void this.persist(record);
			try {
				this.opts.onProgress?.(this.copy(record), readTailText(snapshot.outputPath, 20));
			} catch {}
		}
	}

	private statusForClose(record: TaskRecord, code: number | null): "completed" | "failed" | "killed" {
		if (record.killReason === "timeout" || record.killReason === "idle") return "failed";
		if (record.killReason === "killed") return "killed";
		return code === 0 ? "completed" : "failed";
	}

	private finalize(
		record: TaskRecord,
		status: "completed" | "failed" | "killed",
		extra: { exitCode?: number | null; signal?: string | null; error?: string } = {},
	): void {
		const snapshot = record.snapshot;
		if (isTerminalStatus(snapshot.status)) return;
		if (record.timer) {
			clearInterval(record.timer);
			record.timer = null;
		}
		// 收场行必须在把状态改成终态**之前**写进日志（writeOutput 会拒绝终态后的写入）。
		this.writeOutput(
			record,
			`\n[bg-task] ${status} exit=${extra.exitCode === null ? "null" : (extra.exitCode ?? "?")}\n`,
		);
		snapshot.status = status;
		snapshot.endTime = this.now();
		if (extra.exitCode !== undefined) snapshot.exitCode = extra.exitCode;
		if (extra.signal !== undefined && extra.signal !== null) snapshot.signal = extra.signal;
		if (extra.error) snapshot.error = extra.error;
		else if (status === "failed" && !snapshot.error) {
			snapshot.error = `exited with code ${snapshot.exitCode === null ? "null" : (snapshot.exitCode ?? "unknown")}`;
		}
		snapshot.bytesWritten = outputSize(snapshot.outputPath);
		const tail = readTailText(snapshot.outputPath, 20);
		const waiters = record.waiters.splice(0);
		const hadWaiters = waiters.length > 0;
		const done = () => {
			void this.persist(record);
			this.pruneTerminal();
			for (const wake of waiters) {
				try {
					wake(this.copy(record));
				} catch {}
			}
			this.opts.onChange?.();
			if (!hadWaiters) {
				try {
					this.opts.onTerminal?.(this.copy(record), tail);
				} catch {}
			}
		};
		if (record.stream && !record.stream.writableEnded) record.stream.end(done);
		else done();
	}

	private writeOutput(record: TaskRecord, text: string): void {
		const stream = record.stream;
		if (!stream || stream.writableEnded || stream.destroyed) return;
		stream.write(text);
	}

	private copy(record: TaskRecord): BgTaskSnapshot {
		return { ...record.snapshot };
	}

	private sorted(): BgTaskSnapshot[] {
		const all = [...this.tasks.values()].map((record) => this.copy(record));
		all.sort((a, b) => {
			const ar = a.status === "running" ? 0 : 1;
			const br = b.status === "running" ? 0 : 1;
			if (ar !== br) return ar - br;
			return b.startTime - a.startTime || b.id.localeCompare(a.id);
		});
		return all;
	}

	/** 终态保留上限：超出就把最旧的连 metadata 带输出一起删（运行中的永远不动）。 */
	private pruneTerminal(): void {
		const max = Math.max(1, Math.floor(this.opts.maxRetained ?? DEFAULT_MAX_RETAINED));
		const terminal = [...this.tasks.values()]
			.filter((record) => isTerminalStatus(record.snapshot.status))
			.sort((a, b) => b.snapshot.startTime - a.snapshot.startTime);
		for (const record of terminal.slice(max)) {
			this.tasks.delete(record.snapshot.id);
			removeTaskFiles(this.opts.dir(), record.snapshot.id);
		}
	}

	private async persist(record: TaskRecord): Promise<void> {
		try {
			await writeTaskMetadata(this.copy(record));
		} catch (error) {
			console.error(`[bg-task] metadata write failed (${record.snapshot.id}): ${(error as Error).message}`);
		}
	}
}
