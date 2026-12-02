/**
 * 后台任务模块（`server/bg-tasks/`，改造自 pi-background-tasks 的 shell 任务机件）的单测。
 *
 * 覆盖换芯要守住的三件事：
 *   1. 终态任务**留在列表里**（旧 `JobRegistry` 在 finish 里删记录，面板只能看到运行中）；
 *   2. 元数据**落盘** + 重启对账（不复活、不接管 pid，一律按 failed 收场）；
 *   3. 状态词表 / 兼容壳形状与旧 `JobRegistry` 逐字对齐（`job:` 前缀、`state`、`logPath`、`reason`）。
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	BgTaskRegistry,
	ClientJobs,
	CompatJobRegistry,
	backgroundTaskHost,
	bgTasksDir,
	currentBackgroundTaskHost,
	resetBackgroundTaskHostForTests,
} from "../../server/bg-tasks/index.js";
import { normalizeStatus, isTerminalStatus } from "../../server/bg-tasks/types.js";
import { readTaskMetadata, taskPaths, listTaskMetadata } from "../../server/bg-tasks/durable.js";

const dirs: string[] = [];
function tmp(): string {
	const dir = mkdtempSync(join(tmpdir(), "bg-tasks-"));
	dirs.push(dir);
	return dir;
}
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/** 等条件成立（子进程 close 是异步的，别用固定 sleep 赌时序）。 */
async function waitFor(check: () => boolean, timeoutMs = 8000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (check()) return;
		await new Promise((r) => setTimeout(r, 30));
	}
	throw new Error(`condition not met within ${timeoutMs}ms`);
}

const isWin = process.platform === "win32";
/** 跨平台「立刻成功 / 立刻失败 / 慢慢退出」的三条命令。 */
const CMD = {
	ok: isWin ? "echo bg-ok" : "echo bg-ok",
	fail: isWin ? "exit /b 3" : "exit 3",
	slow: isWin ? "ping -n 30 127.0.0.1 > NUL" : "sleep 30",
};

describe("状态词表", () => {
	it("插件/旧实现的别名都归一", () => {
		expect(normalizeStatus("running")).toBe("running");
		expect(normalizeStatus("COMPLETED")).toBe("completed");
		expect(normalizeStatus("done")).toBe("completed");
		expect(normalizeStatus("error")).toBe("failed");
		expect(normalizeStatus("stopped")).toBe("killed");
		expect(normalizeStatus("whatever")).toBeNull();
		expect(normalizeStatus(undefined)).toBeNull();
	});

	it("running 是唯一非终态", () => {
		expect(isTerminalStatus("running")).toBe(false);
		expect(isTerminalStatus("completed")).toBe(true);
		expect(isTerminalStatus("failed")).toBe(true);
		expect(isTerminalStatus("killed")).toBe(true);
	});
});

