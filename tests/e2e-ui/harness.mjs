/**
 * Responsibility: UI E2E 旅程的唯一夹具 —— 起隔离服务 + 无头 Chromium，统一断言、退出码与失败现场。
 * Invariants: 每个旅程独占端口与 data-dir，结束自清理（`KEEL_E2E_KEEP=1` 保留现场）；
 *   构建产物由 `npm run build` / CI 负责，这里只做存在性闸门，绝不自己写 dist；
 *   Chrome 缺失返回 `skipped` 而不是红。
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { CHROME_PATH } from "../lib/chrome.mjs";
import { freePort, portUp } from "../lib/port-utils.mjs";
import { killTree } from "../lib/process-cleanup.mjs";

export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

const SERVER_ENTRY = join(REPO_ROOT, "dist", "server", "index.js");
const WEB_ENTRY = join(REPO_ROOT, "web", "dist", "index.html");

export async function pickFreePort() {
	for (let i = 0; i < 40; i++) {
		const port = 8900 + Math.floor(Math.random() * 900);
		if (!(await portUp(port, "127.0.0.1", 150))) return port;
	}
	throw new Error("No free port >= 8900 found");
}

/** 缺产物就直说缺什么：拿旧构建跑出来的红绿都不算数。 */
function assertBuilt() {
	const missing = [
		[SERVER_ENTRY, "dist/server/index.js"],
		[WEB_ENTRY, "web/dist/index.html"],
	]
		.filter(([path]) => !existsSync(path))
		.map(([, label]) => label);
	if (missing.length) throw new Error(`缺少构建产物：${missing.join("、")} —— 先跑 npm run build`);
}

/**
 * 启动一个隔离的 keel 服务实例与无头 Chromium 页面，供基于真实界面操作的 E2E 旅程复用。
 * @param {{ token?: string, initGit?: boolean, headless?: boolean, viewport?: object, env?: object }} options
 */
