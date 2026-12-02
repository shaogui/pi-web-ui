/**
 * Responsibility: 左栏「智能体」区与设备中心两个入口能进、能渲染、能回到对话。
 * Invariants: 顶栏条目会随视图重排，切走之后的点击点不可靠，所以「回到对话」一律走 `host:chat`。
 */
import { openBarItem, runSpec } from "./harness.mjs";

await runSpec("07-bots-and-devices", async ({ page, base, waitReady, check }) => {
	await page.goto(base);
	await waitReady();

	// 1. 左栏智能体区：分区在、加号能弹出新建菜单
	check("侧栏 Bot 分区存在", (await page.locator(".lp-bots-section").count()) > 0);
	const createBtn = page.locator(".lp-bots-create-wrap .lp-bots-import").first();
	check("智能体区有新建入口", (await createBtn.count()) > 0);
	if (await createBtn.count()) {
		await createBtn.click();
		const menu = page.locator(".lp-bots-create-menu").first();
		await menu.waitFor({ timeout: 5000 }).catch(() => {});
		check("新建菜单列出创建方式", (await page.locator(".lp-bots-create-menu [role='menuitem']").count()) > 0);
		await page.keyboard.press("Escape");
		await createBtn.click().catch(() => {});
	}

	// 2. 设备中心：顶栏入口 → 页面渲染
	check("顶栏有设备中心入口", await openBarItem(page, "host:device-center"));
	const dcPage = page.locator(".dc-page").first();
	await dcPage.waitFor({ timeout: 15000 }).catch(() => {});
	check("设备中心页面可正常打开", (await dcPage.count()) > 0);

	// 3. 回到对话视图，输入框仍可用（切视图不能把会话弄丢）
	check("顶栏有回到对话的入口", await openBarItem(page, "host:chat"));
	await waitReady();
	check("回到对话后输入框可用", !(await page.locator(".inputbox textarea").isDisabled()));
});
