import { getMcpToolServer } from "./mcp-bridge.js";
import type { UiBridgedToolInfo, UiToolBridgeConfig } from "./protocol.js";

export type ToolBridgeCandidateSource = UiBridgedToolInfo["source"] | "mcp";

export interface ToolBridgeCandidate {
	name: string;
	label?: string;
	description?: string;
	source: ToolBridgeCandidateSource;
	pluginId?: string;
	raw?: object;
}

const ENGINE_NATIVE_TOOLS: readonly ToolBridgeCandidate[] = [
	{ name: "read", description: "Read files", source: "engine" },
	{ name: "write", description: "Write files", source: "engine" },
	{ name: "edit", description: "Edit files", source: "engine" },
	{ name: "bash", description: "Run shell commands", source: "engine" },
];

export function collectToolBridgeCandidates(
	hostTools: readonly unknown[],
	extraToolGroups: readonly (readonly unknown[])[],
): ToolBridgeCandidate[] {
	const items: ToolBridgeCandidate[] = [];
	const seen = new Set<string>();
	for (const tool of ENGINE_NATIVE_TOOLS) {
		seen.add(tool.name);
		items.push(tool);
	}
	const add = (raw: unknown, fallback: "host" | "plugin") => {
		if (!raw || typeof raw !== "object") return;
		const tool = raw as {
			name?: unknown;
			label?: unknown;
			description?: unknown;
			execute?: unknown;
			pluginId?: unknown;
		};
		if (
			typeof tool.name !== "string" ||
			!tool.name ||
			typeof tool.description !== "string" ||
			typeof tool.execute !== "function"
		)
			return;
		if (seen.has(tool.name)) return;
		seen.add(tool.name);
		const serverName = getMcpToolServer(raw);
		const pluginId = typeof tool.pluginId === "string" && tool.pluginId ? tool.pluginId : undefined;
		let source: ToolBridgeCandidateSource = fallback;
		if (serverName || tool.name.startsWith("mcp__")) source = "mcp";
		else if (pluginId) source = "plugin";
		items.push({
			name: tool.name,
			...(typeof tool.label === "string" && tool.label ? { label: tool.label } : {}),
			description: tool.description,
			source,
			...(source === "plugin" && pluginId ? { pluginId } : {}),
			raw,
		});
	};
	for (const tool of hostTools) add(tool, "host");
	for (const group of extraToolGroups) {
		for (const tool of group) add(tool, "plugin");
	}
	return items;
}

export function toolBridgeInventory(candidates: readonly ToolBridgeCandidate[]): UiBridgedToolInfo[] {
	return candidates
		.filter((tool): tool is ToolBridgeCandidate & { source: UiBridgedToolInfo["source"] } => tool.source !== "mcp")
		.map(({ name, label, description, source, pluginId }) => ({
			name,
			...(label ? { label } : {}),
			...(description ? { description } : {}),
			source,
			...(pluginId ? { pluginId } : {}),
		}));
}

export function selectToolBridgeCandidates(
	candidates: readonly ToolBridgeCandidate[],
	config: UiToolBridgeConfig,
): ToolBridgeCandidate[] {
	if (!config.enabled) return [];
	const disabledHost = new Set(config.disabledHostTools);
	const disabledPlugin = new Set(config.disabledPluginTools);
	return candidates.filter((tool) => {
		if (tool.source === "host") return !disabledHost.has(tool.name);
		if (tool.source === "plugin") return !disabledPlugin.has(tool.name);
		return false;
	});
}
