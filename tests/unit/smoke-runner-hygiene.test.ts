import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { looksLikeTestProcess } from "../lib/process-cleanup.mjs";

const repoRoot = join(import.meta.dirname, "..", "..");
const read = (rel: string): string => readFileSync(join(repoRoot, rel), "utf8");

/**
 * E2E 跑器的进程卫生守卫。
 *
 * 历史教训（两次都真的踩过）：用例 spawn 的 server 没被收干净，下一轮在同一端口撞上「上轮残留的
 * 旧构建」，`waitForPort` 认为服务已就绪，于是拿旧产物跑出假绿/假红 —— 改了代码却一直连到旧 server。
 * 修在跑器一处（每条旅程各自起服务，237 个老用例不用各写一遍 `freePort`），所以这里守住那几行不能掉。
 *
 * 守的是**现役**跑器 `tests/e2e-ui/run.mjs`：老套件（`tests/run-smoke.mjs` + `tests/*-test.mjs`）已退役，
 * 再守它就只是白跑一遍断言。
 */
describe("E2E 跑器的进程卫生", () => {
	it("中断（Ctrl-C / SIGTERM）时杀整棵进程树", () => {
		const src = read("tests/e2e-ui/run.mjs");
		expect(src).toContain('from "../lib/process-cleanup.mjs"');
		for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) expect(src).toContain(`"${signal}"`);
		expect(src).toContain("killLiveChildren()");
		// 只杀直接子进程不够：旅程自己还起了 server 与浏览器，必须按树杀
		expect(src).toContain("killTree(child.pid)");
		// 跑完要从在跑集合里摘掉，否则 exit 时会对已退出的 pid 再杀一次（Windows 上会撞 PID 复用）
		expect(src).toContain("liveChildren.delete(child)");
	});

	it("单条旅程卡死时有看门狗（可调，不会是无限等）", () => {
		const src = read("tests/e2e-ui/run.mjs");
		expect(src).toContain("--timeout=");
		expect(src).toContain("SPEC_TIMEOUT_MS");
		expect(src).toContain("killTree(child.pid);");
	});

	it("跑器本身不构建、也不引用旧套件", () => {
		const src = read("tests/e2e-ui/run.mjs");
		// 只做产物存在性闸门：并行下自己重建 dist 会把别的旅程正在起的 server 换成半成品
		expect(src).not.toContain("execSync(");
		expect(src).toContain("先跑 npm run build"); // 缺产物给的是人话指引
		expect(src).not.toContain("run-smoke");
		expect(read("package.json")).not.toContain("run-smoke");
	});

	it("留了一条手工清场命令（默认 dry-run）", () => {
		const src = read("scripts/kill-test-servers.mjs");
		expect(src).toContain("sweepTestResidue");
		expect(src).toContain("--kill");
		expect(src).toContain("dry-run");
	});
});

describe("残留判定只认仓库里的测试进程", () => {
	it("仓库里的用例脚本 / 产物入口算残留", () => {
		expect(looksLikeTestProcess("node D:/pi-web-ui/tests/running-list-test.mjs 8918")).toBe(true);
		expect(looksLikeTestProcess("node D:/pi-web-ui/tests/run-smoke.mjs")).toBe(true);
		// 旧套件已搬到仓外 `tests-legacy`，在那边手工跑留下的进程也同样要能扫到
		expect(looksLikeTestProcess("node D:/pi-web-ui-local/tests-legacy/freeze-test.mjs")).toBe(true);
		expect(looksLikeTestProcess("node D:/pi-web-ui/tests/e2e-ui/07-bots-and-devices.mjs")).toBe(true);
		expect(looksLikeTestProcess('node "D:\\pi-web-ui\\dist\\server\\index.js"')).toBe(true);
	});

	it("夹具（被 import、从不作为进程起）不算", () => {
		expect(looksLikeTestProcess("node D:/pi-web-ui/tests/e2e-ui/harness.mjs")).toBe(false);
	});

	it("全局安装的 pi-web-ui 服务不算（那是常驻的正式进程）", () => {
		expect(
			looksLikeTestProcess(
				"C:/Users/c/AppData/Roaming/fnm/node-versions/v26.13.1/node_modules/pi-web-ui/dist/server/index.js",
			),
		).toBe(false);
	});

	it("无关的 node 进程不算", () => {
		expect(looksLikeTestProcess("node scripts/lan-dns.mjs --domain player.home")).toBe(false);
		expect(looksLikeTestProcess("node -e setInterval(()=>{},1000)")).toBe(false);
		expect(looksLikeTestProcess("")).toBe(false);
	});
});