export async function startUiSession(options = {}) {
	if (!CHROME_PATH) {
		return { skipped: true, reason: "Chrome/Chromium unavailable" };
	}
	assertBuilt();

	const port = await pickFreePort();
	const base = `http://127.0.0.1:${port}`;
	const rootDir = mkdtempSync(join(tmpdir(), "keel-e2e-ui-"));
	const workDir = join(rootDir, "work");
	const dataDir = join(rootDir, "data");
	const agentDir = join(rootDir, "agent");
	const artifactDir = join(rootDir, "artifacts");
	mkdirSync(workDir, { recursive: true });
	mkdirSync(dataDir, { recursive: true });
	mkdirSync(agentDir, { recursive: true });

	// 预置最小工作区文件与 git 仓库（供文件树、预览与 SCM 测试使用）
	writeFileSync(join(workDir, "README.md"), "# E2E Workspace\n\nHello UI test.\n", "utf8");
	writeFileSync(join(workDir, "sample.ts"), "export const answer = 42;\n", "utf8");
	let gitReady = false;
	if (options.initGit) {
		try {
			execFileSync("git", ["init"], { cwd: workDir, stdio: "ignore" });
			execFileSync("git", ["config", "user.email", "e2e@example.com"], { cwd: workDir, stdio: "ignore" });
			execFileSync("git", ["config", "user.name", "E2E"], { cwd: workDir, stdio: "ignore" });
			execFileSync("git", ["add", "README.md"], { cwd: workDir, stdio: "ignore" });
			execFileSync("git", ["commit", "-m", "init"], { cwd: workDir, stdio: "ignore" });
			gitReady = true;
		} catch {}
	}

	// 预置 offline/dummy 模型，避免外网请求卡死 UI
	writeFileSync(join(agentDir, "auth.json"), JSON.stringify({ fastfail: { type: "api_key", key: "dummy" } }));
	writeFileSync(
		join(agentDir, "models.json"),
		JSON.stringify({
			providers: {
				fastfail: {
					api: "openai-completions",
					baseUrl: "http://127.0.0.1:1",
					apiKey: "dummy",
					models: [{ id: "fastfail-1", name: "FastFail" }],
				},
			},
		}),
	);

	const logPath = join(dataDir, "server.log");
	const logFd = openSync(logPath, "a");
	const env = {
		...process.env,
		KEEL_HOST: "127.0.0.1",
		KEEL_PORT: String(port),
		KEEL_DATA_DIR: dataDir,
		PI_CODING_AGENT_DIR: agentDir,
		KEEL_PLUGIN_CATALOG_URL: "off",
		KEEL_SDK: "bundled",
		KEEL_LOCALE: "zh",
		...(options.token ? { KEEL_TOKEN: options.token } : {}),
		...options.env,
	};

	// 工作区只认 --cwd / 上次打开的项目（服务端不再读 KEEL_CWD），不传就落在「请先打开一个项目」闸门上
	const server = spawn(process.execPath, [SERVER_ENTRY, "--cwd", workDir], {
		cwd: REPO_ROOT,
		env,
		stdio: ["ignore", logFd, logFd],
		windowsHide: true,
	});

	let healthy = false;
	for (let i = 0; i < 100; i++) {
		try {
			const res = await fetch(`${base}/api/health`);
			if (res.ok) {
				healthy = true;
				break;
			}
		} catch {}
		await sleep(200);
	}
	if (!healthy) {
		if (server.pid) killTree(server.pid);
		freePort(port);
		throw new Error(`Server failed to start on ${base} (see ${logPath})`);
	}

	const browser = await chromium.launch({
		executablePath: CHROME_PATH,
		headless: options.headless !== false,
	});
	const context = await browser.newContext({ viewport: options.viewport ?? { width: 1280, height: 900 } });
	const page = await context.newPage();

	const pageErrors = [];
	const consoleErrors = [];
	page.on("pageerror", (err) => pageErrors.push(String(err)));
	page.on("console", (msg) => {
		if (msg.type() === "error") consoleErrors.push(msg.text());
	});

	// 只认「看得见且没禁用」的那一个：切走视图后另一个视图的输入框仍留在 DOM 里，
	// `waitForSelector` 会抓到先出现的隐藏节点然后一直等下去。
	const waitReady = async () => {
		await page.locator(".inputbox textarea:visible").first().waitFor({ timeout: 20000 });
		await page.waitForFunction(
			() => {
				const list = Array.from(document.querySelectorAll(".inputbox textarea"));
				const visible = list.find((el) => el.getClientRects().length > 0);
				return Boolean(visible) && !visible.disabled;
			},
			{ timeout: 20000 },
		);
		await sleep(250);
	};

	const screenshot = async (name = "shot") => {
		mkdirSync(artifactDir, { recursive: true });
		const path = join(artifactDir, `${name}.png`);
		await page.screenshot({ path });
		return path;
	};

	// 失败现场只在「已经落地到磁盘却不保留」时才等于没留：收尾见到这个标志就跳过目录清理。
	let keepArtifacts = false;

	/** 失败现场：截图 + 页面/控制台错误 + 服务端日志尾巴，CI 上只靠这几行排障。 */
	const dumpDiagnostics = async () => {
		try {
			keepArtifacts = true;
			mkdirSync(artifactDir, { recursive: true });
			await page.screenshot({ path: join(artifactDir, "failure.png") }).catch(() => {});
			let serverTail = "";
			try {
				serverTail = readFileSync(logPath, "utf8").split("\n").slice(-40).join("\n");
			} catch {}
			writeFileSync(
				join(artifactDir, "diagnostics.txt"),
				[
					`url: ${page.url()}`,
					`pageErrors: ${JSON.stringify(pageErrors, null, 2)}`,
					`consoleErrors: ${JSON.stringify(consoleErrors.slice(0, 20), null, 2)}`,
					`server log tail (${logPath}):`,
					serverTail,
				].join("\n"),
				"utf8",
			);
			console.error(`[diag] 失败现场：${artifactDir}`);
		} catch {}
	};

	const cleanup = async () => {
		try {
			await context.close();
		} catch {}
		try {
			await browser.close();
		} catch {}
		if (server.pid) killTree(server.pid);
		freePort(port);
		if (keepArtifacts || process.env.KEEL_E2E_KEEP === "1") {
			console.log(`[keep] ${rootDir}`);
			return;
		}
		try {
			rmSync(rootDir, { recursive: true, force: true });
		} catch {}
	};

	return {
		skipped: false,
		port,
		base,
		rootDir,
		workDir,
		dataDir,
		agentDir,
		artifactDir,
		serverLogPath: logPath,
		gitReady,
		browser,
		context,
		page,
		pageErrors,
		consoleErrors,
		waitReady,
		screenshot,
		dumpDiagnostics,
		cleanup,
	};
}