describe("BgTaskRegistry", () => {
	it("跑完的任务留在列表里，状态与退出码是真值", async () => {
		const dir = tmp();
		const registry = new BgTaskRegistry({ dir: () => dir });
		try {
			const started = registry.start({ command: CMD.ok, cwd: dir, name: "hello" });
			expect(started.status).toBe("running");
			expect(started.name).toBe("hello");
			await waitFor(() => registry.get(started.id)?.status === "completed");
			const done = registry.get(started.id);
			expect(done).toMatchObject({ status: "completed", exitCode: 0 });
			expect(done?.endTime).toBeTypeOf("number");
			// 关键差异：终态没有被删掉。
			expect(registry.listAll().map((t) => t.id)).toContain(started.id);
			// 但「运行中」视图里没有了。
			expect(registry.list()).toHaveLength(0);
			expect(registry.size).toBe(0);
		} finally {
			await registry.dispose();
		}
	});

	it("非 0 退出码 → failed，并带 error 说明", async () => {
		const dir = tmp();
		const registry = new BgTaskRegistry({ dir: () => dir });
		try {
			const started = registry.start({ command: CMD.fail, cwd: dir });
			await waitFor(() => registry.get(started.id)?.status !== "running");
			const done = registry.get(started.id);
			expect(done?.status).toBe("failed");
			expect(done?.error).toContain("exited with code");
		} finally {
			await registry.dispose();
		}
	});

	it("输出落盘可读：尾部 / 增量 / 字节数", async () => {
		const dir = tmp();
		const registry = new BgTaskRegistry({ dir: () => dir });
		try {
			const started = registry.start({ command: CMD.ok, cwd: dir });
			await waitFor(() => registry.get(started.id)?.status === "completed");
			const { outputPath } = taskPaths(dir, started.id);
			expect(existsSync(outputPath)).toBe(true);
			const content = readFileSync(outputPath, "utf8");
			expect(content).toContain("bg-ok");
			expect(content).toContain("[bg-task] completed");
			expect(registry.tail(started.id)).toContain("bg-ok");
			expect(registry.readNew(started.id)).toBeTruthy();
			expect(registry.readNew(started.id)).toBe("");
			expect(registry.get(started.id)?.bytesWritten).toBeGreaterThan(0);
		} finally {
			await registry.dispose();
		}
	});

	it("停止运行中的任务 → killed，且进程真的没了", async () => {
		const dir = tmp();
		const registry = new BgTaskRegistry({ dir: () => dir });
		try {
			const started = registry.start({ command: CMD.slow, cwd: dir });
			expect(started.pid).toBeGreaterThan(0);
			const result = await registry.stopAndWait(started.id, 9000);
			expect(result.ok).toBe(true);
			expect(registry.get(started.id)?.status).toBe("killed");
		} finally {
			await registry.dispose();
		}
	});

	it("硬超时 → failed（不是用户停止）", async () => {
		const dir = tmp();
		const registry = new BgTaskRegistry({ dir: () => dir });
		try {
			const started = registry.start({ command: CMD.slow, cwd: dir, timeoutSec: 1 });
			await waitFor(() => registry.get(started.id)?.status !== "running", 12000);
			const done = registry.get(started.id);
			expect(done?.status).toBe("failed");
			expect(done?.error).toContain("timeout after 1s");
		} finally {
			await registry.dispose();
		}
	});

	it("终态只报告一次（onTerminal），带尾部输出", async () => {
		const dir = tmp();
		const onTerminal = vi.fn();
		const registry = new BgTaskRegistry({ dir: () => dir, onTerminal });
		try {
			const started = registry.start({ command: CMD.ok, cwd: dir });
			await waitFor(() => onTerminal.mock.calls.length > 0);
			expect(onTerminal).toHaveBeenCalledTimes(1);
			const [task, tail] = onTerminal.mock.calls[0];
			expect(task.id).toBe(started.id);
			expect(task.status).toBe("completed");
			expect(tail).toContain("bg-ok");
		} finally {
			await registry.dispose();
		}
	});

	it("空命令拒绝启动（不产生半截任务）", async () => {
		const dir = tmp();
		const registry = new BgTaskRegistry({ dir: () => dir });
		try {
			expect(() => registry.start({ command: "   ", cwd: dir })).toThrow();
			expect(registry.listAll()).toEqual([]);
		} finally {
			await registry.dispose();
		}
	});

	it("metadata 写进 <dir>/<id>.json，且能被重新读出来", async () => {
		const dir = tmp();
		const registry = new BgTaskRegistry({ dir: () => dir });
		try {
			const started = registry.start({ command: CMD.ok, cwd: dir, origin: "conv-1" });
			await waitFor(() => registry.get(started.id)?.status === "completed");
			const { metadataPath } = taskPaths(dir, started.id);
			// 终态与 metadata 落盘是两步（`finalize` 在 stream 关完后才 `persist`），且 running 阶段就已经写过一次：
			// 所以不能只等文件出现，要等到文件里的状态真变成终态。
			await waitFor(() => {
				try {
					return readTaskMetadata(metadataPath)?.status === "completed";
				} catch {
					return false;
				}
			});
			const raw = JSON.parse(readFileSync(metadataPath, "utf8"));
			expect(raw.version).toBe(1);
			const parsed = readTaskMetadata(metadataPath);
			expect(parsed).toMatchObject({ id: started.id, status: "completed", origin: "conv-1" });
		} finally {
			await registry.dispose();
		}
	});

	it("认不出的 metadata 版本/形状不被当作任务，也不被覆盖", () => {
		const dir = tmp();
		const path = join(dir, "abc123.json");
		writeFileSync(path, JSON.stringify({ version: 99, id: "abc123", status: "running" }));
		expect(readTaskMetadata(path)).toBeNull();
		expect(listTaskMetadata(dir)).toEqual([]);
		// 仍然原样躺在磁盘上（认不出就拒写、不写回）。
		expect(JSON.parse(readFileSync(path, "utf8")).version).toBe(99);
	});
});

