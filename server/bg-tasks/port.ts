/**
 * **一个 dataDir 一份注册表，按客户端切视图**：旧实现是「一个客户端一个 `JobRegistry`」，
 * 两份实例各自持有子进程句柄，谁也看不见谁的任务；新实现只有一份真值，客户端只是过滤条件。
 *
 * 为什么必须这样（不是审美）：`BgTaskRegistry` 构造时会对目录做重启对账。假设每个客户端一份实例，
 * 客户端 B 启动时就会把客户端 A 正在跑的任务对成 `failed`，清理时还会删掉别人的文件。
 * 所以真值只能一份 —— 隔离靠 `clientId` 字段，不靠实例边界。
 *
 * `ClientJobs` 就是那层过滤视图：方法面与旧 `JobRegistry` 逐字兼容（`bash-tool` /
 * `core-background-adapter` / `background-task-service` 都按这个面调用），
 * 写入口自动带上 `clientId`，读/停只看得见自己的任务。
 */
import { JOB_TASK_PREFIX } from "./types.js";

/** 后台任务注册表的**调用面**（旧 `JobRegistry` 的形状）：宿主各处只认这一份声明。 */
export interface BackgroundJobsPort {
	start(spec: JobRegistrySpec): JobSnapshotCompat;
	list(): JobSnapshotCompat[];
	/** 运行中 + 保留的终态（新面板用它；旧调用方继续用 `list()`）。 */
	listAll(): JobSnapshotCompat[];
	get(id: string): JobSnapshotCompat | undefined;
	tail(id: string, lines?: number): string;
	readNew(id: string, opts?: { advance?: boolean }): string;
	writeInput?(id: string, input: string): { ok: boolean; error?: string };
	awaitFirstOutput(id: string, ms?: number): Promise<string>;
	awaitCompletionOrTimeout(
		id: string,
		waitMs: number,
		signal?: AbortSignal,
	): Promise<{ completed: boolean; snapshot?: JobSnapshotCompat; tail: string }>;
	kill(id: string): boolean;
	/** 删掉一条终态记录（运行中的不删，返回 false）；面板上的「清除」走这里。 */
	forget(id: string): boolean;
	killAndWait(id: string, timeoutMs?: number): Promise<{ ok: boolean; exited: boolean; timedOut: boolean }>;
	killAll(): string[];
	dispose(): void | Promise<void>;
}

/** 旧 `JobRegistry` 的快照形状（`state` 二态 + `reason` + `logPath`）。 */
export interface JobSnapshotCompat {
	id: string;
	pid: number;
	command: string;
	label: string;
	cwd: string;
	origin?: string;
	clientId?: string;
	since: number;
	logPath: string;
	state: "running" | "exited";
	exitCode: number | null;
	reason?: "exit" | "timeout" | "idle" | "killed" | "spawn-error";
	tail?: string;
}

export interface JobRegistrySpec {
	command: string;
	cwd: string;
	label?: string;
	timeoutSec?: number;
	idleTimeoutSec?: number;
	notificationTimeoutSec?: number;
	origin?: string;
}

export { JOB_TASK_PREFIX };
