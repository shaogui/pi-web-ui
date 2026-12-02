/**
 * `pi-background-tasks` 集成的解析/派生单源（issue #1061）：
 *   · `parseBgTaskNotification` —— 插件终态通知正文（给模型看的 XML-ish）→ 结构化字段；
 *   · `bgTaskFromSnapshot` —— 工具结果/通知 details 里的任务快照 → 同一种条目形状；
 *   · `collectBgTasks` —— 整条对话的「后台任务列表」派生（运行中可见、终态可清除）。
 * 全部是纯函数：认不出来就返回 null / 空数组，绝不抛错、绝不猜。
 */
import { describe, expect, it } from "vitest";
import {
	bgTaskFromMessage,
	bgTaskFromSnapshot,
	isBgTaskNotificationText,
	parseBgTaskNotification,
} from "../../web/src/bg-task-notification.js";
import { bgTaskEntriesFromMessage, collectBgTasks, summarizeBgTasks } from "../../web/src/bg-task-registry.js";
import type { UiMessage } from "../../web/src/types.js";

const NOTIFICATION = [
	"<background-task-notification>",
	"  <task-id>b1a2b3c4</task-id>",
	"  <task-name>build web</task-name>",
	"  <status>failed</status>",
	"  <exit-code>2</exit-code>",
	"  <error>tsc: &lt;error&gt; TS2304</error>",
	"  <output-file>/repo/.pi/tasks/s1-b1a2b3c4.output</output-file>",
	"  <summary>Background task &quot;build web&quot; failed</summary>",
	"  <guidance>Do not call bg_status to reconfirm.</guidance>",
	"</background-task-notification>",
].join("\n");

function snapshot(over: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		id: "b1a2b3c4",
		name: "build web",
		command: "npm run build",
		status: "running",
		outputPath: "/repo/.pi/tasks/s1-b1a2b3c4.output",
		cwd: "/repo",
		startTime: 1_000,
		bytesWritten: 12,
		isAgent: false,
		surviveReload: false,
		notified: false,
		notifyOnCompletion: true,
		triggerOnCompletion: true,
		...over,
	};
}

function custom(text: string, details?: unknown): UiMessage {
	return {
		id: `m-${text.length}-${Math.random()}`,
		role: "custom",
		customType: "background-task-notification",
		content: [{ type: "text", text }],
		...(details === undefined ? {} : { details }),
	};
}

function toolResult(toolName: string, details: unknown): UiMessage {
	return {
		id: `t-${toolName}-${Math.random()}`,
		role: "toolResult",
		toolName,
		toolCallId: `call-${Math.random()}`,
		isError: false,
		content: [{ type: "text", text: "ok" }],
		details,
	};
}

describe("parseBgTaskNotification", () => {
	it("解析终态通知的每个字段，并反转义 XML 实体", () => {
		expect(isBgTaskNotificationText(NOTIFICATION)).toBe(true);
		const task = parseBgTaskNotification(NOTIFICATION);
		expect(task).toMatchObject({
			id: "b1a2b3c4",
			name: "build web",
			status: "failed",
			exitCode: 2,
			error: "tsc: <error> TS2304",
			outputPath: "/repo/.pi/tasks/s1-b1a2b3c4.output",
			summary: 'Background task "build web" failed',
			guidance: "Do not call bg_status to reconfirm.",
		});
	});

	it("没有开标签的普通文本不当作通知", () => {
		expect(isBgTaskNotificationText("plain text")).toBe(false);
		expect(parseBgTaskNotification("plain text")).toBeNull();
		expect(parseBgTaskNotification('<skill name="x" location="y">\nbody\n</skill>')).toBeNull();
	});

	it("缺 task-id 时返回 null（没有身份就不做半截卡片）", () => {
		const text = "<background-task-notification>\n  <status>completed</status>\n</background-task-notification>";
		expect(parseBgTaskNotification(text)).toBeNull();
	});

	it("认不出的状态回退 completed，缺 name 时用 id 兜底", () => {
		const text = [
			"<background-task-notification>",
			"  <task-id>abc</task-id>",
			"  <status>weird</status>",
			"</background-task-notification>",
		].join("\n");
		const task = parseBgTaskNotification(text);
		expect(task?.status).toBe("completed");
		expect(task?.name).toBe("abc");
	});

	it("脏输入不抛错", () => {
		for (const value of ["", "<background-task-notification>", "<task-id></task-id>", "\u0000"]) {
			expect(() => parseBgTaskNotification(value)).not.toThrow();
		}
	});
});

