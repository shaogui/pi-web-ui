import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HistoryRoots } from "../../packages/keel/src/app/history-roots.js";
import { createSessionSurface } from "../../packages/keel/src/app/session-surface.js";
import { Conversation, ConversationRegistry } from "../../packages/keel/src/kernel/conversation/index.js";
import type { ServerMessage } from "../../packages/keel/src/protocol.js";

describe("HistoryRoots · 按项目隔离 learnedRoot", () => {
	it("打开项目 A 的会话文件后切到项目 B，不会把项目 A 的会话目录串给项目 B", () => {
		let cwd = "/repo/proj-a";
		const roots = new HistoryRoots(
			() => "/data",
			() => cwd,
		);

		roots.noteSessionFile("/custom-sessions/proj-a/2026-11-29_abc.jsonl", "/repo/proj-a");
		expect(roots.root()).toBe("/custom-sessions/proj-a");
		expect(roots.rootFor("/repo/proj-a")).toBe("/custom-sessions/proj-a");

		cwd = "/repo/proj-b";
		const rootB = roots.root();
		expect(rootB).not.toBe("/custom-sessions/proj-a");
		expect(roots.rootFor("/repo/proj-b")).toBe(rootB);
		expect(roots.rootFor("/repo/proj-a")).toBe("/custom-sessions/proj-a");
	});
});

describe("SessionSurface · 行归属与重绑顺序", () => {
	it("有 sessionFile 但消息数为 0 或尚未出现在已下发历史列表中时，rowKind 保持 open", () => {
		const registry = new ConversationRegistry<Conversation>();
		const conv = new Conversation({
			id: "c1",
			clientId: "client-1",
			kind: "user",
			cwd: "/repo/a",
			sessionFile: "/sessions/a/new.jsonl",
			createdAt: 1,
		});
		registry.add(conv);
		registry.activate("c1");

		const sent: ServerMessage[] = [];
		let knownInHistory = false;
		let msgCount = 0;

		const surface = createSessionSurface({
			clientId: "client-1",
			registry,
			sessions: {
				ensure: async () => ({}),
				close: () => {},
				get: () => ({ session: { messages: new Array(msgCount).fill({}), isStreaming: false } }) as never,
			} as never,
			transport: () => ({
				send: (msg) => sent.push(msg),
				isClosed: () => false,
			}),
			cwd: () => "/repo/a",
			roots: () => [],
			setWorkspace: () => {},
			createConversation: (init) =>
				new Conversation({
					id: "c2",
					clientId: "client-1",
					kind: "user",
					cwd: init.cwd ?? "/repo/a",
					...(init.sessionFile ? { sessionFile: init.sessionFile } : {}),
					createdAt: 2,
				}),
			frames: { flush: () => {} },
			onActivated: () => {},
			notice: () => {},
			isClosed: () => false,
			hasSentHistoryRow: () => knownInHistory,
		});

		surface.conversations().push();
		let frame = sent.at(-1) as Extract<ServerMessage, { type: "conversations" }>;
		expect(frame.conversations).toEqual([]);

		// 有了消息但 sessions 帧还没下发时，仍保持 open，避免对话在空窗期消失
		msgCount = 2;
		surface.conversations().push();
		frame = sent.at(-1) as Extract<ServerMessage, { type: "conversations" }>;
		expect(frame.conversations[0]?.rowKind).toBe("open");

		// 客户端收到 sessions 帧后，才交棒给 history
		knownInHistory = true;
		surface.conversations().push();
		frame = sent.at(-1) as Extract<ServerMessage, { type: "conversations" }>;
		expect(frame.conversations[0]?.rowKind).toBe("history");
	});

	it("switchSession 跨项目重绑时，先更新 workspace 与 noteSessionFile，再 flush/pushSessions", async () => {
		const dir = mkdtempSync(join(tmpdir(), "keel-surface-rebind-"));
		const targetFile = join(dir, "target.jsonl");
		writeFileSync(
			targetFile,
			`${JSON.stringify({ type: "session", version: 3, id: "s-b", timestamp: new Date().toISOString(), cwd: "/repo/b" })}\n`,
		);
		try {
			const registry = new ConversationRegistry<Conversation>();
			const c1 = new Conversation({ id: "c1", clientId: "client-1", kind: "user", cwd: "/repo/a", createdAt: 1 });
			registry.add(c1);
			registry.activate("c1");

			let currentCwd = "/repo/a";
			const events: string[] = [];

			const surface = createSessionSurface({
				clientId: "client-1",
				registry,
				sessions: {
					ensure: async () => ({}),
					close: () => {},
					get: () => undefined,
				} as never,
				cwd: () => currentCwd,
				roots: () => [],
				setWorkspace: (cwd) => {
					currentCwd = cwd;
					events.push(`setWorkspace:${cwd}`);
				},
				noteSessionFile: (file, cwd) => {
					events.push(`noteSessionFile:${cwd}:${file}`);
				},
				createConversation: (init) => {
					const conv = new Conversation({
						id: "c2",
						clientId: "client-1",
						kind: "user",
						cwd: init.cwd ?? "/repo/a",
						...(init.sessionFile ? { sessionFile: init.sessionFile } : {}),
						createdAt: 2,
					});
					registry.add(conv);
					return conv;
				},
				frames: {
					flush: () => {
						events.push(`flush:${currentCwd}`);
					},
					pushSessions: () => {
						events.push(`pushSessions:${currentCwd}`);
					},
					pushConversations: () => {
						events.push(`pushConversations:${currentCwd}`);
					},
					pushProjects: () => {
						events.push(`pushProjects:${currentCwd}`);
					},
				},
				onActivated: (id) => events.push(`onActivated:${id}:${currentCwd}`),
				notice: (level, text) => events.push(`notice:${level}:${text}`),
				isClosed: () => false,
				isAllowedPath: () => true,
			});

			await surface.entity().switchSession(targetFile);

			const setIdx = events.indexOf("setWorkspace:/repo/b");
			const noteIdx = events.indexOf(`noteSessionFile:/repo/b:${targetFile}`);
			const flushIdx = events.indexOf("flush:/repo/b");
			const pushSessIdx = events.indexOf("pushSessions:/repo/b");

			expect(events).toContain("setWorkspace:/repo/b");
			expect(setIdx).toBeGreaterThanOrEqual(0);
			expect(noteIdx).toBeGreaterThanOrEqual(0);
			expect(flushIdx).toBeGreaterThan(setIdx);
			expect(pushSessIdx).toBeGreaterThan(setIdx);
			expect(pushSessIdx).toBeGreaterThan(noteIdx);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