describe("重启对账", () => {
	it("上次还在跑的任务按 failed 收场，不接管 pid", () => {
		const dir = tmp();
		const { metadataPath, outputPath } = taskPaths(dir, "oldtask1");
		writeFileSync(outputPath, "[bg-task] started\n");
		writeFileSync(
			metadataPath,
			JSON.stringify({
				version: 1,
				id: "oldtask1",
				name: "old",
				command: "sleep 99",
				status: "running",
				cwd: dir,
				outputPath,
				metadataPath,
				startTime: 1_000,
				pid: process.pid,
				notified: false,
				bytesWritten: 0,
				timeoutSec: 0,
			}),
		);
		const registry = new BgTaskRegistry({ dir: () => dir });
		const recovered = registry.get("oldtask1");
		expect(recovered?.status).toBe("failed");
		expect(recovered?.error).toContain("server restarted");
		// 不接管：列表里没有「运行中」。
		expect(registry.list()).toEqual([]);
	});

	it("终态任务重启后照旧可读（状态原样保留）", () => {
		const dir = tmp();
		const { metadataPath, outputPath } = taskPaths(dir, "done1234");
		writeFileSync(outputPath, "done\n");
		writeFileSync(
			metadataPath,
			JSON.stringify({
				version: 1,
				id: "done1234",
				name: "done task",
				command: "echo done",
				status: "completed",
				cwd: dir,
				outputPath,
				metadataPath,
				startTime: 5_000,
				endTime: 6_000,
				exitCode: 0,
				notified: false,
				bytesWritten: 5,
				timeoutSec: 0,
			}),
		);
		const registry = new BgTaskRegistry({ dir: () => dir });
		const task = registry.get("done1234");
		expect(task).toMatchObject({ status: "completed", exitCode: 0 });
		expect(task?.bytesWritten).toBeGreaterThan(0);
	});
});

describe("CompatJobRegistry（旧 JobRegistry 形状）", () => {
	it("快照字段与旧类型逐字对齐：state / logPath / since / reason", async () => {
		const dir = tmp();
		const registry = new CompatJobRegistry({ logDir: () => dir });
		try {
			const job = registry.start({ command: CMD.ok, cwd: dir, label: "compat" });
			expect(job).toMatchObject({ label: "compat", state: "running", since: expect.any(Number) });
			expect(job.logPath).toContain(".output");
			expect(job.pid).toBeGreaterThan(0);
			await waitFor(() => registry.get(job.id)?.state === "exited");
			expect(registry.get(job.id)).toMatchObject({ state: "exited", exitCode: 0, reason: "exit" });
			expect(registry.list()).toEqual([]);
			expect(registry.listAll().map((j) => j.id)).toContain(job.id);
		} finally {
			await registry.dispose();
		}
	});

	it("onExit 收到带 tail 的终态快照（旧面板通知语义）", async () => {
		const dir = tmp();
		const onExit = vi.fn();
		const registry = new CompatJobRegistry({ logDir: () => dir, onExit });
		try {
			registry.start({ command: CMD.fail, cwd: dir });
			await waitFor(() => onExit.mock.calls.length > 0);
			const job = onExit.mock.calls[0][0];
			expect(job.state).toBe("exited");
			expect(job.reason).toBe("exit");
			expect(typeof job.tail).toBe("string");
		} finally {
			await registry.dispose();
		}
	});

	it("kill / killAll / awaitFirstOutput / awaitCompletionOrTimeout 语义不变", async () => {
		const dir = tmp();
		const registry = new CompatJobRegistry({ logDir: () => dir });
		try {
			const job = registry.start({ command: CMD.ok, cwd: dir });
			const head = await registry.awaitFirstOutput(job.id);
			expect(head).toContain("bg-ok");
			const awaited = await registry.awaitCompletionOrTimeout(job.id, 8000);
			expect(awaited.completed).toBe(true);
			expect(awaited.snapshot?.state).toBe("exited");
			expect(registry.kill(job.id)).toBe(false);
			expect(registry.killAll()).toEqual([]);
		} finally {
			await registry.dispose();
		}
	});
});

