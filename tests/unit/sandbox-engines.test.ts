import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SandboxManager } from "../../server/sandbox-service.js";
import { assertEngineWorkspaceSupported } from "../../server/sandbox-engines.js";
import { UniversalSession } from "../../server/universal/universal-session.js";

describe("sandbox engine admission and execution", () => {
	let root: string, manager: SandboxManager, sandboxPath: string;
	beforeEach(async () => {
		root = mkdtempSync(join(tmpdir(), "sandbox-engines-"));
		manager = new SandboxManager(root);
		sandboxPath = (await manager.create({})).sandbox.path;
	});
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	it.each(["claude", "codex", "durable", "mock"])(
		"rejects %s in managed sandboxes but permits normal projects",
		(engine) => {
			expect(() => assertEngineWorkspaceSupported(manager, root, engine)).not.toThrow();
			expect(() => assertEngineWorkspaceSupported(manager, sandboxPath, engine)).toThrow("does not support");
			expect(() => assertEngineWorkspaceSupported(manager, join(sandboxPath, "nested"), engine)).toThrow();
		},
	);

	it("does not downgrade unknown or missing managed identity to a normal project", () => {
		const orphan = join(root, "sandboxes", "orphan");
		mkdirSync(orphan);
		expect(() => assertEngineWorkspaceSupported(manager, orphan, "claude")).toThrow();
		rmSync(join(root, "sandboxes", "registry.json"));
		expect(() => assertEngineWorkspaceSupported(manager, sandboxPath, "claude")).toThrow();
	});

	it.each(["claude", "codex", "durable"])(
		"rejects %s attachment in a sandbox before driver initialization",
		(engine) => {
			expect(
				() =>
					new UniversalSession({
						clientId: "test",
						cwd: sandboxPath,
						dataDir: root,
						engine,
						send: vi.fn(),
						store: {} as any,
						driver: { id: engine } as any,
						driverFactory: vi.fn(),
					}),
			).toThrow("does not support");
		},
	);

	it("blocks universal prompt, restore, cwd switching and subagent execution before driver calls", async () => {
		const driver = { resumeSession: vi.fn(), setCwd: vi.fn(), sendPrompt: vi.fn() };
		const session = Object.assign(Object.create(UniversalSession.prototype), {
			sandboxes: manager,
			cwd: sandboxPath,
			engine: "claude",
			activeConvId: "active",
			conversations: new Map([["active", { id: "active" }]]),
			driver,
		});
		await expect(session.prompt("run")).rejects.toThrow("does not support");
		await expect(session.switchConversation("old")).rejects.toThrow("does not support");
		await expect(session.spawnSubagent("run", "general", sandboxPath)).rejects.toThrow("does not support");
		session.cwd = root;
		await expect(session.setCwd(sandboxPath)).rejects.toThrow("does not support");
		expect(session.cwd).toBe(root);
		for (const fn of Object.values(driver)) expect(fn).not.toHaveBeenCalled();
	});

	it.each([UniversalSession])("reset fails while another owner holds an execution lease", async (Session) => {
		const send = vi.fn();
		const session = Object.assign(Object.create(Session.prototype), {
			sandboxes: manager,
			cwd: root,
			emit: send,
			emitNotice: send,
			engine: "claude",
		});
		const release = manager.acquireExecution(sandboxPath);
		try {
			await session.resetSandbox(sandboxPath);
			expect(send).toHaveBeenCalled();
			expect(JSON.stringify(send.mock.calls)).toContain("stop execution before mutation");
		} finally {
			release();
		}
	});
});
