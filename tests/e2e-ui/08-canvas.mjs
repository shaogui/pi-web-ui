/**
 * Responsibility: 画布工作流视图的首屏 —— 顶栏入口可进、画布根节点渲染、可退回对话。
 * Invariants: 画布首帧要拉插件与图数据，冷启比普通视图慢，等待窗口给足（25s）。
 */
import { openBarItem, runSpec } from "./harness.mjs";

await runSpec("08-canvas", async ({ page, base, waitReady, check }) => {
	await page.goto(base);
	await waitReady();

	check("顶栏有画布入口", await openBarItem(page, "host:canvas"));
	const root = page.locator(".canvas-studio-root").first();
	await root.waitFor({ timeout: 25000 }).catch(() => {});
	check("画布视图可正常切换", (await root.count()) > 0);

	check("顶栏有回到对话的入口", await openBarItem(page, "host:chat"));
	await waitReady();
	check("回到对话后输入框可用", !(await page.locator(".inputbox textarea").isDisabled()));
});
