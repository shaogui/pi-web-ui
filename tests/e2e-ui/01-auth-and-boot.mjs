/**
 * Responsibility: 未登录 → 口令登录 → 主界面就绪的整条链路（含 Cookie 续期与表单形态红线）。
 * Invariants: 登录表单必须是原生 POST /__pi/auth（禁 JS 拼 `?token=`），失败不放行。
 */
import { runSpec } from "./harness.mjs";

const TOKEN = "e2e-ui-secret-token";

await runSpec("01-auth-and-boot", { token: TOKEN }, async ({ page, base, waitReady, check }) => {
	// 1. 未登录访问返回 401 且展示原生 POST /__pi/auth 表单
	const res = await page.goto(base);
	check("未登录访问首页返回 401", res?.status() === 401, String(res?.status()));
	await page.locator("#token-input").waitFor({ timeout: 10000 });
	const formMeta = await page.evaluate(() => {
		const form = document.getElementById("auth-form");
		const token = document.getElementById("token-input");
		return {
			method: form?.getAttribute("method")?.toUpperCase(),
			action: form?.getAttribute("action"),
			type: token?.getAttribute("type"),
		};
	});
	check("登录表单采用 POST /__pi/auth 原生提交", formMeta.method === "POST" && formMeta.action === "/__pi/auth");
	check("口令输入框为 password 类型", formMeta.type === "password");

	// 2. 提交错误口令后仍停留在登录页
	await page.fill("#token-input", "wrong-token");
	await Promise.all([page.waitForNavigation(), page.click('#auth-form button[type="submit"]')]);
	check("错误口令不会放行进入主界面", (await page.locator("#token-input").count()) > 0);

	// 3. 提交正确口令后跳转主界面、URL 不带 token、且输入框就绪
	await page.fill("#token-input", TOKEN);
	await Promise.all([page.waitForNavigation(), page.click('#auth-form button[type="submit"]')]);
	await waitReady();
	check("登录后 URL 不暴露 ?token=", !page.url().includes("token="), page.url());
	check("主界面输入框已连接就绪", !(await page.locator(".inputbox textarea").isDisabled()));

	// 4. 刷新页面仍保持登录态（HttpOnly Cookie 生效）
	await page.reload();
	await waitReady();
	check("刷新页面后 Cookie 保持登录态", !(await page.locator(".inputbox textarea").isDisabled()));
});
