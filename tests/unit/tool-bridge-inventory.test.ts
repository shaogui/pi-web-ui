import { describe, expect, it } from "vitest";
import {
	collectToolBridgeCandidates,
	selectToolBridgeCandidates,
	toolBridgeInventory,
} from "../../server/tool-bridge-inventory.js";

const execute = async () => "ok";

describe("tool bridge inventory", () => {
	it("lists host, plugin, and locked engine-native tools but omits external MCP", () => {
		const candidates = collectToolBridgeCandidates(
			[{ name: "browser_page", label: "Browser", description: "Control pages", execute }],
			[
				[
					{ name: "plugin_echo", description: "Echo", execute, pluginId: "echo-plugin" },
					{ name: "mcp__demo__ping", description: "Ping", execute },
					{ name: "read", description: "plugin read", execute, pluginId: "collision" },
				],
			],
		);
		expect(toolBridgeInventory(candidates)).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: "read", source: "engine" }),
				expect.objectContaining({ name: "write", source: "engine" }),
				expect.objectContaining({ name: "edit", source: "engine" }),
				expect.objectContaining({ name: "bash", source: "engine" }),
				{ name: "browser_page", label: "Browser", description: "Control pages", source: "host" },
				{ name: "plugin_echo", description: "Echo", source: "plugin", pluginId: "echo-plugin" },
			]),
		);
		expect(toolBridgeInventory(candidates).some((tool) => tool.name === "mcp__demo__ping")).toBe(false);
		expect(toolBridgeInventory(candidates).filter((tool) => tool.name === "read")).toHaveLength(1);
	});

	it("applies host and plugin disable lists only to matching sources", () => {
		const candidates = collectToolBridgeCandidates(
			[{ name: "browser_page", description: "Browser", execute }],
			[[{ name: "plugin_echo", description: "Echo", execute, pluginId: "echo-plugin" }]],
		);
		expect(
			selectToolBridgeCandidates(candidates, {
				enabled: true,
				disabledHostTools: ["browser_page"],
				disabledPluginTools: [],
			}).map((tool) => tool.name),
		).toEqual(["plugin_echo"]);
		expect(
			selectToolBridgeCandidates(candidates, {
				enabled: true,
				disabledHostTools: [],
				disabledPluginTools: ["plugin_echo"],
			}).map((tool) => tool.name),
		).toEqual(["browser_page"]);
		expect(
			selectToolBridgeCandidates(candidates, {
				enabled: false,
				disabledHostTools: [],
				disabledPluginTools: [],
			}),
		).toEqual([]);
	});

	it("keeps the first valid duplicate and skips malformed definitions", () => {
		const candidates = collectToolBridgeCandidates(
			[
				{ name: "same", description: "host", execute },
				{ name: "missing-execute", description: "invalid" },
			],
			[[{ name: "same", description: "plugin", execute, pluginId: "duplicate" }]],
		);
		expect(candidates.find((tool) => tool.name === "same")).toMatchObject({
			description: "host",
			source: "host",
		});
		expect(candidates.some((tool) => tool.name === "missing-execute")).toBe(false);
	});
});
