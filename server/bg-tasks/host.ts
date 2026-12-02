/**
 * 后台任务模块的**宿主单例**：一个 dataDir 一份 `BgTaskRegistry`（与「一个数据目录一个内核」同口径）。
 *
 * 目录单源在这里：`<dataDir>/bg-tasks/`。所有任务文件（metadata + output）都落在这个目录，
 * 谁也不许另挑一个路径再写一遍 —— 换目录就是换宿主这一处。
 *
 * 生命周期：boot 时构造（顺带做重启对账，见 `registry.reconcile()`），shutdown 时 `dispose()`
 * 杀整棵进程树收场。`bash({ background: true })` 目前仍走旧 `JobRegistry`（先观察一轮），
 * 切换点就是调用方把 `new JobRegistry(...)` 换成 `CompatJobRegistry({ logDir: () => bgTasksDir(dataDir) })`
 * 或直接用这里的单例 —— 形状逐字兼容，其余代码一行不用改。
 */
import { join } from "node:path";
import { BgTaskRegistry } from "./registry.js";
import type { BgTaskRegistryOptions } from "./types.js";

/** 任务目录单源：`<dataDir>/bg-tasks`。 */
export function bgTasksDir(dataDir: string): string {
	return join(dataDir, "bg-tasks");
}

let current: BgTaskRegistry | undefined;

/**
 * 取（或建）本进程的后台任务注册表。重复调用返回同一份，并把新给的回调挂上（不覆盖没传的）。
 * 为什么必须只有一份：两份实例持有各自的子进程句柄，停止与清理会互相看不见对方；
 * 更要命的是构造期会对同一目录做重启对账，后一份会把前一份运行中的任务判成 failed。
 */
export function backgroundTaskHost(
	dataDir: string,
	hooks: Pick<BgTaskRegistryOptions, "onChange" | "onTerminal" | "onProgress"> = {},
): BgTaskRegistry {
	if (current) {
		current.setHooks(hooks);
		return current;
	}
	current = new BgTaskRegistry({ dir: () => bgTasksDir(dataDir), ...hooks });
	return current;
}

/** 已经建过的实例（没建过返回 undefined：不顺手造一个）。 */
export function currentBackgroundTaskHost(): BgTaskRegistry | undefined {
	return current;
}

/** 退出前收场：杀整棵进程树，之后单例失效。 */
export async function disposeBackgroundTaskHost(): Promise<void> {
	const instance = current;
	current = undefined;
	await instance?.dispose();
}

/** 仅供测试：把单例清掉（不 dispose，测试自带的临时目录随用例删除）。 */
export function resetBackgroundTaskHostForTests(): void {
	current = undefined;
}
