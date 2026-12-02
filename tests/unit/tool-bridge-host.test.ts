import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildKeelHostTools } from "../../server/tool-bridge-host.js";
import { SchedulerStore } from "../../server/scheduler-tasks.js";

/**
 * 工具桥接（Claude/Codex/DSH/Agy/Durable）装哪些宿主工具。
 *
 * 盯住两件事：
 * - **定时任务可被 AI 发现**：`schedule` 必须真的注册进桥接清单，`list` 看到的是调度器里
 *   已经存在的那批任务（面板建的、别的引擎建的，都是同一份存储）；
 * - **不许谎报投递**：这些引擎不能唤醒自己的对话，所以创建出来的任务必须落成无头执行
 *   （`conversationId` 为空、报告进面板历史），不能声称「触发时投回本对话」。
 */

const store = (dir: string): SchedulerStore => new SchedulerStore(dir);

function withStore(fn: (storeDir: string, s: SchedulerStore) => Promise<void>): () => Promise<void> {
	return async () => {
		const storeDir = mkdtempSync(join(tmpdir(), "piweb-bridge-sched-"));
		const s = store(storeDir);
		try {
			await fn(storeDir, s);
		} finally {
			s.stop();
			rmSync(storeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	};
}

const tools = (storeDir: string, s: SchedulerStore) =>
	buildKeelHostTools({
		cwd: storeDir,
		ownerId: "client-1",
		conversationId: "conv-1",
		getLang: () => "zh",
		pageCall: async () => ({ ok: false, error: "no page" }),
		schedule: { store: () => s },
		skills: () => [],
		claimFiles: { store: () => undefined, title: () => "t" },
		canvas: { dataDir: storeDir },
	});

describe("工具桥接的宿主工具清单", () => {
	it("装了定时任务与技能（缺省不装，装了就能被模型看到）", () => {
		const storeDir = mkdtempSync(join(tmpdir(), "piweb-bridge-tools-"));
		try {
			const names = tools(storeDir, store(storeDir)).map((t) => t.name);
			expect(names).toContain("schedule");
			expect(names).toContain("skill");
			// 引擎无关的两件（与标准引擎共用同一份认领表 / 同一份画布数据）
			expect(names).toContain("claim_files");
			expect(names).toContain("canvas");
			// 没有宿主能力时不留空壳工具。
			const bare = buildKeelHostTools({
				cwd: storeDir,
				ownerId: "client-1",
				getLang: () => "en",
				pageCall: async () => ({ ok: false, error: "no page" }),
			}).map((t) => t.name);
			expect(bare).not.toContain("schedule");
			expect(bare).not.toContain("skill");
			expect(bare).not.toContain("claim_files");
			expect(bare).not.toContain("canvas");
		} finally {
			rmSync(storeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	});

	it("非标准引擎的会话把调度存储与技能目录接进桥接（漏接 = 桥接里看不到它们）", () => {
		for (const file of ["server/universal/universal-session.ts"]) {
			const src = readFileSync(join(__dirname, "../..", file), "utf8");
			expect(src, file).toContain("schedule: { store:");
			expect(src, file).toContain("skills: () => this.bridgeSkills(cwd)");
			expect(src, file).toContain("claimFiles: {");
			expect(src, file).toContain("canvas: { dataDir: this.dataDir }");
		}
	});

	it("工作树 / 沙盒 / 手机接进桥接；MCP 不接（Claude/Codex 由各自 CLI 管）", () => {
		const universal = readFileSync(join(__dirname, "../..", "server/universal/universal-session.ts"), "utf8");
		expect(universal).toContain("worktree: {");
		expect(universal).toContain("sandbox: {");
		expect(universal).toContain("phoneCall:");
		// universal = Claude / Codex / Agy：MCP 由各自 CLI 管，不能假装支持。
		expect(universal).not.toContain("mcpManage:");
	});

	it("传了宿主能力才装工具，没传不留空壳", () => {
		const storeDir = mkdtempSync(join(tmpdir(), "piweb-bridge-host-"));
		try {
			const base = {
				cwd: storeDir,
				ownerId: "client-1",
				conversationId: "conv-1",
				getLang: () => "zh" as const,
				pageCall: async () => ({ ok: false as const, error: "no page" }),
			};
			const bare = buildKeelHostTools(base).map((t) => t.name);
			for (const name of ["worktree", "sandbox", "mcp_manage", "phone"]) expect(bare).not.toContain(name);

			const withAll = buildKeelHostTools({
				...base,
				worktree: { getCwd: () => storeDir, setCwd: async () => {} },
				sandbox: {
					sandboxes: {
						list: () => [],
						get: () => undefined,
						getByCwd: () => undefined,
						create: async () => ({}) as never,
						persist: async () => ({}) as never,
						promote: async () => ({}) as never,
						diffWithSource: async () => ({}) as never,
					},
					getCwd: () => storeDir,
					setCwd: async () => {},
					onSandboxesChanged: async () => {},
					resetSandbox: async () => ({}) as never,
					destroySandbox: async () => undefined,
					applySandboxToSource: async () => ({}) as never,
				},
				mcpManage: {
					listServers: () => ({ servers: [], globalPath: "", projectPath: "" }),
					checkServer: () => ({}) as never,
					installServer: async () => ({ ok: true }) as never,
					removeServer: async () => ({ ok: true }),
					reloadServers: async () => ({ servers: [] }),
				},
				phoneCall: async () => ({ ok: false as const, error: "no phone" }),
			}).map((t) => t.name);
			for (const name of ["worktree", "sandbox", "mcp_manage", "phone"]) expect(withAll).toContain(name);
		} finally {
			rmSync(storeDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	});
});

describe("桥接里的 schedule 工具", () => {
	it(
		"list 能看见调度器里已有的任务（AI 可发现现状）",
		withStore(async (storeDir, s) => {
			await s.upsert({
				name: "面板里建的任务",
				cwd: storeDir,
				kind: "interval",
				spec: String(3_600_000),
				prompt: "巡检",
			});
			const schedule = tools(storeDir, s).find((t) => t.name === "schedule")!;
			const res = (await schedule.execute(
				"call-1",
				{ action: "list" } as never,
				undefined,
				undefined,
				undefined as never,
			)) as { content: Array<{ type: string; text?: string }> };
			const text = res.content.map((c) => c.text ?? "").join("\n");
			expect(text).toContain("面板里建的任务");
			expect(text).toContain(s.list()[0]!.id);
		}),
	);

	it(
		"create 落成无头执行，并如实说明报告进面板（不谎报投回对话）",
		withStore(async (storeDir, s) => {
			const schedule = tools(storeDir, s).find((t) => t.name === "schedule")!;
			const res = (await schedule.execute(
				"call-2",
				{ action: "create", schedule: "in 30m", prompt: "看一眼构建" } as never,
				undefined,
				undefined,
				undefined as never,
			)) as { content: Array<{ type: string; text?: string }> };
			const text = res.content.map((c) => c.text ?? "").join("\n");
			const created = s.list()[0]!;
			expect(created.conversationId).toBe("");
			expect(created.sessionFile).toBe("");
			expect(created.cwd).toBe(storeDir);
			expect(text).toContain(created.id);
			expect(text).toContain("面板");
			expect(text).not.toContain("投回本对话");
		}),
	);

	it(
		"cancel 删掉已有任务",
		withStore(async (storeDir, s) => {
			const created = await s.upsert({
				name: "临时巡检",
				cwd: storeDir,
				kind: "interval",
				spec: String(3_600_000),
				prompt: "巡检",
			});
			const schedule = tools(storeDir, s).find((t) => t.name === "schedule")!;
			await schedule.execute(
				"call-3",
				{ action: "cancel", id: created.id } as never,
				undefined,
				undefined,
				undefined as never,
			);
			expect(s.list()).toHaveLength(0);
		}),
	);
});
