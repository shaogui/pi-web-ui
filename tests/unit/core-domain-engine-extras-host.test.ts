import { describe, expect, it } from "vitest";
import {
	createCoreEnginePermissionMode,
	type EnginePermissionModeTarget,
} from "../../server/core-engine-extras-adapter.js";

/** 宿主那份 claude 会话的假体：一个方法（真实现是 `server/universal/universal-session.ts`）。 */
function fakeClaudeSession(): EnginePermissionModeTarget & { modes: string[] } {
	const modes: string[] = [];
	return {
		modes,
		setClaudePermissionMode: (mode) => {
			modes.push(mode);
			return Promise.resolve();
		},
	};
}

describe("server · core-engine-extras-adapter · 包现有实现", () => {
	it("setClaudePermissionMode 直接转给 universal 会话的同名方法", async () => {
		const session = fakeClaudeSession();
		const port = createCoreEnginePermissionMode({ clientId: "cl-1", engine: () => "claude", session: () => session });
		await port.setMode("acceptEdits");
		expect(session.modes).toEqual(["acceptEdits"]);
	});

	it("非 claude 引擎：setClaudePermissionMode 回可读错（codex / durable 共用同一个类，但 driver 没这个模式）", () => {
		const session = fakeClaudeSession();
		const port = createCoreEnginePermissionMode({ clientId: "cl-1", engine: () => "codex", session: () => session });
		expect(() => port.setMode("plan")).toThrow(/only available on the claude engine/);
		expect(session.modes).toEqual([]);
	});

	it("引擎对但这会话不在：说清「没有活着的会话」，不是假装成功", () => {
		const claude = createCoreEnginePermissionMode({
			clientId: "cl-1",
			engine: () => "claude",
			session: () => undefined,
		});
		expect(() => claude.setMode("plan")).toThrow(/no live claude session for this client/);
	});
});
