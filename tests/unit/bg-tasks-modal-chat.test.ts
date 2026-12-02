// @vitest-environment jsdom
/**
 * 底栏「后台任务」面板要能管 `pi-background-tasks` 的任务（issue #1061）：
 * 运行中与未清除的终态同列表、状态可辨认、输出文件可打开、终态可逐条/批量清除。
 */
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { BgTasksModal } from "../../web/src/components/BgTasksModal.js";
import { setAppSend } from "../../web/src/app-globals.js";
import { LanguageProvider } from "../../web/src/i18n.js";
import type { BgTaskEntry } from "../../web/src/bg-task-entry.js";

const TASKS: BgTaskEntry[] = [
	{
		id: "b1a2b3c4",
		taskId: "job:b1a2b3c4",
		name: "build web",
		status: "running",
		outputPath: "/repo/.pi/tasks/s1-b1a2b3c4.output",
		command: "npm run build",
		startedAt: 1_000,
	},
	{
		id: "c5d6e7f8",
		name: "run tests",
		status: "failed",
		outputPath: "/repo/.pi/tasks/s1-c5d6e7f8.output",
		command: "npm test",
		exitCode: 1,
		error: "1 failing spec",
		startedAt: 1_500,
		endedAt: 2_000,
	},
];

function renderModal(over: { tasks?: BgTaskEntry[] } = {}) {
	const onClearFinished = vi.fn();
	const onClearTask = vi.fn();
	const container = document.createElement("div");
	document.body.appendChild(container);
	const root = createRoot(container);
	act(() => {
		root.render(
			createElement(
				LanguageProvider,
				null,
				createElement(BgTasksModal, {
					servers: [],
					tasks: over.tasks ?? TASKS,
					onClearFinished,
					onClearTask,
					onClose: () => {},
				}),
			),
		);
	});
	// Modal 走 portal 挂到 body：查询口径跟真实界面一致。
	const scope = () => document.body;
	return {
		scope,
		onClearFinished,
		onClearTask,
		cleanup: () => {
			act(() => root.unmount());
			container.remove();
		},
	};
}

describe("后台任务面板的「全部关闭」", () => {
	const TERMINAL_JOB = {
		kind: "job" as const,
		taskId: "job:c5d6e7f8",
		id: "c5d6e7f8",
		name: "run tests",
		command: "npm test",
		status: "failed" as const,
		since: 1_500,
	};

	function renderWithServers(servers: Array<Record<string, unknown>>, over: { tasks?: BgTaskEntry[] } = {}) {
		const container = document.createElement("div");
		document.body.appendChild(container);
		const root = createRoot(container);
		const onClearFinished = vi.fn();
		act(() => {
			root.render(
				createElement(
					LanguageProvider,
					null,
					createElement(BgTasksModal, {
						servers: servers as never,
						tasks: over.tasks ?? TASKS,
						onClearFinished,
						onClose: () => {},
					}),
				),
			);
		});
		return {
			onClearFinished,
			footer: () =>
				[...document.body.querySelectorAll<HTMLButtonElement>(".bg-task-foot .btn")].find((b) =>
					(b.textContent ?? "").includes("Stop all"),
				)!,
			cleanup: () => {
				act(() => root.unmount());
				container.remove();
			},
		};
	}

	it("只有对话任务（servers 为空）时按钮也能点，且回执是「正在停止」", () => {
		const sent: Array<{ type: string; taskId?: string }> = [];
		setAppSend((msg) => {
			sent.push(msg as unknown as { type: string; taskId?: string });
			return true;
		});
		const { footer, onClearFinished, cleanup } = renderWithServers([]);
		try {
			expect(footer().disabled).toBe(false);
			act(() => footer().click());
			expect(sent.filter((m) => m.type === "kill_background_servers")).toHaveLength(1);
			expect(sent.some((m) => m.type === "list_bg_servers")).toBe(true);
			expect(onClearFinished).toHaveBeenCalled();
			// 一次点击只发一次 kill_background_servers（逐行再发一遍会让后端收到 N 份同义指令）。
			expect(sent.filter((m) => m.type === "kill_background_server").length).toBe(0);
		} finally {
			cleanup();
			setAppSend(null);
		}
	});

	it("已经收场的 job 行在「全部关闭」里一起忘掉，否则点完满屏还是终态行", () => {
		const sent: Array<{ type: string; taskId?: string }> = [];
		setAppSend((msg) => {
			sent.push(msg as unknown as { type: string; taskId?: string });
			return true;
		});
		const { footer, cleanup } = renderWithServers([TERMINAL_JOB]);
		try {
			act(() => footer().click());
			expect(sent.some((m) => m.type === "forget_bg_job" && m.taskId === "job:c5d6e7f8")).toBe(true);
		} finally {
			cleanup();
			setAppSend(null);
		}
	});
	it("运行中的 job 行不会被 forget（还在跑，只能停）", () => {
		const sent: Array<{ type: string; taskId?: string }> = [];
		setAppSend((msg) => {
			sent.push(msg as unknown as { type: string; taskId?: string });
			return true;
		});
		const { footer, cleanup } = renderWithServers([{ ...TERMINAL_JOB, status: "running" }]);
		try {
			act(() => footer().click());
			expect(sent.some((m) => m.type === "forget_bg_job")).toBe(false);
		} finally {
			cleanup();
			setAppSend(null);
		}
	});
});

