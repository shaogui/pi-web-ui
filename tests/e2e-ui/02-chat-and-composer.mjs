/**
 * Responsibility: 输入框的日常路径 —— 斜杠菜单、附件芯片、发一条消息、安静模式开关。
 * Invariants: 未选模型时发送按钮永远 disabled，所以「真发一轮」前必须先 pickModel。
 */
import { join } from "node:path";
import { openSettings, pickModel, runSpec } from "./harness.mjs";

await runSpec("02-chat-and-composer", async ({ page, base, workDir, waitReady, check }) => {
	await page.goto(base);
	await waitReady();
	const textarea = page.locator(".inputbox textarea");

	// 1. 输入 `/` 弹出斜杠菜单，且菜单里确有命令条目（只看菜单壳子等于没测）
	await textarea.fill("/");
	const menu = page.locator(".slash-menu").first();
	await menu.waitFor({ timeout: 5000 }).catch(() => {});
	check("输入 `/` 触发斜杠命令菜单", (await menu.count()) > 0);
	const itemCount = await page.locator(".slash-item").count();
	check("斜杠菜单列出命令条目", itemCount > 0, `count=${itemCount}`);
	await page.keyboard.press("Escape");
	await textarea.fill("");

	// 2. 通过文件选择框添加附件并验证附件芯片渲染与移除
	await page.locator('.inputbox input[type="file"]').first().setInputFiles(join(workDir, "sample.ts"));
	const chip = page.locator(".attach-chip").first();
	await chip.waitFor({ timeout: 5000 }).catch(() => {});
	check("上传本地文件后展示附件芯片", (await chip.count()) > 0);
	const removeBtn = page.locator(".attach-chip .attach-remove").first();
	check("附件芯片带移除按钮", (await removeBtn.count()) > 0);
	if (await removeBtn.count()) {
		await removeBtn.click();
		await page.waitForTimeout(200);
		check("点击移除后附件芯片消失", (await page.locator(".attach-chip").count()) === 0);
	}

	// 3. 选模型后发一条消息，用户气泡按原样渲染
	check("模型选择器可选中 FastFail", await pickModel(page));
	await textarea.fill("Hello from UI E2E");
	await textarea.press("Enter");
	const userMsg = page.locator(".msg-user").first();
	await userMsg.waitFor({ timeout: 15000 }).catch(() => {});
	check("发送消息后用户气泡正确渲染", ((await userMsg.innerText()) || "").includes("Hello from UI E2E"));

	// 4. 设置 → 显示：安静模式是纯前端偏好（localStorage），开关后应立刻出现样式选择
	check("可从顶栏打开设置并切到显示页签", await openSettings(page, "display"));
	const quietSwitch = page
		.locator(
			'.settings-modal .set-switch[aria-label="安静模式"], .settings-modal .set-row:has-text("安静模式") .set-switch',
		)
		.first();
	await quietSwitch.waitFor({ timeout: 10000 }).catch(() => {}); // 显示页签是懒加载的
	check("显示页签有安静模式开关", (await quietSwitch.count()) > 0);
	if (await quietSwitch.count()) {
		await quietSwitch.click();
		await page.waitForTimeout(200);
		const stored = await page.evaluate(() => localStorage.getItem("pi-web-ui:quiet-mode"));
		check("打开安静模式写入本地偏好", Boolean(stored && JSON.parse(stored).enabled === true), stored ?? "null");
		check("安静模式开启后出现样式选择", (await page.locator("#quiet-style").count()) > 0);
		await quietSwitch.click();
		await page.waitForTimeout(200);
	}
	await page.keyboard.press("Escape");
	await page.waitForTimeout(300);
	check("关闭设置后输入框仍可用", !(await textarea.isDisabled()));
});
