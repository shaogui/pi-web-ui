/**
 * 后台任务（bg-tasks）的**形状单源**：状态词表、启动规格、快照。
 *
 * 改造自 `pi-background-tasks` v2.6.10（ISC，© 2026 Ismail）的 `src/core/common.ts`：
 * 只保留 shell 任务需要的字段与终态词表，delegate / fusion / attested / 遥测一律不带过来。
 *
 * 状态词表与 `job:` 前缀**不在本文件定义**：它们是跨端 token，单源在协议
 * （`packages/keel/src/protocol.ts` 的 `BgJobStatus` / `JOB_TASK_PREFIX`）。
 * 这里只转出，面板行与聊天卡片由此不会再各写一份词表。
 */
import type { BgJobStatus } from "../../packages/keel/src/protocol.js";

export type BgTaskStatus = BgJobStatus;

export { JOB_TASK_PREFIX } from "../../packages/keel/src/protocol.js";

/** running 之外都是终态；终态才写 `endTime`、才允许被清除。 */
export function isTerminalStatus(status: BgTaskStatus): boolean {
	return status !== "running";
}

/** 认不出的状态返回 null（读旧 metadata / 坏数据时按「不是任务」处理，不瞎猜）。 */
export function normalizeStatus(raw: unknown): BgTaskStatus | null {
	if (typeof raw !== "string") return null;
	switch (raw.trim().toLowerCase()) {
		case "running":
			return "running";
		case "completed":
		case "done":
			return "completed";
		case "failed":
		case "error":
			return "failed";
		case "killed":
		case "stopped":
			return "killed";
		default:
			return null;
	}
}

export interface BgTaskSpec {
	/** 整行命令，交给 shell 解释（与 bash 工具语义一致）。 */
	command: string;
	cwd: string;
	/** 展示名；缺省取命令首行。 */
	name?: string;
	/** 硬超时（秒）。0 / 缺省 = 不限；上限 `MAX_BACKGROUND_TIMEOUT_SEC`。 */
	timeoutSec?: number;
	/** 空闲看门狗（秒）。0 / 缺省 = 关闭。 */
	idleTimeoutSec?: number;
	/** 运行满 N 秒仍没结束就提醒一次（不杀进程）。0 / 缺省 = 关闭。 */
	progressNotifySec?: number;
	/** 归属标记（对话 id）：面板上用来区分是谁起的。 */
	origin?: string;
	/**
	 * 归属客户端（浏览器连接）。**只在共享注册表里筛选用**：面板按客户端列任务，
	 * 一个 dataDir 只有一份注册表，靠这个字段把“谁起的”隔开（旧实现是每客户端一个注册表）。
	 */
	clientId?: string;
}

export interface BgTaskSnapshot {
	id: string;
	name: string;
	command: string;
	status: BgTaskStatus;
	cwd: string;
	/** 输出文件绝对路径（`<dataDir>/bg-tasks/<id>.output`）。 */
	outputPath: string;
	/** 元数据文件绝对路径（`<dataDir>/bg-tasks/<id>.json`）。 */
	metadataPath: string;
	startTime: number;
	endTime?: number;
	exitCode?: number | null;
	signal?: string | null;
	pid?: number;
	origin?: string;
	/** 归属客户端（见 `BgTaskSpec.clientId`）。 */
	clientId?: string;
	/** 失败原因（起不来 / 超时 / 空闲 / 重启失联 / 进程退出码非 0 的补充说明）。 */
	error?: string;
	/** 运行中提醒是否已发过一次。 */
	notified: boolean;
	bytesWritten: number;
	timeoutSec: number;
}

export interface BgTaskRegistryOptions {
	/** 任务目录（默认 `<dataDir>/bg-tasks`）：metadata + output 都放这里。 */
	dir: () => string;
	/** 列表/状态变化时触发（面板据此刷快照）。 */
	onChange?: () => void;
	/** 终态（completed / failed / killed）时触发一次：投递通知的挂点（P1 接投递门）。 */
	onTerminal?: (task: BgTaskSnapshot, tail: string) => void;
	/** 运行中提醒（`progressNotifySec` 到期仍未结束）。 */
	onProgress?: (task: BgTaskSnapshot, tail: string) => void;
	/** 保留多少条终态任务（新的在前）；超出的最旧任务连 metadata 带输出一起删掉。 */
	maxRetained?: number;
	now?: () => number;
}