describe("bgTaskFromSnapshot", () => {
	it("读取插件快照的权威字段", () => {
		const task = bgTaskFromSnapshot(snapshot({ status: "completed", exitCode: 0, endTime: 2_000 }));
		expect(task).toMatchObject({
			id: "b1a2b3c4",
			name: "build web",
			status: "completed",
			exitCode: 0,
			command: "npm run build",
			startedAt: 1_000,
			endedAt: 2_000,
		});
	});

	it("状态别名归一（done/error/stopped）", () => {
		expect(bgTaskFromSnapshot(snapshot({ status: "done" }))?.status).toBe("completed");
		expect(bgTaskFromSnapshot(snapshot({ status: "error" }))?.status).toBe("failed");
		expect(bgTaskFromSnapshot(snapshot({ status: "stopped" }))?.status).toBe("killed");
	});

	it("结构不对就不是任务快照", () => {
		expect(bgTaskFromSnapshot(null)).toBeNull();
		expect(bgTaskFromSnapshot("x")).toBeNull();
		expect(bgTaskFromSnapshot([snapshot()])).toBeNull();
		expect(bgTaskFromSnapshot({ ...snapshot(), status: "unknown" })).toBeNull();
		expect(bgTaskFromSnapshot({ id: "", status: "running", outputPath: "/x" })).toBeNull();
		expect(bgTaskFromSnapshot({ id: "abc", status: "running" })).toBeNull();
	});
});

describe("bgTaskFromMessage", () => {
	it("details 优先，正文只补 summary/guidance/error", () => {
		const task = bgTaskFromMessage(NOTIFICATION, snapshot({ status: "failed" }));
		expect(task?.status).toBe("failed");
		expect(task?.summary).toContain("build web");
		expect(task?.guidance).toContain("bg_status");
		expect(task?.error).toBe("tsc: <error> TS2304");
	});

	it("只有正文（老版本插件）时也能解析", () => {
		const task = bgTaskFromMessage(NOTIFICATION, undefined);
		expect(task?.id).toBe("b1a2b3c4");
	});
});

