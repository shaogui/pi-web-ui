import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ClientStateStore } from "../../server/client-state.js";
import { commitSettingsPatch } from "../../server/settings-commit.js";
import { resolveToolBridgeConfig, TOOL_BRIDGE_ENGINES } from "../../server/tool-bridge-settings.js";

const dirs: string[] = [];
afterEach(() => {
	while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function store() {
	const dir = mkdtempSync(join(tmpdir(), "tool-bridge-settings-"));
	dirs.push(dir);
	return new ClientStateStore(join(dir, "client-state.json"));
}

describe("per-engine tool bridge settings", () => {
	it("falls back to legacy globals and strips external MCP tool names", () => {
		const state = store();
		state.saveSettings("c1", {
			internalMcpEnabled: false,
			disabledAgentTools: ["patch"],
			disabledPluginTools: ["plugin_echo", "mcp__demo__ping"],
		});
		for (const engine of TOOL_BRIDGE_ENGINES) {
			expect(resolveToolBridgeConfig(state.getSettings("c1"), engine)).toEqual({
				enabled: false,
				disabledHostTools: ["patch"],
				disabledPluginTools: ["plugin_echo"],
			});
		}
	});

	it("persists independent engine configs without changing pi globals", () => {
		const state = store();
		state.saveSettings("c1", {
			internalMcpEnabled: true,
			disabledAgentTools: ["patch"],
			disabledPluginTools: ["plugin_echo"],
		});
		commitSettingsPatch(
			state,
			"c1",
			{
				toolBridge: {
					engine: "codex",
					enabled: false,
					disabledHostTools: [],
					disabledPluginTools: [],
				},
			},
			{ engine: "codex" },
		);
		expect(resolveToolBridgeConfig(state.getSettings("c1"), "codex")).toEqual({
			enabled: false,
			disabledHostTools: [],
			disabledPluginTools: [],
		});
		expect(resolveToolBridgeConfig(state.getSettings("c1"), "claude")).toEqual({
			enabled: true,
			disabledHostTools: ["patch"],
			disabledPluginTools: ["plugin_echo"],
		});
		expect(state.getSettings("c1").internalMcpEnabled).toBe(true);
		expect(state.getSettings("c1").disabledAgentTools).toEqual(["patch"]);
		expect(state.getSettings("c1").disabledPluginTools).toEqual(["plugin_echo"]);
	});

	it("survives restart with malformed entries normalized", () => {
		const path = join(mkdtempSync(join(tmpdir(), "tool-bridge-restart-")), "client-state.json");
		dirs.push(join(path, ".."));
		const first = new ClientStateStore(path);
		first.saveSettings("c1", {
			toolBridgeByEngine: {
				codex: { enabled: false, disabledHostTools: ["lsp"], disabledPluginTools: ["mcp__x__y"] },
			} as never,
		});
		const second = new ClientStateStore(path);
		expect(resolveToolBridgeConfig(second.getSettings("c1"), "codex")).toEqual({
			enabled: false,
			disabledHostTools: ["lsp"],
			disabledPluginTools: [],
		});
	});
});
