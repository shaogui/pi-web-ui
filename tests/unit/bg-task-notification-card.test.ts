// @vitest-environment jsdom
/**
 * 聊天里不再出现原始 `<background-task-notification>` 正文（issue #1061）：
 * 插件投递的 custom 消息必须渲染成结构化通知卡 —— 任务名 / 状态 / 输出文件可读，
 * 给模型看的 XML 标签一个都不许漏到界面上。
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { Message } from "../../web/src/components/Message.js";
import { LanguageProvider } from "../../web/src/i18n.js";
import type { UiMessage } from "../../web/src/types.js";

const NOTIFICATION = [
	"<background-task-notification>",
	"  <task-id>b1a2b3c4</task-id>",
	"  <task-name>build web</task-name>",
	"  <status>completed</status>",
	"  <exit-code>0</exit-code>",
	"  <output-file>/repo/.pi/tasks/s1-b1a2b3c4.output</output-file>",
	"  <summary>Background task &quot;build web&quot; completed</summary>",
	"  <guidance>Do not call bg_status to reconfirm.</guidance>",
	"</background-task-notification>",
].join("\n");

const message = {
	id: "custom-1",
	role: "custom",
	customType: "background-task-notification",
	content: [{ type: "text", text: NOTIFICATION }],
	details: {
		id: "b1a2b3c4",
		name: "build web",
		command: "npm run build",
		status: "completed",
		outputPath: "/repo/.pi/tasks/s1-b1a2b3c4.output",
		cwd: "/repo",
		startTime: 1_000,
		endTime: 2_000,
		exitCode: 0,
		bytesWritten: 12,
		isAgent: false,
		surviveReload: false,
		notified: true,
		notifyOnCompletion: true,
		triggerOnCompletion: true,
	},
	timestamp: 2_000,
} as unknown as UiMessage;

function renderMessage() {
	const container = document.createElement("div");
	document.body.appendChild(container);
	const root = createRoot(container);
	act(() => {
		root.render(
			createElement(
				LanguageProvider,
				null,
				createElement(Message, {
					message,
					toolResults: new Map(),
					liveOutputs: new Map(),
					toolStatuses: new Map(),
					streaming: false,
					isLast: false,
				}),
			),
		);
	});
	return {
		container,
		cleanup: () => {
			act(() => root.unmount());
			container.remove();
		},
	};
}

describe("后台任务完成通知卡", () => {
	it("渲染结构化卡片，原始 XML 标签一个都不漏到界面", () => {
		const { container, cleanup } = renderMessage();
		try {
			const text = container.textContent ?? "";
			expect(text).not.toContain("<background-task-notification>");
			expect(text).not.toContain("<task-id>");
			expect(text).not.toContain("</background-task-notification>");
			expect(text).not.toContain("<guidance>");
			// 卡片里该有的：任务名、任务 id、状态、输出文件路径。
			expect(text).toContain("build web");
			expect(text).toContain("b1a2b3c4");
			expect(text).toContain("/repo/.pi/tasks/s1-b1a2b3c4.output");
			expect(container.querySelector(".bgn")?.getAttribute("data-bg-task-id")).toBe("b1a2b3c4");
			expect(container.querySelector(".bgn-status")?.textContent).toBe("completed");
		} finally {
			cleanup();
		}
	});

	it("展开才显示 summary/guidance 原文", () => {
		const { container, cleanup } = renderMessage();
		try {
			expect(container.querySelector(".bgn-detail")).toBeNull();
			const toggle = container.querySelector<HTMLButtonElement>(".bgn-toggle");
			expect(toggle).not.toBeNull();
			act(() => toggle!.click());
			const detail = container.querySelector(".bgn-detail");
			expect(detail?.textContent).toContain('Background task "build web" completed');
			expect(detail?.textContent).toContain("Do not call bg_status to reconfirm.");
		} finally {
			cleanup();
		}
	});
});
