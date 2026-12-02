import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DispatchSession } from "../../server/engine-service.js";
import type { ServerMessage } from "../../server/protocol.js";

const h = vi.hoisted(() => ({
	starts: [] as any[],
	listed: [] as any[],
	listedAll: undefined as any[] | undefined,
	forgotten: [] as string[],
	snapshot: undefined as any,
	killed: [] as string[],
	killAndWait: [] as string[],
	killAndWaitResult: { ok: true, exited: true, timedOut: false },
	tailText: "",
	killAll: 0,
	disposed: 0,
	views: [] as any[],
	hostHooks: undefined as any,
	hostCalls: 0,
}));

/**
 * 新装配：**一个 dataDir 一份注册表**（`backgroundTaskHost` 单例）+ 按客户端视图（`ClientJobs`）。
 * 替身把记录落在 `ClientJobs` 上（服务直接调的就是它），注册表只做个不落地的空壳。
 */
vi.mock("../../server/bg-tasks/index.js", () => ({
	JOB_TASK_PREFIX: "job:",
	toJobSnapshot: (task: any) => task,
	backgroundTaskHost: (_dataDir: string, hooks: any) => {
		h.hostCalls++;
		h.hostHooks = hooks;
		return { listAll: () => h.listed, get: () => undefined };
	},
	ClientJobs: class {
		constructor(
			public registry: any,
			public clientId?: string,
		) {
			h.views.push(this);
		}
		start(spec: any) {
			h.starts.push({ ...spec, ...(this.clientId ? { clientId: this.clientId } : {}) });
			return { id: `j${h.starts.length}`, ...spec };
		}
		list() {
			return h.listed;
		}
		listAll() {
			return h.listedAll ?? h.listed;
		}
		forget(id: string) {
			h.forgotten.push(id);
			return true;
		}
		get(id: string) {
			return id === h.snapshot?.id ? h.snapshot : undefined;
		}
		kill(id: string) {
			h.killed.push(id);
			return true;
		}
		killAndWait(id: string) {
			h.killAndWait.push(id);
			return Promise.resolve(h.killAndWaitResult);
		}
		tail() {
			return h.tailText;
		}
		killAll() {
			h.killAll++;
			return ["j1"];
		}
		dispose() {
			h.disposed++;
		}
	},
}));

import {
	BackgroundTaskService,
	backgroundJobRow,
	handleHostBackgroundTaskMessage,
} from "../../server/background-task-service.js";

function fakeSession(cwd: string, conversationId = "conv-1"): DispatchSession {
	return {
		cwd,
		activeConversationId: () => conversationId,
		listBgServers: vi.fn(async () => {}),
		emitNotice: vi.fn(),
		noteStructured: vi.fn(async () => {}),
	} as unknown as DispatchSession;
}

let dir: string;
let session: DispatchSession;
let service: BackgroundTaskService;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "pi-bg-host-"));
	writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { dev: "vite", build: "tsc" } }));
	session = fakeSession(dir);
	service = new BackgroundTaskService({ dataDir: dir, getSession: () => session });
	h.starts.length = 0;
	h.listed.length = 0;
	h.listedAll = undefined;
	h.forgotten.length = 0;
	h.snapshot = undefined;
	h.killed.length = 0;
	h.killAndWait.length = 0;
	h.killAndWaitResult = { ok: true, exited: true, timedOut: false };
	h.tailText = "";
	h.killAll = 0;
	h.disposed = 0;
	h.views.length = 0;
	h.hostCalls = 0;
	h.hostHooks = undefined;
});

afterEach(() => {
	service.disposeAll();
	rmSync(dir, { recursive: true, force: true });
});

