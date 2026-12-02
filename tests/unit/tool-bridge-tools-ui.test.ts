import { describe, expect, it } from "vitest";
import {
	isToolBridgeToolEnabled,
	setToolBridgeToolsEnabled,
	toggleToolBridgeTool,
} from "../../web/src/components/settings/ToolBridgeSettings.js";
import type { UiBridgedToolInfo, UiToolBridgeState } from "../../web/src/types.js";

const state: UiToolBridgeState = {
	engine: "codex",
	enabled: true,
	disabledHostTools: ["browser_page"],
	disabledPluginTools: ["plugin_echo"],
	supported: true,
	transport: "http-mcp",
	tools: [],
};
const host = { name: "browser_page", source: "host" } as UiBridgedToolInfo;
const plugin = { name: "plugin_echo", source: "plugin" } as UiBridgedToolInfo;
const mcp = { name: "mcp__demo__ping", source: "plugin" } as UiBridgedToolInfo;
const native = { name: "read", source: "engine" } as UiBridgedToolInfo;

describe("tool bridge controls", () => {
	it("uses the existing host and plugin disable funnels", () => {
		expect(isToolBridgeToolEnabled(host, state)).toBe(false);
		expect(isToolBridgeToolEnabled(plugin, state)).toBe(false);
		expect(isToolBridgeToolEnabled(mcp, state)).toBe(true);
		expect(toggleToolBridgeTool(host, true, state)).toEqual({
			engine: "codex",
			enabled: true,
			disabledHostTools: [],
			disabledPluginTools: ["plugin_echo"],
		});
		expect(toggleToolBridgeTool(mcp, false, state)).toEqual({
			engine: "codex",
			enabled: true,
			disabledHostTools: ["browser_page"],
			disabledPluginTools: ["plugin_echo", "mcp__demo__ping"],
		});
	});

	it("locks engine-native tools and bulk changes only requested bridge tools", () => {
		expect(toggleToolBridgeTool(native, false, state)).toEqual({
			engine: "codex",
			enabled: true,
			disabledHostTools: ["browser_page"],
			disabledPluginTools: ["plugin_echo"],
		});
		expect(setToolBridgeToolsEnabled([host, mcp, native], true, state)).toEqual({
			engine: "codex",
			enabled: true,
			disabledHostTools: [],
			disabledPluginTools: ["plugin_echo"],
		});
		expect(setToolBridgeToolsEnabled([plugin, mcp], false, state)).toEqual({
			engine: "codex",
			enabled: true,
			disabledHostTools: ["browser_page"],
			disabledPluginTools: ["plugin_echo", "mcp__demo__ping"],
		});
	});
});
