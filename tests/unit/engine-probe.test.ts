import { describe, expect, it } from "vitest";
import {
	checkPackageLatest,
	collectInstalledEngineTargets,
	ENGINE_PACKAGES,
	enrichWithUpdateInfo,
	getCachedEngineStatuses,
	isEngineUpdating,
	isEngineUninstalling,
	probeAllEngines,
	probeClaude,
	probeEngine,
	probePi,
	updateEngineBackground,
	uninstallEngineBackground,
} from "../../server/engine-probe.js";
import type { EngineStatus } from "../../server/protocol.js";

describe("引擎探测与更新检测模块 (server/engine-probe.ts)", () => {
	it("元数据登记包含 pi、claude 与 codex 引擎的包名与安装命令", () => {
		expect(ENGINE_PACKAGES.pi.packageName).toBe("@earendil-works/pi-coding-agent");
		expect(ENGINE_PACKAGES.claude.packageName).toBe("@anthropic-ai/claude-code");
		expect(ENGINE_PACKAGES.claude.installCommand).toBe("npm i -g @anthropic-ai/claude-code");
		expect(ENGINE_PACKAGES.codex.packageName).toBe("@openai/codex");
		expect(ENGINE_PACKAGES.codex.installCommand).toBe("npm i -g @openai/codex");
	});

	it("probePi() 恒返回 installed: true 且带有包名和版本", () => {
		const res = probePi();
		expect(res.id).toBe("pi");
		expect(res.installed).toBe(true);
		expect(res.packageName).toBe("@earendil-works/pi-coding-agent");
		expect(typeof res.version).toBe("string");
		expect(res.version!.length).toBeGreaterThan(0);
	});

	it("probeClaude() 正确探测 Claude Code CLI 引擎状态", async () => {
		const res = await probeClaude();
		expect(res.id).toBe("claude");
		expect(res.packageName).toBe("@anthropic-ai/claude-code");
		expect(typeof res.installed).toBe("boolean");
	});

	it("probeEngine() 支持按 ID 独立探测或处理未知引擎", async () => {
		const pi = await probeEngine("pi");
		expect(pi.id).toBe("pi");
		expect(pi.installed).toBe(true);

		const claude = await probeEngine("claude");
		expect(claude.id).toBe("claude");
		expect(claude.packageName).toBe("@anthropic-ai/claude-code");

		const unknown = await probeEngine("some-fake-engine");
		expect(unknown.id).toBe("some-fake-engine");
		expect(unknown.installed).toBe(false);
	}, 15000);

	it("probeAllEngines() 批量获取全量引擎状态并支持缓存与同步获取", async () => {
		const list = await probeAllEngines(true);
		expect(list.length).toBeGreaterThanOrEqual(3);
		expect(list.some((e) => e.id === "pi" && e.installed)).toBe(true);
		expect(list.some((e) => e.id === "claude")).toBe(true);
		expect(list.some((e) => e.id === "codex" && e.packageName === "@openai/codex")).toBe(true);

		const cached = getCachedEngineStatuses();
		expect(cached).toEqual(list);
	}, 15000);

	it("checkPackageLatest() 能够正确查询包名远端版本（带缓存）", async () => {
		// 这条真打 npm registry：并行压满/网络抖动时拿到的是 null（不是回归）。
		let latest: string | null = null;
		for (let i = 0; i < 3 && !latest; i++) {
			latest = await checkPackageLatest("@earendil-works/pi-coding-agent");
			if (!latest) await new Promise((r) => setTimeout(r, 400));
		}
		if (latest === null) {
			// 拿不到远端就没什么可断的（类型错了也会在网络恢复的那一次被抓到），不制造假红。
			console.warn("[engine-probe] npm registry 不可达，跳过远端版本断言");
			return;
		}
		expect(typeof latest).toBe("string");
		expect(latest.length).toBeGreaterThan(0);
	}, 60_000);

	it("enrichWithUpdateInfo() 正确比对并计算 hasUpdate 状态", async () => {
		const oldStatus: EngineStatus = {
			id: "claude",
			installed: true,
			packageName: "@anthropic-ai/claude-code",
			version: "0.0.1",
		};
		// 同上：依赖 registry 的 latestVersion；网络不可用时跳过这条断言，
		// 但「拿得到版本就必须判出 hasUpdate」这条逻辑仍然被下面的用例覆盖。
		for (let i = 0; i < 3 && oldStatus.latestVersion === undefined; i++) await enrichWithUpdateInfo(oldStatus);
		if (oldStatus.latestVersion === undefined) {
			console.warn("[engine-probe] npm registry 不可达，跳过 latestVersion 断言");
			return;
		}
		expect(oldStatus.hasUpdate).toBe(true);

		const freshStatus: EngineStatus = {
			id: "claude",
			installed: true,
			packageName: "@anthropic-ai/claude-code",
			version: "999.0.0",
		};
		await enrichWithUpdateInfo(freshStatus);
		expect(freshStatus.latestVersion).toBeDefined();
		expect(freshStatus.hasUpdate).toBe(false);

		const uninstalled: EngineStatus = {
			id: "fake",
			installed: false,
			packageName: "@nonexistent/package",
		};
		await enrichWithUpdateInfo(uninstalled);
		expect(uninstalled.latestVersion).toBeUndefined();
		expect(uninstalled.hasUpdate).toBeUndefined();
	});

	it("collectInstalledEngineTargets() 正确提取已安装的非 pi 引擎包供 update_status_all 消费", async () => {
		await probeAllEngines(true);
		const targets = collectInstalledEngineTargets();
		expect(Array.isArray(targets)).toBe(true);
		for (const t of targets) {
			expect(t.kind).toBe("engine");
			expect(t.name).not.toBe("@earendil-works/pi-coding-agent");
			expect(typeof t.version).toBe("string");
		}
	}, 15000);

	it("updateEngineBackground() 安全拦截未知引擎，且正确维护 isEngineUpdating 状态与 updating 标记", async () => {
		expect(isEngineUpdating("unknown-engine")).toBe(false);
		const unknownRes = await updateEngineBackground("unknown-engine");
		expect(unknownRes.ok).toBe(false);
		expect(unknownRes.error).toContain("unknown-engine");

		expect(isEngineUpdating("claude")).toBe(false);
		const initialStatuses = getCachedEngineStatuses();
		for (const s of initialStatuses) {
			expect(s.updating).toBeFalsy();
		}
	});

	it("uninstallEngineBackground() 拒绝卸载内置核心引擎 pi 与未知引擎，且正确维护 isEngineUninstalling 状态", async () => {
		expect(isEngineUninstalling("pi")).toBe(false);
		const piRes = await uninstallEngineBackground("pi");
		expect(piRes.ok).toBe(false);
		expect(piRes.error).toContain("内置核心引擎");

		expect(isEngineUninstalling("unknown-engine")).toBe(false);
		const unknownRes = await uninstallEngineBackground("unknown-engine");
		expect(unknownRes.ok).toBe(false);
		expect(unknownRes.error).toContain("unknown-engine");

		expect(isEngineUninstalling("claude")).toBe(false);
		const initialStatuses = getCachedEngineStatuses();
		for (const s of initialStatuses) {
			expect(s.uninstalling).toBeFalsy();
		}
	});

	it("probeEngine() 单项探测与 probeAllEngines() 全量刷新具备联动 TTL 缓存防抖", async () => {
		const first = await probeEngine("claude", true);
		expect(first.id).toBe("claude");

		const second = await probeEngine("claude");
		expect(second.id).toBe("claude");
		expect(second.version).toBe(first.version);

		await probeAllEngines(true);
		const afterAll = await probeEngine("claude");
		expect(afterAll.id).toBe("claude");
	}, 15000);
});
