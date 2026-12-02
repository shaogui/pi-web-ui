/**
 * Responsibility: 串行跑 `tests/e2e-ui` 下的旅程，逐条计时、单条超时、汇总断言数与退出码。
 * Invariants: 一条旅程一个进程（夹具自起服务与浏览器，互不串味）；单条超时与 Ctrl-C 都杀整个进程树，
 *   不留孤儿 server/Chrome；构建产物由调用方（`npm run build` / CI）负责，这里只做存在性闸门，不写 dist。
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { killTree } from "../lib/process-cleanup.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

const REQUIRED_ARTIFACTS = [
	["dist/server/index.js", join(repoRoot, "dist", "server", "index.js")],
	["web/dist/index.html", join(repoRoot, "web", "dist", "index.html")],
];

const args = process.argv.slice(2);
const filters = args.filter((a) => !a.startsWith("--"));
// 单条旅程的硬上限：卡死的旅程不许拖住整条流水线。CLI 优先，其次环境变量。
const timeoutArg = args.find((a) => a.startsWith("--timeout="));
const SPEC_TIMEOUT_MS =
	Number((timeoutArg ?? "").split("=")[1] || Number.NaN) > 0
		? Number((timeoutArg ?? "").split("=")[1]) * 1000
		: Number(process.env.KEEL_E2E_SPEC_TIMEOUT_MS ?? 300_000);

const specs = readdirSync(here)
	.filter((f) => /^\d{2}-.*\.mjs$/.test(f))
	.sort()
	.filter((f) => filters.length === 0 || filters.some((q) => f.includes(q)));

if (args.includes("--list")) {
	console.log(specs.join("\n"));
	process.exit(0);
}

if (specs.length === 0) {
	console.error("No matching specs in tests/e2e-ui/");
	process.exit(1);
}

const missing = REQUIRED_ARTIFACTS.filter(([, path]) => !existsSync(path)).map(([label]) => label);
if (missing.length) {
	console.error(`缺少构建产物：${missing.join("、")} —— 先跑 npm run build`);
	process.exit(1);
}

// 中断时必须收干净：每条旅程自己 spawn 了服务与浏览器，只杀直接子进程会把它们留在进程表里。
const liveChildren = new Set();
function killLiveChildren() {
	for (const child of liveChildren) {
		if (child.pid) killTree(child.pid);
	}
	liveChildren.clear();
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
	process.on(signal, () => {
		console.log(`\n✗ 收到 ${signal}：清掉正在跑的旅程进程树`);
		killLiveChildren();
		process.exit(130);
	});
}
process.on("exit", killLiveChildren);

function runSpecFile(file) {
	return new Promise((resolve) => {
		const started = Date.now();
		const child = spawn(process.execPath, [join(here, file)], {
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
		});
		if (child.pid) liveChildren.add(child);
		let output = "";
		let timedOut = false;
		const echo = (stream) => (chunk) => {
			const text = chunk.toString();
			output += text;
			stream.write(text);
		};
		child.stdout.on("data", echo(process.stdout));
		child.stderr.on("data", echo(process.stderr));
		const timer = setTimeout(() => {
			timedOut = true;
			if (child.pid) killTree(child.pid);
		}, SPEC_TIMEOUT_MS);
		child.on("close", (code) => {
			clearTimeout(timer);
			liveChildren.delete(child);
			resolve({ file, code: timedOut ? 124 : (code ?? 1), timedOut, ms: Date.now() - started, output });
		});
	});
}

/**
 * 断言数从各旅程自己那行 `[suite] passed=N failed=M` 里取；被看门狗杀掉的旅程还没打汇总，
 * 退化成数它已经打出来的 ✓ / ✗，否则超时时会谎报「0 断言」（漏掉已经跑过的那几条）。
 */
function tally(output) {
	let passed = 0;
	let failed = 0;
	let sawSummary = false;
	for (const m of output.matchAll(/passed=(\d+) failed=(\d+)/g)) {
		sawSummary = true;
		passed += Number(m[1]);
		failed += Number(m[2]);
	}
	if (!sawSummary) {
		for (const line of output.split("\n")) {
			if (/^\s+✓ /.test(line)) passed++;
			else if (/^\s+✗ /.test(line)) failed++;
		}
	}
	return { passed, failed, skipped: /^SKIP:/m.test(output) };
}

const results = [];
for (const spec of specs) {
	console.log(`\n▶ ${spec}`);
	const res = await runSpecFile(spec);
	results.push({ ...res, ...tally(res.output) });
}

const totalMs = results.reduce((sum, r) => sum + r.ms, 0);
const totalPassed = results.reduce((sum, r) => sum + r.passed, 0);
const totalFailed = results.reduce((sum, r) => sum + r.failed, 0);

console.log("\n=== UI E2E Summary ===");
for (const r of results) {
	const status = r.skipped ? "SKIP" : r.code === 0 ? "PASS" : r.timedOut ? "TIMEOUT" : "FAIL";
	const detail = r.skipped ? "Chrome 不可用" : `${r.passed} 断言 / ${r.failed} 失败, ${(r.ms / 1000).toFixed(1)}s`;
	console.log(`  ${status.padEnd(7)} ${r.file}  (${detail})`);
}
console.log(`  total: ${totalPassed} 断言通过, ${totalFailed} 失败, ${(totalMs / 1000).toFixed(1)}s`);

process.exit(results.every((r) => r.code === 0) ? 0 : 1);
