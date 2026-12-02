import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conversationTitle } from "../../packages/keel/src/agent-formatters.js";
import { renameSessionFile, readSessionName } from "../../packages/keel/src/adapters/sdk/session-info.js";
import {
	createConversationDispatchHandlers,
	type ConversationDispatchOptions,
} from "../../packages/keel/src/app/conversation-handlers.js";
import { restoreTranscriptTitle } from "../../packages/keel/src/app/host-frames.js";
import { Conversation, ConversationRegistry } from "../../packages/keel/src/kernel/conversation/index.js";
import type { ServerMessage } from "../../server/protocol.js";

const HEADER = { type: "session", version: 3, id: "s1", timestamp: "2024-01-01T00:00:00Z", cwd: "/work/demo" };
const NOW = 1_750_000_000_000;

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "pi-conversation-rename-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

async function sessionFile(): Promise<string> {
	const file = join(dir, "session.jsonl");
	await writeFile(
		file,
		`${JSON.stringify(HEADER)}\n${JSON.stringify({
			type: "message",
			id: "u1",
			parentId: null,
			timestamp: "2024-01-01T00:00:01Z",
			message: { role: "user", content: "原来的问题", timestamp: 1_700_000_001_000 },
		})}\n`,
		"utf8",
	);
	return file;
}

function harness(sessionFile?: string, overrides: Partial<ConversationDispatchOptions> = {}) {
	const registry = new ConversationRegistry<Conversation>();
	const conversation = registry.add(
		new Conversation({
			id: "conv-1",
			clientId: "client-1",
			cwd: "/work/demo",
			kind: "user",
			createdAt: 1,
			title: "旧标题",
			...(sessionFile ? { sessionFile } : {}),
		}),
	);
	registry.activate(conversation.id);
	const sent: ServerMessage[] = [];
	const calls = { conversations: 0, snapshot: 0, refreshed: [] as string[] };
	const options: ConversationDispatchOptions = {
		registry,
		transport: { send: (message) => void sent.push(message), isClosed: () => false },
		cwd: () => "/work/demo",
		now: () => NOW,
		requestSnapshot: () => void calls.snapshot++,
		pushConversations: () => void calls.conversations++,
		persistSessionTitle: (file, title) => renameSessionFile({ sessionFile: file, title }),
		refreshSessionsFor: async (cwd) => void calls.refreshed.push(cwd),
		...overrides,
	};
	return { handlers: createConversationDispatchHandlers(options), conversation, sent, calls };
}

function fakeSession(name?: string, messages: unknown[] = []): AgentSession {
	return {
		sessionManager: { getSessionName: () => name },
		agent: { state: { messages } },
	} as unknown as AgentSession;
}

describe("#1044 · 打开中的对话重命名", () => {
	it("标题先写入转录，再更新内存并刷新所属项目的历史列表", async () => {
		const file = await sessionFile();
		const h = harness(file);

		await h.handlers.renameConversation("conv-1", "  新标题\n第二行  ");

		expect(h.conversation.meta.title).toBe("新标题 第二行");
		expect(h.conversation.meta.lastActiveAt).toBe(NOW);
		expect(await readSessionName(file)).toBe("新标题 第二行");
		expect(h.calls).toEqual({ conversations: 1, snapshot: 1, refreshed: ["/work/demo"] });
		expect(h.sent).toEqual([]);
	});

	it("写盘失败保留旧标题，不推成功帧，并给出双语错误提示", async () => {
		const file = await sessionFile();
		const persistSessionTitle = vi.fn(async () => {
			throw new Error("disk full");
		});
		const h = harness(file, { persistSessionTitle });

		await expect(h.handlers.renameConversation("conv-1", "新标题")).resolves.toBeUndefined();

		expect(h.conversation.meta.title).toBe("旧标题");
		expect(h.conversation.meta.lastActiveAt).toBe(1);
		expect(h.calls).toEqual({ conversations: 0, snapshot: 0, refreshed: [] });
		expect(h.sent).toEqual([
			{
				type: "notice",
				level: "error",
				text: "重命名未保存：disk full",
				textEn: "Could not save the new conversation name: disk full",
			},
		]);
	});

	it("标题落盘成功但历史刷新失败时保留新标题，并明确提示列表未刷新", async () => {
		const file = await sessionFile();
		const h = harness(file, {
			refreshSessionsFor: async () => {
				throw new Error("scan failed");
			},
		});

		await h.handlers.renameConversation("conv-1", "新标题");

		expect(h.conversation.meta.title).toBe("新标题");
		expect(await readSessionName(file)).toBe("新标题");
		expect(h.sent).toEqual([
			{
				type: "notice",
				level: "warning",
				text: "标题已保存，但历史列表刷新失败：scan failed",
				textEn: "The new name was saved, but refreshing the session list failed: scan failed",
			},
		]);
	});

	it("尚未落盘的新对话仍只改内存，不尝试创建转录", async () => {
		const persistSessionTitle = vi.fn();
		const h = harness(undefined, { persistSessionTitle });

		await h.handlers.renameConversation("conv-1", "新标题");

		expect(h.conversation.meta.title).toBe("新标题");
		expect(persistSessionTitle).not.toHaveBeenCalled();
		expect(h.calls.refreshed).toEqual([]);
	});
});

describe("#1044 · 重启后恢复转录标题", () => {
	it("显式会话名优先于首条用户消息", () => {
		const registry = new ConversationRegistry<Conversation>();
		const conversation = registry.add(
			new Conversation({
				id: "conv-1",
				clientId: "client-1",
				cwd: "/work/demo",
				kind: "user",
				createdAt: 1,
				sessionFile: "/sessions/s1.jsonl",
			}),
		);

		expect(
			restoreTranscriptTitle(
				conversation,
				conversationTitle(fakeSession("持久化标题", [{ role: "user", content: "首条问题" }])),
				NOW,
			),
		).toBe(true);
		expect(conversation.meta.title).toBe("持久化标题");
		expect(conversation.meta.lastActiveAt).toBe(NOW);
	});

	it("没有显式会话名时从首条用户消息恢复标题", () => {
		const registry = new ConversationRegistry<Conversation>();
		const conversation = registry.add(
			new Conversation({
				id: "conv-1",
				clientId: "client-1",
				cwd: "/work/demo",
				kind: "user",
				createdAt: 1,
				sessionFile: "/sessions/s1.jsonl",
			}),
		);

		expect(
			restoreTranscriptTitle(
				conversation,
				conversationTitle(fakeSession(undefined, [{ role: "user", content: "首条问题" }])),
				NOW,
			),
		).toBe(true);
		expect(conversation.meta.title).toBe("首条问题");
	});

	it("已有明确标题不被转录覆盖", () => {
		const registry = new ConversationRegistry<Conversation>();
		const conversation = registry.add(
			new Conversation({
				id: "conv-1",
				clientId: "client-1",
				cwd: "/work/demo",
				kind: "user",
				createdAt: 1,
				title: "明确标题",
				sessionFile: "/sessions/s1.jsonl",
			}),
		);

		expect(restoreTranscriptTitle(conversation, conversationTitle(fakeSession("转录标题")), NOW)).toBe(false);
		expect(conversation.meta.title).toBe("明确标题");
		expect(conversation.meta.lastActiveAt).toBe(1);
	});
});