describe("引擎无关的后台任务宿主服务", () => {
	it("切引擎只换会话，不换注册表；job 行仍由同一个服务提供", () => {
		const piRegistry = service.registryFor("client-1");
		session = fakeSession(dir, "conv-codex");
		const codexRegistry = service.registryFor("client-1");
		expect(codexRegistry).toBe(piRegistry);
		h.listed = [
			{
				id: "j1",
				pid: 42,
				command: "npm run dev",
				label: "dev",
				cwd: dir,
				origin: "conv-1",
				since: 1,
				logPath: "/tmp/j1.log",
				state: "running",
				exitCode: null,
			},
		];
		expect(service.rows("client-1")).toEqual([
			expect.objectContaining({ taskId: "job:j1", kind: "job", command: "npm run dev", origin: "conv-1" }),
		]);
	});

	it("project_scripts / start_bg_script 由宿主直接处理，不依赖任何引擎可选方法", () => {
		const sent: ServerMessage[] = [];
		expect(
			handleHostBackgroundTaskMessage({ type: "project_scripts" }, "client-1", (msg) => sent.push(msg), service),
		).toBe(true);
		expect(sent.at(-1)).toEqual({ type: "project_scripts", cwd: dir, scripts: { dev: "vite", build: "tsc" } });

		expect(
			handleHostBackgroundTaskMessage({ type: "start_bg_script", script: "dev" }, "client-1", () => {}, service),
		).toBe(true);
		// 写入口自动盖客户端章（面板按客户端隔离的唯一依据）。
		expect(h.starts.at(-1)).toEqual({
			command: "npm run dev",
			cwd: dir,
			label: "dev",
			origin: "conv-1",
			clientId: "client-1",
		});
	});

	it("job 停止/重启/全部停止都命中共享注册表", async () => {
		h.snapshot = {
			id: "j1",
			pid: 42,
			command: "npm run dev",
			label: "dev",
			cwd: dir,
			origin: "conv-1",
			since: 1,
			logPath: "/tmp/j1.log",
			state: "running",
			exitCode: null,
		};
		expect(
			handleHostBackgroundTaskMessage(
				{ type: "kill_background_server", taskId: "job:j1" },
				"client-1",
				() => {},
				service,
			),
		).toBe(true);
		await vi.waitFor(() => expect(h.killAndWait).toEqual(["j1"]));

		handleHostBackgroundTaskMessage({ type: "restart_bg_job", taskId: "job:j1" }, "client-1", () => {}, service);
		expect(h.killed).toEqual(["j1"]);
		expect(h.starts.at(-1)).toEqual(
			expect.objectContaining({ command: "npm run dev", cwd: dir, label: "dev", origin: "conv-1" }),
		);
		expect(service.killAllJobs("client-1")).toEqual(["j1"]);
		expect(h.killAll).toBe(1);
	});

	it("清除已结束的记录走 forget（不是停止）", () => {
		h.snapshot = { id: "j9", state: "exited", command: "npm run dev" };
		h.listed = [h.snapshot];
		expect(
			handleHostBackgroundTaskMessage({ type: "forget_bg_job", taskId: "job:j9" }, "client-1", () => {}, service),
		).toBe(true);
		expect(h.forgotten).toEqual(["j9"]);
		expect(h.killAndWait).toEqual([]);
	});

	it("非 job 停止请求交回引擎端口追踪器", () => {
		expect(
			handleHostBackgroundTaskMessage({ type: "kill_background_server", port: 5173 }, "client-1", () => {}, service),
		).toBe(false);
	});

	it("job 行形状只有一份实现", () => {
		expect(
			backgroundJobRow({
				id: "j1",
				pid: 42,
				command: "npm run dev",
				label: "dev",
				cwd: dir,
				since: 1,
				logPath: "/tmp/j1.log",
				state: "running",
				exitCode: null,
			}),
		).toEqual({
			kind: "job",
			taskId: "job:j1",
			id: "j1",
			pid: 42,
			since: 1,
			name: "dev",
			command: "npm run dev",
			status: "running",
			logPath: "/tmp/j1.log",
		});
	});

	it("停止不存在的任务时：提示不存在且往当前对话转录补写终态通知", async () => {
		h.killAndWaitResult = { ok: false, exited: true, timedOut: false };
		const ok = await service.killJob("client-1", "job:mx4ko0rn03");
		expect(ok).toBe(false);
		expect(session.emitNotice).toHaveBeenCalledWith(
			"info",
			expect.stringContaining("mx4ko0rn03"),
			expect.stringContaining("mx4ko0rn03"),
		);
		expect(session.noteStructured).toHaveBeenCalledWith(
			"conv-1",
			expect.objectContaining({
				customType: "background-task-notification",
				details: {
					job: expect.objectContaining({
						id: "mx4ko0rn03",
						taskId: "job:mx4ko0rn03",
						status: "killed",
					}),
				},
			}),
		);
	});

	it("停止已在注册表结束但转录未更新的任务时：补写注册表真实终态", async () => {
		h.killAndWaitResult = { ok: false, exited: true, timedOut: false };
		h.snapshot = {
			id: "j-done",
			pid: 0,
			command: "npm run install:global",
			label: "install:global",
			cwd: dir,
			origin: "conv-origin",
			since: 100,
			logPath: "/tmp/j-done.output",
			state: "exited",
			exitCode: 1,
			reason: "exit",
		};
		h.tailText = "install failed";
		const ok = await service.killJob("client-1", "job:j-done");
		expect(ok).toBe(false);
		expect(session.noteStructured).toHaveBeenCalledWith(
			"conv-origin",
			expect.objectContaining({
				customType: "background-task-notification",
				details: {
					job: expect.objectContaining({
						id: "j-done",
						status: "failed",
						name: "install:global",
						command: "npm run install:global",
						logPath: "/tmp/j-done.output",
						exitCode: 1,
					}),
				},
			}),
		);
	});
});