/** 选一个模型：未选模型时发送按钮永远 disabled，任何「真发一轮」的旅程都得先走这里。 */
export async function pickModel(page, name = "FastFail") {
	const chip = page.locator(".chip-model").first();
	if (!(await chip.count())) return false;
	await chip.click();
	// 模型清单是异步拉的，菜单刚弹出时可能还是空的，等一会儿再找行
	const row = page.locator(".dd-menu-model .dd-item").filter({ hasText: name }).first();
	await row.waitFor({ timeout: 8000 }).catch(() => {});
	if (!(await row.count())) {
		await page.keyboard.press("Escape");
		return false;
	}
	await row.click();
	await page.waitForTimeout(300);
	return ((await chip.innerText()) || "").includes(name);
}

/**
 * 顶栏条目会随会话状态在「顶栏内联」与「⋯ 溢出菜单」之间搬家，两种位置都试一遍。
 * 定位一律用 `data-bar-item`（条目自己渲染的稳定身份）：`data-ui-id` 是拖拽层按下标事后贴的，
 * 切视图后旧属性牌会留在被复用的 DOM 节点上，按它点会点到别的按钮。
 */
export async function openBarItem(page, id) {
	const direct = page.locator(`[data-bar-item="${id}"]:visible`).first();
	if (await direct.count()) {
		await direct.click();
		return true;
	}
	const more = page.locator(".plugin-topbar-more > button").first();
	if (!(await more.count())) return false;
	await more.click();
	await page.waitForTimeout(300);
	const inMenu = page.locator(`.plugin-topbar-menu [data-bar-item="${id}"]:visible`).first();
	if (!(await inMenu.count())) {
		await page.keyboard.press("Escape");
		return false;
	}
	await inMenu.click();
	return true;
}

/** 设置弹窗的唯一入口：顶栏 `host:settings` → `.settings-modal`，需要时直接切到某个页签。 */
export async function openSettings(page, tabId) {
	if (!(await openBarItem(page, "host:settings"))) return false;
	const modal = page.locator(".settings-modal").first();
	await modal.waitFor({ timeout: 10000 }).catch(() => {});
	if (!(await modal.count())) return false;
	if (tabId) {
		const tab = page.locator(`.settings-tab[data-tab="${tabId}"]`).first();
		if (!(await tab.count())) return false;
		await tab.click();
		await page.waitForTimeout(200);
	}
	return true;
}

/** 收尾统一断言：每个旅程都该以「没有未捕获的页面异常」落地，别在 spec 里各写一遍。 */
export function checkNoPageErrors(session, check, label = "全程无 pageerror") {
	check(label, session.pageErrors.length === 0, session.pageErrors.join(" | "));
}

export function createRunner(suiteName) {
	let passed = 0;
	let failed = 0;
	const check = (name, ok, extra = "") => {
		if (ok) {
			passed++;
			console.log(`  ✓ ${name}`);
		} else {
			failed++;
			console.error(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
		}
	};
	const counts = () => ({ passed, failed });
	const summary = () => {
		console.log(`[${suiteName}] passed=${passed} failed=${failed}`);
		return failed === 0;
	};
	return { check, counts, summary };
}

/**
 * 一条旅程的骨架：起夹具 → 跑断言 → 收尾（无 pageerror 断言 + 失败现场 + 清理）→ 退出码。
 * spec 里只留被测行为本身；异常不会漏掉 cleanup（旧写法靠手抄 finally，抄漏就漏进程）。
 */
export async function runSpec(suiteName, optionsOrBody, maybeBody) {
	const options = typeof optionsOrBody === "function" ? {} : (optionsOrBody ?? {});
	const body = typeof optionsOrBody === "function" ? optionsOrBody : maybeBody;
	const runner = createRunner(suiteName);

	let session;
	try {
		session = await startUiSession(options);
	} catch (err) {
		runner.check("夹具启动成功", false, err?.message ?? String(err));
		process.exitCode = runner.summary() ? 0 : 1;
		return;
	}
	if (session.skipped) {
		console.log(`SKIP: ${session.reason}`);
		process.exitCode = 0;
		return;
	}

	try {
		await body({ ...session, check: runner.check, runner });
	} catch (err) {
		const firstLine = String(err?.stack ?? err)
			.split("\n")
			.slice(0, 4)
			.join(" | ");
		runner.check("旅程未抛出异常", false, firstLine);
	} finally {
		checkNoPageErrors(session, runner.check);
		if (runner.counts().failed > 0) await session.dumpDiagnostics();
		await session.cleanup();
	}

	process.exitCode = runner.summary() ? 0 : 1;
}
