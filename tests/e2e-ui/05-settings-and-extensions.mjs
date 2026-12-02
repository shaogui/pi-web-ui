/**
 * Responsibility: 设置弹窗的骨架 —— 能打开、无 DSH 页签、每个页签点开都有高亮与正文、能按关键字过滤。
 * Invariants: 只断言「页签自身可用」，不校验各页签的内部业务（那属于各自模块的单测）。
 */
import { openSettings, runSpec } from "./harness.mjs";

await runSpec("05-settings-and-extensions", async ({ page, base, waitReady, check }) => {
	await page.goto(base);
	await waitReady();

	check("可从顶栏打开设置", await openSettings(page));
	const modal = page.locator(".settings-modal").first();
	await modal.waitFor({ timeout: 10000 }).catch(() => {});
	check("设置弹窗正常打开", (await modal.count()) > 0 && (await modal.isVisible()));
	if (!(await modal.count())) return;

	const railText = await page.locator(".settings-rail").first().innerText();
	check("设置导航中无 DSH 专属页签", !/\bDSH\b/i.test(railText), railText);

	const tabs = page.locator(".settings-tab");
	const tabCount = await tabs.count();
	check("设置页签数量正常（>= 8）", tabCount >= 8, `count=${tabCount}`);

	// 逐个点开：当前页签高亮 + 正文非空（只看「不崩」会漏掉渲染成空白的页签）
	const probeCount = Math.min(tabCount, 12);
	let ok = 0;
	const empty = [];
	for (let i = 0; i < probeCount; i++) {
		await tabs.nth(i).click();
		// 正文是懒加载 + 异步拉数据的，先等一帧；慢机器上再给一次机会
		let body = "";
		for (const wait of [120, 400]) {
			await page.waitForTimeout(wait);
			body = (
				await page
					.locator(".settings-modal .modal-body")
					.first()
					.innerText()
					.catch(() => "")
			).trim();
			if (body.length > 0) break;
		}
		const activeCount = await page.locator(".settings-tab.active").count();
		const label = (
			await tabs
				.nth(i)
				.innerText()
				.catch(() => "")
		).trim();
		if (activeCount === 1 && body.length > 0) ok++;
		else empty.push(`${label || i}(active=${activeCount},body=${body.length})`);
	}
	check("遍历设置页签时均高亮且正文非空", ok === probeCount, empty.join("; "));

	// 页签搜索：用第一个页签的真实标签做关键字，数量应当变少但不为空
	const search = page.locator(".settings-cmd-input").first();
	if (await search.count()) {
		const firstLabel = (
			await tabs
				.first()
				.locator(".settings-tab-label")
				.innerText()
				.catch(() => "")
		).trim();
		await search.fill(firstLabel);
		await page.waitForTimeout(200);
		const filtered = await page.locator(".settings-tab").count();
		check("页签搜索可按关键字过滤", filtered > 0 && filtered < tabCount, `filtered=${filtered} total=${tabCount}`);
		await search.fill("");
		await page.waitForTimeout(200);
	}

	// Esc 关闭（焦点在搜索框时第一次 Esc 只清空关键字，再按一次才关）
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	await page.waitForTimeout(300);
	check("关闭设置后弹窗消失", (await page.locator(".settings-modal").count()) === 0);
});
