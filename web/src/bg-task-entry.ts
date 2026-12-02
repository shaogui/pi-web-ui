// 后台任务条目的**单源形状**（对话视角）：聊天里的完成通知卡、底栏/任务面板都读这一份。
// 只放数据与纯判定，不碰 React、不碰 DOM —— 解析在 `bg-task-notification`，派生在 `bg-task-registry`。
import type { BgTaskStatus } from "./bg-task-list";

export interface BgTaskEntry {
	/** 插件任务 id（`bg_run` 回执里那个，如 `b1a2b3c4`）。 */
	id: string;
	/**
	 * 面板回传用的 token（`job:<id>`）。**只有 job 行有** —— 它就是能否主动停止的判据：
	 * 拿不到就别显示停止键（老插件条目停不了，硬送一个 token 只会换来一条“不存在”）。
	 */
	taskId?: string;
	/** 任务名（插件 `name`，缺省时由调用方回退到 id/命令）。 */
	name: string;
	status: BgTaskStatus;
	/** 输出文件绝对路径（插件写在 `.pi/tasks` 下）。 */
	outputPath: string;
	command?: string;
	exitCode?: number;
	error?: string;
	/** 进程 id（job 行带；插件快照没有）。 */
	pid?: number;
	/** 终态通知里的 `<summary>`（模型看的原文，界面只在展开时显示）。 */
	summary?: string;
	/** 终态通知里的 `<guidance>`（同上）。 */
	guidance?: string;
	startedAt?: number;
	endedAt?: number;
}

/** running 之外都是终态；终态才允许被「清除」。 */
export function isTerminalBgStatus(status: BgTaskStatus): boolean {
	return status !== "running";
}

export type BgTaskStatusKey =
	"bgTaskStatusRunning" | "bgTaskStatusCompleted" | "bgTaskStatusFailed" | "bgTaskStatusKilled";

/** 状态 → i18n key（聊天卡片与任务面板共用，避免两处各写一份映射）。 */
export function bgTaskStatusKey(status: BgTaskStatus): BgTaskStatusKey {
	switch (status) {
		case "running":
			return "bgTaskStatusRunning";
		case "completed":
			return "bgTaskStatusCompleted";
		case "failed":
			return "bgTaskStatusFailed";
		case "killed":
			return "bgTaskStatusKilled";
	}
}

/** 状态 → 状态点 class（与聊天里 `.bgc-dot` 同一套颜色语义）。 */
export function bgTaskStatusDotClass(status: BgTaskStatus): string {
	switch (status) {
		case "running":
			return "bgc-dot run";
		case "completed":
			return "bgc-dot ok";
		case "failed":
			return "bgc-dot err";
		case "killed":
			return "bgc-dot stop";
	}
}
