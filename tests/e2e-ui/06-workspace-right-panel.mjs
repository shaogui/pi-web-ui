/**
 * Responsibility: 右侧工作区三件套 —— 文件树预览、SCM 改动、内置终端真跑一条命令。
 * Invariants: 每条断言都要摸到「数据真的到了界面」：预览看正文、SCM 看文件名、终端看回显，
 *   只看容器存在会被「空面板」蒙混过去。
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { openBarItem, runSpec } from "./harness.mjs";

await runSpec(
	"06-workspace-right-panel",
	{ initGit: true },
	async ({ page, base, workDir, gitReady, waitReady, check }) => {
		await page.goto(base);
		await waitReady();
		check("夹具准备了 git 工作区", gitReady, "git init/commit 失败");

		// 1. 右侧文件树列出工作区文件，点开文件看预览正文
		const sampleRow = page.locator(".panel-right .file-item.file").filter({ hasText: "sample.ts" }).first();
		await sampleRow.waitFor({ timeout: 15000 }).catch(() => {});
		check("右侧文件树列出工作区文件", (await sampleRow.count()) > 0);

		if (await sampleRow.count()) {
			await sampleRow.locator(".file-name").first().click();
			const overlay = page.locator(".fp-overlay").first();
			await overlay.waitFor({ timeout: 10000 }).catch(() => {});
			check("点击文件树文件打开预览", (await overlay.count()) > 0);
			if (await overlay.count()) {
				check("预览标题为所点文件", (await page.locator(".fp-name").first().innerText()) === "sample.ts");
				const code = await page
					.locator(".fp-code-text")
					.first()
					.innerText()
					.catch(() => "");
				check("预览展示文件正文", code.includes("42"), code.slice(0, 80));
				await page.locator(".fp-close").first().click();
				await overlay.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
			}
		}

		// 2. 改一个已跟踪文件，Git 面板应当列出它（图标标签只带 title，没有文本）
		writeFileSync(join(workDir, "sample.ts"), "export const answer = 43;\n", "utf8");
		const gitTab = page.locator('.panel-right .slot-tab[title*="Git"]').first();
		check("右栏存在 Git 标签", (await gitTab.count()) > 0);
		if (await gitTab.count()) {
			await gitTab.click();
			const changed = page.locator(".scm-view .scm-file").filter({ hasText: "sample.ts" }).first();
			await changed.waitFor({ timeout: 15000 }).catch(() => {});
			const scmText = await page
				.locator(".scm-view")
				.first()
				.innerText()
				.catch(() => "");
			check("SCM 列出被改动的文件", (await changed.count()) > 0, scmText.slice(0, 200));
		}

		// 3. 内置终端：真敲一条命令，命令回显与输出各出现一次才算跑通
		const hasTermEntry = await openBarItem(page, "host:terminal");
		check("顶栏有终端入口", hasTermEntry);
		if (hasTermEntry) {
			const xterm = page.locator(".xterm").first();
			await xterm.waitFor({ timeout: 15000 }).catch(() => {});
			check("内置终端面板可正常打开", (await xterm.count()) > 0);
			if (await xterm.count()) {
				const screenText = async () =>
					(await page
						.locator(".xterm-rows")
						.first()
						.innerText()
						.catch(() => "")) || "";
				// 等 shell 打出提示符再敲：抢在 PTY 就绪前输入会被丢掉（CI 上冷启更慢）
				for (let i = 0; i < 30 && !(await screenText()).trim(); i++) await page.waitForTimeout(500);
				await xterm.click();
				await page.keyboard.type("echo e2e-terminal-marker", { delay: 20 });
				await page.keyboard.press("Enter");
				// 命令回显 + 输出各一次才算真跑过（只有回显 = 命令没被执行）
				let seen = 0;
				for (let i = 0; i < 20; i++) {
					seen = (await screenText()).split("e2e-terminal-marker").length - 1;
					if (seen >= 2) break;
					await page.waitForTimeout(500);
				}
				check("终端执行命令并回显输出", seen >= 2, `occurrences=${seen}`);
			}
		}
	},
);
