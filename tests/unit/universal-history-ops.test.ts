import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	BaseAgentDriver,
	UniversalSession,
	UniversalSessionStore,
	type AgentCapabilities,
	type AgentEventSink,
} from "../../server/universal/index.js";
import type { PromptAttachment } from "../../server/protocol.js";

class StubHistoryDriver extends BaseAgentDriver {
	readonly id = "stub-acp";
	readonly name = "StubACP";
	readonly capabilities: AgentCapabilities = {
		supportsTreeFork: true,
		supportsHistoryEdit: true,
		supportsModelSwitch: false,
		supportsThinkingLevels: false,
		supportsAskUser: false,
	};
	sessionId = "";
	nextSeq = 1;
	forkReturns = "";
	prompts: Array<{ prompt: string; resumedSessionId: string }> = [];

	async createSession(): Promise<string> {
		this.sessionId = "";
		return "";
	}

	async resumeSession(sessionId: string): Promise<void> {
		this.sessionId = sessionId;
	}

	override async forkSession(_sessionId: string): Promise<string> {
		return this.forkReturns;
	}

	async sendPrompt(prompt: string, _attachments: PromptAttachment[] | undefined, sink: AgentEventSink): Promise<void> {
		const resumed = this.sessionId;
		if (!this.sessionId) {
			this.sessionId = `drv-sess-${this.nextSeq++}`;
			sink.onSessionStarted?.(this.sessionId);
		}
		this.prompts.push({ prompt, resumedSessionId: resumed });
		sink.onTextDelta(`reply:${prompt.split("\n").pop()}`);
		sink.onTurnComplete();
	}

	async abort(): Promise<void> {}
	dispose(): void {}
}

const tempDirs: string[] = [];
// Windows 上会话/存储的文件句柄释放有延迟：直接 rmSync 会 EPERM，按仓库惯例带重试。
afterEach(async () => {
	while (tempDirs.length > 0) {
		await rm(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	}
});

function createSession(forkReturns = "") {
	const dir = mkdtempSync(join(tmpdir(), "pi-universal-history-"));
	tempDirs.push(dir);
	const drivers: StubHistoryDriver[] = [];
	const makeDriver = (cwd: string) => {
		const drv = new StubHistoryDriver(cwd);
		drv.forkReturns = forkReturns;
		drivers.push(drv);
		return drv;
	};
	const store = new UniversalSessionStore(dir, "agy");
	const driver = makeDriver(dir);
	const session = new UniversalSession({
		clientId: "test-client",
		cwd: dir,
		dataDir: dir,
		send: () => {},
		store,
		driver,
		driverFactory: makeDriver,
		engine: "agy",
	});
	return { session, drivers, dir };
}

describe("UniversalSession history operations (fork / rollback / retry / edit)", () => {
	it("rebuilds context into a fresh engine session after rollback", async () => {
		const { session, drivers } = createSession();
		await session.prompt("turn one");
		await session.prompt("turn two");
		const messages = (session as any).activeConv.messages;
		const secondUser = messages.filter((m: any) => m.role === "user")[1];

		await session.rollbackSession(secondUser.id);
		expect((session as any).activeConv.driverSessionId).toBeUndefined();
		expect((session as any).activeConv.pendingContextRebuild).toBe(true);

		await session.prompt("turn two revised");
		const lastCall = drivers[0]!.prompts.at(-1)!;
		expect(lastCall.resumedSessionId).toBe("");
		expect(lastCall.prompt).toContain("Previous conversation context:");
		expect(lastCall.prompt).toContain("[user] turn one");
		expect(lastCall.prompt).not.toContain("turn two\n");
		expect(lastCall.prompt).toContain("turn two revised");
		session.dispose();
	});

	it("falls back to context-rebuilt branching when driver forkSession returns empty string", async () => {
		const { session, drivers } = createSession("");
		await session.prompt("base question");
		const firstAssistant = (session as any).activeConv.messages.find((m: any) => m.role === "assistant");

		await session.forkSession(firstAssistant.id, "at");
		expect((session as any).activeConv.driverSessionId).toBeUndefined();
		expect((session as any).activeConv.pendingContextRebuild).toBe(true);

		await session.prompt("branch follow up");
		const forkDriver = drivers.at(-1)!;
		const call = forkDriver.prompts.at(-1)!;
		expect(call.resumedSessionId).toBe("");
		expect(call.prompt).toContain("Previous conversation context:");
		expect(call.prompt).toContain("[user] base question");
		expect(call.prompt).toContain("branch follow up");
		session.dispose();
	});

	it("uses native forkSession id on tail fork and rebuilds context on mid-history fork", async () => {
		const { session, drivers } = createSession("native-forked-id");
		await session.prompt("q1");
		await session.prompt("q2");
		const msgs = (session as any).activeConv.messages;
		const tailMsg = msgs.at(-1);
		const firstAssistant = msgs.find((m: any) => m.role === "assistant");

		// Tail fork uses native forked session id
		await session.forkSession(tailMsg.id, "at");
		expect((session as any).activeConv.driverSessionId).toBe("native-forked-id");
		expect((session as any).activeConv.pendingContextRebuild).toBeFalsy();

		// Mid-history fork must NOT reuse tail fork; it rebuilds context instead
		await session.forkSession(firstAssistant.id, "at");
		expect((session as any).activeConv.driverSessionId).toBeUndefined();
		expect((session as any).activeConv.pendingContextRebuild).toBe(true);
		await session.prompt("from middle");
		const midDriver = drivers.at(-1)!;
		expect(midDriver.prompts.at(-1)!.prompt).toContain("[user] q1");
		expect(midDriver.prompts.at(-1)!.prompt).not.toContain("[user] q2");
		session.dispose();
	});

	it("retryLast truncates the last turn cleanly instead of duplicating user messages", async () => {
		const { session, drivers } = createSession();
		await session.prompt("first");
		await session.prompt("second");
		await session.retryLast();

		const userMessages = (session as any).activeConv.messages.filter((m: any) => m.role === "user");
		expect(userMessages).toHaveLength(2);
		const retryCall = drivers[0]!.prompts.at(-1)!;
		expect(retryCall.resumedSessionId).toBe("");
		expect(retryCall.prompt).toContain("[user] first");
		expect(retryCall.prompt).toContain("second");
		session.dispose();
	});
});
