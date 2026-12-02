// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from "vitest";
import { readCachedSessions, sessionsStorageKey, clearCachedSession } from "../../web/src/use-chat.js";
import {
	readCachedConversations,
	writeCachedConversations,
	writeCachedSessions,
} from "../../web/src/state/chat/session-cache.js";

describe("sessionsStorageKey and readCachedSessions (#439)", () => {
	beforeEach(() => {
		localStorage.clear();
	});

	it("sessionsStorageKey 根据 cwd 区分不同的 localStorage key", () => {
		const keyA = sessionsStorageKey("/proj/a");
		const keyB = sessionsStorageKey("/proj/b");
		expect(keyA).not.toBe(keyB);
		expect(keyA).toContain("/proj/a");
	});

	it("readCachedSessions 根据指定 cwd 返回隔离的会话列表", () => {
		const keyA = sessionsStorageKey("/proj/a");
		const keyB = sessionsStorageKey("/proj/b");

		const sessA = [{ path: "/proj/a/s1.jsonl", name: "sa", firstMessage: "m1", messageCount: 1, modified: 1 }];
		const sessB = [{ path: "/proj/b/s2.jsonl", name: "sb", firstMessage: "m2", messageCount: 1, modified: 2 }];

		localStorage.setItem(keyA, JSON.stringify(sessA));
		localStorage.setItem(keyB, JSON.stringify(sessB));

		expect(readCachedSessions("/proj/a")).toEqual(sessA);
		expect(readCachedSessions("/proj/b")).toEqual(sessB);
		expect(readCachedSessions("/proj/non-existent")).toEqual([]);
	});

	it("clearCachedSession 只清除对应 cwd 下的缓存", () => {
		const keyA = sessionsStorageKey("/proj/a");
		const sessA = [
			{ path: "/proj/a/s1.jsonl", name: "sa1", firstMessage: "m1", messageCount: 1, modified: 1 },
			{ path: "/proj/a/s2.jsonl", name: "sa2", firstMessage: "m2", messageCount: 1, modified: 2 },
		];
		localStorage.setItem(keyA, JSON.stringify(sessA));

		clearCachedSession("/proj/a/s1.jsonl", "/proj/a");
		const updated = readCachedSessions("/proj/a");
		expect(updated).toHaveLength(1);
		expect(updated[0].path).toBe("/proj/a/s2.jsonl");
	});

	it("readCachedSessions 在未指定 engine 或跨 engine 时支持智能降级命中", () => {
		const keyPi = sessionsStorageKey("/proj/c", "pi");
		const sessC = [{ path: "/proj/c/s1.jsonl", name: "sc", firstMessage: "hello", messageCount: 1, modified: 1 }];
		localStorage.setItem(keyPi, JSON.stringify(sessC));

		expect(readCachedSessions("/proj/c")).toEqual(sessC);
		expect(readCachedSessions("/proj/c", "default")).toEqual(sessC);
	});

	it("readCachedSessions 优先读取 all 缓存，writeCachedSessions(..., 'all') 会清理旧 engine 缓存", () => {
		const oldPi = [{ path: "/proj/d/old.jsonl", name: "old", firstMessage: "old", messageCount: 1, modified: 1 }];
		const freshAll = [{ path: "/proj/d/new.jsonl", name: "new", firstMessage: "new", messageCount: 1, modified: 2 }];
		localStorage.setItem(sessionsStorageKey("/proj/d", "pi"), JSON.stringify(oldPi));
		localStorage.setItem(sessionsStorageKey("/proj/d", "all"), JSON.stringify(freshAll));

		expect(readCachedSessions("/proj/d")).toEqual(freshAll);

		writeCachedSessions("/proj/d", freshAll, "all");
		expect(localStorage.getItem(sessionsStorageKey("/proj/d", "pi"))).toBeNull();
		expect(readCachedSessions("/proj/d")).toEqual(freshAll);
	});

	it("readCachedConversations / writeCachedConversations 持久化运行态摘要", () => {
		expect(readCachedConversations()).toEqual({ conversations: [], elsewhere: [], activeConversationId: "" });
		const snapshot = {
			conversations: [
				{ id: "c1", cwd: "/proj/d", title: "running", isStreaming: false, messageCount: 2, modified: 10 },
			] as any,
			elsewhere: [] as any,
			activeConversationId: "c1",
		};
		writeCachedConversations(snapshot);
		expect(readCachedConversations()).toEqual(snapshot);
	});
});
