/**
 * 后台任务模块（`server/bg-tasks/`）的对外入口。
 *
 * 为什么有这个模块：keel 原来的 `server/job-runner.ts` 只保留「运行中」的任务（终态直接删记录）、
 * 没有持久化、没有「完成即通知」的挂点，而且是「一个客户端一份注册表」。这里把
 * `pi-background-tasks` v2.6.10（ISC，© 2026 Ismail）的 shell 任务机件按 keel 契约重写进来，
 * 作为后台任务的**唯一真值源**：
 *
 * ```
 * types.ts    状态词表 / 启动规格 / 快照 / job: 前缀（与 web 的 bg-task-* 同一套词）
 * shell.ts    启动目标解析（Windows 优先 Git Bash）
 * durable.ts  <dataDir>/bg-tasks 落盘：metadata 走 versioned-doc，输出按字节窗口读
 * registry.ts BgTaskRegistry：起停 / 超时 / 看门狗 / 终态保留 / 重启对账
 * host.ts     宿主单例 + <dataDir>/bg-tasks 目录单源
 * port.ts     调用面（旧 JobRegistry 形状）+ JOB_TASK_PREFIX 转出
 * client.ts   ClientJobs：共享注册表上的按客户端视图
 * ```
 *
 * 装配口径：**一个 dataDir 一份 `BgTaskRegistry`**。客户端隔离靠 `clientId` 过滤，
 * 不靠实例边界 —— 两份实例会对同一目录互相「重启对账」，把对方运行中的任务判成 failed。
 */
export {
	isTerminalStatus,
	JOB_TASK_PREFIX,
	normalizeStatus,
	type BgTaskRegistryOptions,
	type BgTaskSnapshot,
	type BgTaskSpec,
	type BgTaskStatus,
} from "./types.js";
export { BgTaskRegistry } from "./registry.js";
export { bootCommand, pickJobShell } from "./shell.js";
export { listTaskMetadata, outputSize, readFromOffset, readTailText, taskPaths } from "./durable.js";
export {
	backgroundTaskHost,
	bgTasksDir,
	currentBackgroundTaskHost,
	disposeBackgroundTaskHost,
	resetBackgroundTaskHostForTests,
} from "./host.js";
export { ClientJobs, toJobSnapshot } from "./client.js";
export type { BackgroundJobsPort, JobRegistrySpec, JobSnapshotCompat } from "./port.js";

import { join } from "node:path";
import { ClientJobs, toJobSnapshot } from "./client.js";
import type { BackgroundJobsPort, JobRegistrySpec, JobSnapshotCompat } from "./port.js";
import { BgTaskRegistry } from "./registry.js";

export interface JobRegistryCompatOptions {
	/** 任务目录（默认 `<dataDir>/bg-tasks`）。 */
	logDir?: () => string;
	onChange?: () => void;
	/** 任务结束（正常退出 / 超时 / 被杀 / 起不来）。 */
	onExit?: (job: JobSnapshotCompat) => void;
	/** 运行满 `notificationTimeoutSec` 仍未结束时触发一次（不杀进程）。 */
	onNotify?: (job: JobSnapshotCompat) => void;
}

/**
 * `JobRegistry` 的**逐字兼容壳**：方法名、参数、快照形状都不变，内部换成 `BgTaskRegistry`。
 * 它自己持有一份注册表（测试 / 单实例场景）；宿主里请用 `backgroundTaskHost(dataDir)` 单例
 * 加 `new ClientJobs(registry, clientId)`。
 */
export class CompatJobRegistry implements BackgroundJobsPort {
	private readonly registry: BgTaskRegistry;
	private readonly view: ClientJobs;

	constructor(opts: JobRegistryCompatOptions = {}) {
		const dir = opts.logDir ?? (() => join(process.cwd(), ".safe-exec", "jobs"));
		this.registry = new BgTaskRegistry({
			dir,
			...(opts.onChange ? { onChange: opts.onChange } : {}),
			...(opts.onExit ? { onTerminal: (task, tail) => opts.onExit?.({ ...toJobSnapshot(task), tail }) } : {}),
			...(opts.onNotify ? { onProgress: (task, tail) => opts.onNotify?.({ ...toJobSnapshot(task), tail }) } : {}),
		});
		this.view = new ClientJobs(this.registry);
	}

	start(spec: JobRegistrySpec): JobSnapshotCompat {
		return this.view.start(spec);
	}
	list(): JobSnapshotCompat[] {
		return this.view.list();
	}
	listAll(): JobSnapshotCompat[] {
		return this.view.listAll();
	}
	get(id: string): JobSnapshotCompat | undefined {
		return this.view.get(id);
	}
	tail(id: string, lines?: number): string {
		return this.view.tail(id, lines);
	}
	readNew(id: string, opts: { advance?: boolean } = {}): string {
		return this.view.readNew(id, opts);
	}
	writeInput(id: string, input: string): { ok: boolean; error?: string } {
		return this.view.writeInput(id, input);
	}
	async awaitFirstOutput(id: string, ms?: number): Promise<string> {
		return await this.view.awaitFirstOutput(id, ms);
	}
	async awaitCompletionOrTimeout(
		id: string,
		waitMs: number,
		signal?: AbortSignal,
	): Promise<{ completed: boolean; snapshot?: JobSnapshotCompat; tail: string }> {
		return await this.view.awaitCompletionOrTimeout(id, waitMs, signal);
	}
	kill(id: string): boolean {
		return this.view.kill(id);
	}
	forget(id: string): boolean {
		return this.view.forget(id);
	}
	async killAndWait(id: string, timeoutMs?: number): Promise<{ ok: boolean; exited: boolean; timedOut: boolean }> {
		return await this.view.killAndWait(id, timeoutMs);
	}
	killAll(): string[] {
		return this.view.killAll();
	}
	async dispose(): Promise<void> {
		await this.registry.dispose();
	}
}
