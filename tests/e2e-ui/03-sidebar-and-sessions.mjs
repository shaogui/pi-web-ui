/**
 * Responsibility: 左栏对话行进出的整条因果链 —— 新建对话 → 首条消息生成行 → 全局搜索命中 → 刷新仍在。
 * Invariants: 行的归属与标题由 `packages/keel/src/conversation-rows.ts` + 服务端投影决定，
 *   这里只断言用户能看见的结果，不碰内部键。
 */
import { pickModel, runSpec } from "./harness.mjs";

const MARKER = "sidebar marker";

await runSpec("03-sidebar-and-sessions", async ({ page, base, waitReady, check }) => {
	await page.goto(base);
	await waitReady();

	check("左侧栏已渲染", await page.locator(".lp-panel").first().isVisible());

	// 1. 新建对话：输入框仍可用（新建不能把会话切丢）
	const newChatBtn = page.locator(".lp-new-chat-primary").first();
	check("新建对话按钮存在", (await newChatBtn.count()) > 0);
	if (await newChatBtn.count()) {
		await newChatBtn.click();
		await waitReady();
		check("点击新建对话后输入框仍保持可用", !(await page.locator(".inputbox textarea").isDisabled()));
	}

	// 2. 发一条消息：用户气泡 + 左栏出现该对话行（标题取自首条消息）
	check("模型选择器可选中 FastFail", await pickModel(page));
	const textarea = page.locator(".inputbox textarea");
	await textarea.fill(MARKER);
	await textarea.press("Enter");
	await page
		.locator(".msg-user")
		.first()
		.waitFor({ timeout: 15000 })
		.catch(() => {});
	check("发送后消息气泡渲染", (await page.locator(".msg-user").count()) > 0);

	const row = page.locator(".lp-row[data-session-key]").first();
	await row.waitFor({ timeout: 10000 }).catch(() => {});
	check("发送后左栏出现该对话行", (await row.count()) > 0);
	const rowTitle = await page
		.locator(".lp-row[data-session-key] .conv-title-text")
		.first()
		.innerText()
		.catch(() => "");
	check("对话行标题取自首条消息", rowTitle.includes(MARKER), rowTitle);

	// 3. Ctrl+K 全局搜索能搜到这条对话
	await page.keyboard.press("Control+k");
	const searchInput = page.locator(".gs-modal input").first();
	await searchInput.waitFor({ timeout: 5000 }).catch(() => {});
	check("全局搜索弹窗可正常打开", (await searchInput.count()) > 0);
	if (await searchInput.count()) {
		await searchInput.fill(MARKER);
		await page.waitForTimeout(1500);
		const hits = await page.locator(".gs-item").count();
		check("全局搜索命中该对话", hits > 0, `hits=${hits}`);
		await page.keyboard.press("Escape");
		await page.waitForTimeout(200);
	}

	// 4. 刷新后对话内容与会话行都还在（服务端持久化 + 启动恢复）
	// 转录是重连后异步拉的：等首条消息落地再断言，别把“还没拉到”当成“没持久化”
	await page.reload();
	await waitReady();
	const restored = page.locator(".msg-user").first();
	await restored.waitFor({ timeout: 15000 }).catch(() => {});
	check("刷新后消息仍在消息列表", (await restored.count()) > 0);
	check("刷新后左栏仍有该对话行", (await page.locator(".lp-row[data-session-key]").count()) > 0);
});
