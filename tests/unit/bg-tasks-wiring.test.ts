/**
 * 后台任务模块（`server/bg-tasks/`）的接线守卫。
 *
 * 这个模块是从 `pi-background-tasks` 搬进来的壳机件，最容易腐化的不是逻辑而是**接线**：
 * 目录被谁写一遍、宿主单例被建两次、迁移壳悄悄消失、或者有人又把 metadata 手写一遍 JSON。
 * 这里用源码扫描把这些钉住：
 *
 * 1. 任务目录只有一个来源：`bgTasksDir(dataDir)` → `<dataDir>/bg-tasks`，别处不许再拼字符串；
 * 2. `server/index.ts` 必须构造宿主单例并在 shutdown 里 dispose（否则重启对账/收场都没发生）；
 * 3. 迁移壳 `CompatJobRegistry` 必须存在且方法面完整（切换 `bash` 时不用再想一遍形状）；
 * 4. 模块内不许出现「读文件 + JSON.parse + 版本比较 + 写文件」四件事同现（版本判定只许走 versioned-doc）；
 * 5. 模块内不许同步子进程。
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { walkTypeScript } from "../helpers/guard-roots.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MODULE_DIR = join(ROOT, "server", "bg-tasks");
const MODULE_FILES = walkTypeScript(MODULE_DIR);

function source(name: string): string {
	return readFileSync(join(MODULE_DIR, name), "utf8");
}

/** 去掉注释只留代码：注释里写「版本不认识」是在解释根因，不算违规。 */
function codeOf(text: string): string {
	return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("后台任务模块接线", () => {
	it("模块文件齐全（types / shell / durable / registry / host / index）", () => {
		const names = MODULE_FILES.map((path) => path.slice(MODULE_DIR.length + 1).replace(/\\/g, "/")).sort();
		expect(names).toEqual([
			"client.ts",
			"durable.ts",
			"host.ts",
			"index.ts",
			"port.ts",
			"registry.ts",
			"shell.ts",
			"types.ts",
		]);
	});

	it("任务目录只有一处来源：bgTasksDir(dataDir) 拼 <dataDir>/bg-tasks", () => {
		const host = source("host.ts");
		expect(host).toContain("export function bgTasksDir(");
		expect(host).toMatch(/bgTasksDir\(dataDir: string\): string \{\s*\n\s*return join\(dataDir, "bg-tasks"\);/);
		// 别处再拼一遍 "bg-tasks" 就是第二个事实源（"bg-tasks" 只许出现在 host.ts 与日志前缀里）。
		for (const file of MODULE_FILES) {
			const relativePath = file.slice(MODULE_DIR.length + 1).replace(/\\/g, "/");
			if (relativePath === "host.ts") continue;
			const code = codeOf(readFileSync(file, "utf8"));
			expect(code, `${relativePath} 不该自己拼任务目录`).not.toMatch(/join\([^)]*"bg-tasks"/);
		}
	});

	it("server/index.ts 构造宿主单例，shutdown 里 dispose", () => {
		const index = readFileSync(join(ROOT, "server", "index.ts"), "utf8");
		expect(index).toContain('import { backgroundTaskHost, disposeBackgroundTaskHost } from "./bg-tasks/host.js";');
		expect(index).toMatch(/backgroundTaskHost\(DATA_DIR\)/);
		expect(index).toMatch(/await disposeBackgroundTaskHost\(\)/);
	});

	it("迁移壳 CompatJobRegistry 方法面完整（切换 bash 时形状不用再想）", () => {
		const index = source("index.ts");
		expect(index).toContain("export class CompatJobRegistry");
		for (const method of [
			"start(",
			"list(",
			"get(",
			"tail(",
			"readNew(",
			"awaitFirstOutput(",
			"awaitCompletionOrTimeout(",
			"kill(",
			"killAndWait(",
			"killAll(",
			"dispose(",
		]) {
			expect(index, `CompatJobRegistry 缺 ${method}`).toContain(method);
		}
		// 快照形状必须还是旧名字（state/logPath/since），否则调用方得跟着改（映射单源在 client.ts）。
		for (const field of ["state:", "logPath:", "since:"]) {
			expect(codeOf(source("client.ts"))).toContain(field);
		}
	});

	it("metadata 的版本判定只走 versioned-doc（不在模块里手写一份读写）", () => {
		const durable = codeOf(source("durable.ts"));
		expect(durable).toContain("openVersionedDoc");
		// 出现版本比较 + 自己 JSON.parse 再自己写，就是又抄了一份存储。
		expect(durable).not.toMatch(/\.version\s*[!=]==/);
		expect(durable).not.toMatch(/JSON\.parse\(/);
		expect(durable).not.toMatch(/writeFileSync\(|writeAtomicSync\(|writeJsonAtomicSync\(/);
	});

	it("注册表不自己碰磁盘格式，也不起同步子进程", () => {
		const registry = codeOf(source("registry.ts"));
		expect(registry).not.toMatch(/\b(spawnSync|execSync|execFileSync)\s*\(/);
		expect(registry).not.toMatch(/JSON\.parse\(/);
		// 落盘一律经 durable 层的这两个入口。
		expect(registry).toContain("writeTaskMetadata");
		expect(registry).toContain("listTaskMetadata");
	});

	it("终态投递只留挂点：模块里不许直连会话投递出口", () => {
		for (const file of MODULE_FILES) {
			const code = codeOf(readFileSync(file, "utf8"));
			expect(code, `${file} 不该直连喂轮出口`).not.toMatch(/sendUserMessage|session\.steer\s*\(|session\.prompt\s*\(/);
		}
	});
});

describe("旧 JobRegistry 已退役（统一到 server/bg-tasks/）", () => {
	it("server/job-runner.ts 不存在，且全仓不再有人 import 它", () => {
		expect(existsSync(join(ROOT, "server", "job-runner.ts"))).toBe(false);
		const roots = ["server", "packages/keel/src", "web/src", "tests"].map((dir) => join(ROOT, dir));
		const offenders: string[] = [];
		const walk = (dir: string): void => {
			let entries;
			try {
				entries = readdirSync(dir, { withFileTypes: true });
			} catch {
				return;
			}
			for (const entry of entries) {
				const path = join(dir, entry.name);
				if (entry.isDirectory()) {
					if (entry.name === "node_modules" || entry.name === "dist") continue;
					walk(path);
					continue;
				}
				if (!/\.(ts|tsx|mjs|js)$/.test(entry.name)) continue;
				const code = codeOf(readFileSync(path, "utf8"));
				if (/["'][^"']*job-runner\.js["']/.test(code)) offenders.push(path.slice(ROOT.length));
			}
		};
		for (const dir of roots) walk(dir);
		expect(offenders, "还有人在 import 已删除的 job-runner").toEqual([]);
	});

	it("bash({background:true}) 与面板都走新注册表（同一份真值）", () => {
		const bashTool = readFileSync(join(ROOT, "server", "bash-tool.ts"), "utf8");
		expect(bashTool).toContain('from "./bg-tasks/index.js"');
		const service = readFileSync(join(ROOT, "server", "background-task-service.ts"), "utf8");
		expect(service).toContain("backgroundTaskHost(");
		expect(service).toContain("new ClientJobs(");
		// 一个 dataDir 一份真值：服务里不许再按客户端 new 注册表。
		expect(codeOf(service)).not.toMatch(/new BgTaskRegistry\(/);
		const adapter = readFileSync(join(ROOT, "server", "core-background-adapter.ts"), "utf8");
		expect(adapter).toContain("bgTasksDir(options.dataDir)");
	});

	it("任务目录不再出现 <dataDir>/jobs（旧落点只剩 bg-tasks）", () => {
		const roots = ["server"].map((dir) => join(ROOT, dir));
		const offenders: string[] = [];
		const walk = (dir: string): void => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const path = join(dir, entry.name);
				if (entry.isDirectory()) {
					if (entry.name === "node_modules" || entry.name === "dist") continue;
					walk(path);
					continue;
				}
				if (!entry.name.endsWith(".ts")) continue;
				const code = codeOf(readFileSync(path, "utf8"));
				if (/join\([^)]*"jobs"\s*\)/.test(code)) offenders.push(path.slice(ROOT.length));
			}
		};
		for (const dir of roots) walk(dir);
		expect(offenders, "还有人在写旧的 <dataDir>/jobs 落点").toEqual([]);
	});
});
