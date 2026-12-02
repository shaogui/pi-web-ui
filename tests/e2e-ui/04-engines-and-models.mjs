/**
 * Responsibility: 引擎与模型两条选择器 —— 引擎全集（含 DSH 已退役）、当前引擎有选中态、模型可选。
 * Invariants: 引擎清单是异步拉的，菜单刚弹出时各行文本还是空的；断言前必须等它填满。
 *   不切到「未安装」的引擎做主断言：装没装取决于本机 CLI，属于夹具端口径的事。
 */
import { pickModel, runSpec } from "./harness.mjs";

const engineRow = (page, badge) => page.locator(`.engine-picker-item:has(.engine-badge:text-is("${badge}"))`).first();

await runSpec("04-engines-and-models", async ({ page, base, waitReady, check }) => {
	await page.goto(base);
	await waitReady();

	const engineBtn = page.locator(".engine-picker-btn").first();
	await engineBtn.waitFor({ timeout: 10000 });
	await engineBtn.click();
	await page.locator(".engine-picker-menu").first().waitFor({ timeout: 10000 });
	await page.locator(".engine-picker-item .engine-badge").first().waitFor({ timeout: 10000 });

	const joined = (await page.locator(".engine-picker-item").allInnerTexts()).join("\n");
	check("引擎列表包含 Pi", /\bPI\b/.test(joined), joined);
	check("引擎列表包含 Claude Code", /\bCLAUDE\b/.test(joined), joined);
	check("引擎列表包含 Codex", /\bCODEX\b/.test(joined), joined);
	check("引擎列表不再包含 DSH", !/DSH/i.test(joined), joined);
	check("当前引擎在列表里有选中态", (await page.locator(".engine-picker-item .engine-picker-check").count()) === 1);
	check("Pi 行可定位（徽标是唯一稳定身份）", (await engineRow(page, "PI").count()) > 0);

	// 选回当前引擎：菜单关掉、顶栏徽标不变（不依赖本机装没装别的引擎）
	await engineRow(page, "PI").click();
	await page.waitForTimeout(600);
	check("选中引擎后菜单关闭", (await page.locator(".engine-picker-menu").count()) === 0);
	check("顶栏徽标仍是 PI", /^PI$/i.test(((await engineBtn.innerText().catch(() => "")) || "").trim()));

	check("模型选择器可选中 FastFail", await pickModel(page));
	check("Pi 引擎下不渲染 DSH 预设条", (await page.locator(".dsh-presetbar").count()) === 0);
});
