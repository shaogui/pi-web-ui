/**
 * 共享注册表上的**按客户端视图**。
 *
 * 一个 dataDir 只有一份 `BgTaskRegistry`（真值 + 子进程句柄），客户端隔离靠 `clientId` 字段过滤：
 * 写入口自动盖章，读/停只看得见自己的任务。这样既保住「面板按客户端列任务」的老语义，
 * 又不会出现「两份实例对同一目录互相重启对账、把对方运行中的任务判成 failed」。
 *
 * 方法面对齐 `BackgroundJobsPort`（旧 `JobRegistry` 形状），调用方不需要知道底下是共享的。
 */
import type { BgTaskSnapshot, BgTaskSpec } from "./types.js";
import type { BgTaskRegistry } from "./registry.js";
import type { BackgroundJobsPort, JobRegistrySpec, JobSnapshotCompat } from "./port.js";

function reasonOf(task: BgTaskSnapshot): JobSnapshotCompat["reason"] {
	if (task.status === "completed") return "exit";
	if (task.status === "killed") return "killed";
	if (task.error?.startsWith("timeout after")) return "timeout";
	if (task.error?.startsWith("no output for")) return "idle";
	return "exit";
}

/** 快照 → 旧形状（面板 / 调用方只认这个）。`tail` 只在终态回调里带。 */
export function toJobSnapshot(task: BgTaskSnapshot): JobSnapshotCompat {
	return {
		id: task.id,
		pid: task.pid ?? 0,
		command: task.command,
		label: task.name,
		cwd: task.cwd,
		...(task.origin ? { origin: task.origin } : {}),
		...(task.clientId ? { clientId: task.clientId } : {}),
		since: task.startTime,
		logPath: task.outputPath,
		state: task.status === "running" ? "running" : "exited",
		exitCode: task.exitCode ?? null,
		...(task.status === "running" ? {} : { reason: reasonOf(task) }),
	};
}

export function toJobSpec(spec: JobRegistrySpec, clientId?: string): BgTaskSpec {
	return {
		command: spec.command,
		cwd: spec.cwd,
		...(spec.label ? { name: spec.label } : {}),
		...(spec.timeoutSec ? { timeoutSec: spec.timeoutSec } : {}),
		...(spec.idleTimeoutSec ? { idleTimeoutSec: spec.idleTimeoutSec } : {}),
		...(spec.notificationTimeoutSec ? { progressNotifySec: spec.notificationTimeoutSec } : {}),
		...(spec.origin ? { origin: spec.origin } : {}),
		...(clientId ? { clientId } : {}),
	};
}

export class ClientJobs implements BackgroundJobsPort {
	constructor(
		private readonly registry: BgTaskRegistry,
		private readonly clientId?: string,
	) {}

	/** 这个客户端能不能看见这条任务（没有 clientId 视图 = 全看得见）。 */
	private visible(task: BgTaskSnapshot): boolean {
		return this.clientId === undefined || task.clientId === this.clientId;
	}

	private mine(): BgTaskSnapshot[] {
		return this.registry.listAll().filter((task) => this.visible(task));
	}

	start(spec: JobRegistrySpec): JobSnapshotCompat {
		return toJobSnapshot(this.registry.start(toJobSpec(spec, this.clientId)));
	}

	list(): JobSnapshotCompat[] {
		return this.registry
			.list()
			.filter((task) => this.visible(task))
			.map(toJobSnapshot);
	}

	listAll(): JobSnapshotCompat[] {
		return this.mine().map(toJobSnapshot);
	}

	get(id: string): JobSnapshotCompat | undefined {
		const task = this.registry.get(id);
		if (!task || !this.visible(task)) return undefined;
		return toJobSnapshot(task);
	}

	/** 别人的任务：读/停一律当作不存在（不泄露、也不许跨客户端动手）。 */
	private owned(id: string): boolean {
		const task = this.registry.get(id);
		return !!task && this.visible(task);
	}

	tail(id: string, lines?: number): string {
		return this.owned(id) ? this.registry.tail(id, lines) : "";
	}

	readNew(id: string, opts: { advance?: boolean } = {}): string {
		return this.owned(id) ? this.registry.readNew(id, opts) : "";
	}

	writeInput(id: string, input: string): { ok: boolean; error?: string } {
		return this.owned(id) ? this.registry.writeInput(id, input) : { ok: false, error: `Job "${id}" not found` };
	}

	async awaitFirstOutput(id: string, ms?: number): Promise<string> {
		return this.owned(id) ? await this.registry.awaitFirstOutput(id, ms) : "";
	}

	async awaitCompletionOrTimeout(
		id: string,
		waitMs: number,
		signal?: AbortSignal,
	): Promise<{ completed: boolean; snapshot?: JobSnapshotCompat; tail: string }> {
		if (!this.owned(id)) return { completed: true, tail: "" };
		const result = await this.registry.awaitCompletionOrTimeout(id, waitMs, signal);
		return {
			completed: result.completed,
			...(result.snapshot ? { snapshot: toJobSnapshot(result.snapshot) } : {}),
			tail: result.tail,
		};
	}

	kill(id: string): boolean {
		return this.owned(id) ? this.registry.stop(id) : false;
	}

	forget(id: string): boolean {
		return this.owned(id) ? this.registry.forget(id) : false;
	}

	async killAndWait(id: string, timeoutMs?: number): Promise<{ ok: boolean; exited: boolean; timedOut: boolean }> {
		if (!this.owned(id)) return { ok: false, exited: true, timedOut: false };
		return await this.registry.stopAndWait(id, timeoutMs);
	}

	killAll(): string[] {
		return this.list()
			.map((job) => job.id)
			.filter((id) => this.registry.stop(id));
	}

	/**
	 * 视图层不持有注册表：dispose 是**空操作**。共享注册表的收场归 `disposeBackgroundTaskHost()`
	 * （server 退出时一次），否则任何一个客户端断开都会把别人的任务连根拔掉。
	 */
	dispose(): void {}
}
