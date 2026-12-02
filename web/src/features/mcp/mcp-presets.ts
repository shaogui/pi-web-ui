import { MCP_MARKETS } from "../../mcp-catalog";
import type { McpExposure, McpScope, UiMcpServer } from "../../types";

export type McpMarketCategoryFilter = "all" | "cn" | "marketplace" | "community" | "official";

/** Selectable server default exposure: empty string removes the field (pi codemode default). */
export type McpExposureChoice = "" | Exclude<McpExposure, "codemode">;

export interface McpOAuthLoginState {
	reqId: string;
	name: string;
}

export interface McpDeleteConfirmState {
	name: string;
	scope: McpScope;
}

export interface McpPresetTemplate {
	id: string;
	label: string;
	description: string;
	transport: "stdio" | "http";
	command?: string;
	args?: string[];
	env?: Array<{ key: string; value: string }>;
	url?: string;
}

export const MCP_PRESETS: McpPresetTemplate[] = [
	{
		id: "custom",
		label: "mcpPresetCustom",
		description: "mcpPresetCustomDesc",
		transport: "stdio",
	},
	{
		id: "filesystem",
		label: "mcpPresetFilesystem",
		description: "mcpPresetFilesystemDesc",
		transport: "stdio",
		command: "npx",
		args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
	},
	{
		id: "fetch",
		label: "mcpPresetFetch",
		description: "mcpPresetFetchDesc",
		transport: "stdio",
		command: "uvx",
		args: ["mcp-server-fetch"],
	},
	{
		id: "memory",
		label: "mcpPresetMemory",
		description: "mcpPresetMemoryDesc",
		transport: "stdio",
		command: "npx",
		args: ["-y", "@modelcontextprotocol/server-memory"],
	},
	{
		id: "github",
		label: "mcpPresetGithub",
		description: "mcpPresetGithubDesc",
		transport: "stdio",
		command: "npx",
		args: ["-y", "@modelcontextprotocol/server-github"],
		env: [{ key: "GITHUB_PERSONAL_ACCESS_TOKEN", value: "" }],
	},
	{
		id: "sqlite",
		label: "mcpPresetSqlite",
		description: "mcpPresetSqliteDesc",
		transport: "stdio",
		command: "uvx",
		args: ["mcp-server-sqlite", "--db-path", "./app.db"],
	},
];

export function exposureChoice(server: UiMcpServer | undefined): McpExposureChoice {
	const exposure = server?.exposure;
	return exposure === "direct" || exposure === "deferred" || exposure === "hidden" ? exposure : "";
}

export function filterMcpMarkets(category: McpMarketCategoryFilter, search: string) {
	const q = search.trim().toLowerCase();
	return MCP_MARKETS.filter((item) => {
		if (category === "cn" && item.region !== "cn") return false;
		if (category === "marketplace" && item.category !== "marketplace") return false;
		if (category === "community" && item.category !== "community") return false;
		if (category === "official" && item.category !== "official" && item.category !== "directory") {
			return false;
		}

		if (!q) return true;
		const matchName = item.name.toLowerCase().includes(q) || item.nameZh.toLowerCase().includes(q);
		const matchDesc = item.description.toLowerCase().includes(q) || item.descriptionZh.toLowerCase().includes(q);
		const matchUrl = item.url.toLowerCase().includes(q);
		const matchTags = item.tags?.some((tag) => tag.toLowerCase().includes(q));
		return matchName || matchDesc || matchUrl || matchTags;
	});
}