describe("一 dataDir 一份真值，客户端只是过滤视图（ClientJobs）", () => {
	it("两个客户端共用一份注册表，互相看不见对方的任务", async () => {
		const dir = tmp();
		const registry = new BgTaskRegistry({ dir: () => dir });
		const a = new ClientJobs(registry, "client-a");
		const b = new ClientJobs(registry, "client-b");
		try {
			const jobA = a.start({ command: CMD.ok, cwd: dir, label: "a 的任务" });
			await waitFor(() => a.get(jobA.id)?.state === "exited");
			expect(a.listAll().map((j) => j.id)).toEqual([jobA.id]);
			// B 看不见 A 的任务（读/停都当作不存在）。
			expect(b.listAll()).toEqual([]);
			expect(b.get(jobA.id)).toBeUndefined();
			expect(b.tail(jobA.id)).toBe("");
			expect(b.kill(jobA.id)).toBe(false);
			// 但真值里只有这一条（不是两份实例各存一份）。
			expect(registry.listAll().map((t) => t.id)).toEqual([jobA.id]);
			// 归属记在任务上，重启后仍然知道是谁起的。
			expect(registry.get(jobA.id)?.clientId).toBe("client-a");
		} finally {
			await registry.dispose();
		}
	});

	it("killAll 只停自己的任务（不跨客户端动手）", async () => {
		const dir = tmp();
		const registry = new BgTaskRegistry({ dir: () => dir });
		const a = new ClientJobs(registry, "client-a");
		const b = new ClientJobs(registry, "client-b");
		try {
			const jobA = a.start({ command: CMD.slow, cwd: dir });
			const jobB = b.start({ command: CMD.slow, cwd: dir });
			expect(a.killAll()).toEqual([jobA.id]);
			await waitFor(() => a.get(jobA.id)?.state === "exited", 9000);
			expect(a.get(jobA.id)?.state).toBe("exited");
			expect(b.get(jobB.id)?.state).toBe("running");
		} finally {
			await registry.dispose();
		}
	});

	it("视图 dispose 是空操作：客户端断线不能把别人的任务连根拔掉", async () => {
		const dir = tmp();
		const registry = new BgTaskRegistry({ dir: () => dir });
		const a = new ClientJobs(registry, "client-a");
		const b = new ClientJobs(registry, "client-b");
		try {
			const jobA = a.start({ command: CMD.slow, cwd: dir });
			await a.dispose();
			expect(registry.get(jobA.id)?.status).toBe("running");
			expect(b.listAll()).toEqual([]);
		} finally {
			await registry.dispose();
		}
	});
});

describe("宿主单例（backgroundTaskHost）", () => {
	it("同一 dataDir 只建一份，后给的回调挂上而不覆盖未传的", () => {
		const dir = tmp();
		resetBackgroundTaskHostForTests();
		try {
			const first = backgroundTaskHost(dir);
			const second = backgroundTaskHost(dir, { onChange: () => {} });
			expect(second).toBe(first);
			expect(currentBackgroundTaskHost()).toBe(first);
			// 目录单源：<dataDir>/bg-tasks
			expect(bgTasksDir(dir)).toBe(join(dir, "bg-tasks"));
		} finally {
			resetBackgroundTaskHostForTests();
		}
	});
});