describe("bgTaskEntriesFromMessage", () => {
	it("终态通知消息 → 1 条", () => {
		expect(bgTaskEntriesFromMessage(custom(NOTIFICATION, snapshot())).length).toBe(1);
	});

	it("其他 customType 不参与", () => {
		expect(bgTaskEntriesFromMessage({ ...custom("x"), customType: "file" })).toEqual([]);
	});

	it("bg_run / bg_status 的工具结果快照（task 与 tasks）", () => {
		expect(bgTaskEntriesFromMessage(toolResult("bg_run", { task: snapshot() })).length).toBe(1);
		const listed = toolResult("bg_status", {
			tasks: [snapshot({ id: "a1" }), snapshot({ id: "a2", status: "completed" })],
		});
		expect(bgTaskEntriesFromMessage(listed).map((t) => t.id)).toEqual(["a1", "a2"]);
	});

	it("规范 job 行（bash 后台 / bg_task 都发它）按**形状**认，不看工具名", () => {
		// keel 自己的 job 行：`kind:"job"` + `taskId` + `status`，字段名与 `BgJobRow` 一致。
		const row = {
			kind: "job",
			taskId: "job:mx4ebvd502",
			pid: 15724,
			since: 1_000,
			name: "keel-bg-demo",
			command: "node -e …",
			status: "running",
			logPath: "C:/Users/c/.keel/bg-tasks/mx4ebvd502.output",
		};
		for (const toolName of ["bash", "bg_task"]) {
			const entries = bgTaskEntriesFromMessage(toolResult(toolName, { job: row }));
			expect(entries.map((e) => e.id)).toEqual(["job:mx4ebvd502"]);
			expect(entries[0]).toMatchObject({
				name: "keel-bg-demo",
				status: "running",
				outputPath: "C:/Users/c/.keel/bg-tasks/mx4ebvd502.output",
				pid: 15724,
				startedAt: 1_000,
			});
		}
		const listed = bgTaskEntriesFromMessage(
			toolResult("bg_task", {
				jobs: [row, { ...row, taskId: "job:b2", status: "completed", exitCode: 0, endedAt: 9_000 }],
			}),
		);
		expect(listed.map((e) => e.status)).toEqual(["running", "completed"]);
	});

	it("没有任务形状的 details 不算（哪怕工具名像）", () => {
		expect(bgTaskEntriesFromMessage(toolResult("bash", { stdout: "x" }))).toEqual([]);
		expect(bgTaskEntriesFromMessage(toolResult("bg_task", { action: "kill", ok: true }))).toEqual([]);
	});

	it("老转录：非 bg_* 工具带 task/tasks 快照也照样认（形状优先于名字）", () => {
		expect(bgTaskEntriesFromMessage(toolResult("bash", { task: snapshot() })).length).toBe(1);
	});

	it("结构化通知：`details.job`（规范 job 行）与工具回执走同一投影", () => {
		// 服务端 onJobExit / onJobNotify 落的就是这一种：正文给人看，details.job 给派生用。
		const row = {
			kind: "job",
			id: "a1",
			taskId: "job:a1",
			since: 1_000,
			name: "dev server",
			command: "npm run dev",
			status: "killed",
			endedAt: 5_000,
			exitCode: null,
			logPath: "/d/a1.output",
		};
		const entries = bgTaskEntriesFromMessage(custom("[Background job a1 killed (exit=null)]", { job: row }));
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({
			id: "a1",
			taskId: "job:a1",
			status: "killed",
			outputPath: "/d/a1.output",
			endedAt: 5_000,
		});
	});

	it("终态通知覆盖启动时的 running 证据（面板不会停在 running）", () => {
		const started = toolResult("bash", {
			job: {
				kind: "job",
				id: "a1",
				taskId: "job:a1",
				since: 1_000,
				name: "dev",
				command: "npm run dev",
				status: "running",
			},
		});
		const ended = custom("[Background job a1 exited with code 0]", {
			job: {
				kind: "job",
				id: "a1",
				taskId: "job:a1",
				since: 1_000,
				name: "dev",
				command: "npm run dev",
				status: "completed",
				endedAt: 9_000,
				exitCode: 0,
			},
		});
		const tasks = collectBgTasks([started, ended]);
		expect(tasks).toHaveLength(1);
		expect(tasks[0]).toMatchObject({ id: "a1", status: "completed", endedAt: 9_000 });
	});
});

describe("collectBgTasks", () => {
	const running = toolResult("bg_run", { task: snapshot({ id: "a1", startTime: 1_000 }) });
	const completed = custom(NOTIFICATION, snapshot({ id: "a2", status: "completed", endTime: 3_000 }));
	const failed = custom(NOTIFICATION, snapshot({ id: "a3", status: "failed", endTime: 2_000 }));

	it("运行中在前、终态在后，各自按时间倒序", () => {
		const tasks = collectBgTasks([running, completed, failed]);
		expect(tasks.map((t) => t.id)).toEqual(["a1", "a2", "a3"]);
	});

	it("同一 id 后发生的证据覆盖先发生的（running → completed）", () => {
		const done = custom(NOTIFICATION, snapshot({ id: "a1", status: "completed" }));
		const tasks = collectBgTasks([running, done]);
		expect(tasks).toHaveLength(1);
		expect(tasks[0].status).toBe("completed");
	});

	it("清除只对终态生效：运行中的永远可见", () => {
		const cleared = new Set(["a1", "a2"]);
		const tasks = collectBgTasks([running, completed, failed], cleared);
		expect(tasks.map((t) => t.id)).toEqual(["a1", "a3"]);
	});

	it("空输入 → 空列表", () => {
		expect(collectBgTasks(undefined)).toEqual([]);
		expect(collectBgTasks([])).toEqual([]);
	});

	it("计数只统计未清除的条目", () => {
		const counts = summarizeBgTasks(collectBgTasks([running, completed, failed], new Set(["a2"])));
		expect(counts).toEqual({ running: 1, finished: 1 });
	});
});