describe("后台任务面板里的对话任务", () => {
	it("运行中与终态同列表，状态/退出码/输出路径都看得见", () => {
		const { scope, cleanup } = renderModal();
		try {
			const rows = [...scope().querySelectorAll(".bg-task-run-card")];
			expect(rows.length).toBe(2);
			const text = scope().textContent ?? "";
			expect(text).toContain("build web");
			expect(text).toContain("run tests");
			expect(text).toContain("/repo/.pi/tasks/s1-c5d6e7f8.output");
			expect(text).toContain("1 failing spec");
			expect(text).toContain("Exit code 1");
			// 运行中的那一行没有清除键（运行中永远可见），但有**停止**键（`job:` token 在手）。
			const runningRow = rows[0];
			expect(runningRow.querySelectorAll(".bg-task-icon-btn").length).toBe(0);
			const stop = runningRow.querySelector<HTMLButtonElement>(".bg-task-btn.danger");
			expect(stop).not.toBeNull();
			expect(rows[1].querySelectorAll(".bg-task-icon-btn").length).toBe(1);
		} finally {
			cleanup();
		}
	});

	it("运行中的任务能就地停止（发 `job:<id>` token）；没有 token 的老条目不给假按钮", () => {
		const sent: Array<{ type: string; taskId?: string }> = [];
		setAppSend((msg) => {
			sent.push(msg as unknown as { type: string; taskId?: string });
			return true;
		});
		const { scope, cleanup } = renderModal();
		try {
			const stop = scope().querySelector<HTMLButtonElement>(".bg-task-run-card .bg-task-btn.danger");
			expect(stop).not.toBeNull();
			act(() => stop!.click());
			expect(sent.some((m) => m.type === "kill_background_server" && m.taskId === "job:b1a2b3c4")).toBe(true);
		} finally {
			cleanup();
			setAppSend(null);
		}
	});

	it("老插件条目没有 `taskId` → 运行中也不编一个停止键", () => {
		const legacy: BgTaskEntry[] = [{ id: "legacy1", name: "legacy", status: "running", outputPath: "/x.output" }];
		const { scope, cleanup } = renderModal({ tasks: legacy });
		try {
			expect(scope().querySelector(".bg-task-run-card .bg-task-btn.danger")).toBeNull();
		} finally {
			cleanup();
		}
	});

	it("逐条清除只对终态生效，批量清除走回调", () => {
		const { scope, onClearTask, onClearFinished, cleanup } = renderModal();
		try {
			const clearOne = scope().querySelectorAll<HTMLButtonElement>(".bg-task-run-card .bg-task-icon-btn");
			expect(clearOne.length).toBe(1);
			act(() => clearOne[0].click());
			expect(onClearTask).toHaveBeenCalledWith("c5d6e7f8");

			const buttons = [...scope().querySelectorAll<HTMLButtonElement>(".bg-task-chat .btn")];
			const clearFinished = buttons.find((b) => (b.textContent ?? "").includes("Clear finished"));
			expect(clearFinished).toBeTruthy();
			act(() => clearFinished!.click());
			expect(onClearFinished).toHaveBeenCalled();
		} finally {
			cleanup();
		}
	});

	it("没有任务时仍然是原来的空态，不凭空造段", () => {
		const { scope, cleanup } = renderModal({ tasks: [] });
		try {
			expect(scope().querySelector(".bg-task-chat")).toBeNull();
			expect(scope().querySelector(".bg-task-empty")).not.toBeNull();
		} finally {
			cleanup();
		}
	});
});
