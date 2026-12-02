import type { McpManageToolHost } from "./mcp-agent-tool.js";
import type { McpBridge } from "./mcp-bridge.js";
import { checkMcpServer, deleteMcpServer, installMcpServer, listAllMcpServers } from "./mcp-manager.js";
import type { McpScope } from "./protocol.js";

/**
 * `mcp_manage` 的宿主实现工厂（**按引擎各建一份，不共用实例**）。
 *
 * pi 与 DSH 各自管自己的 MCP 配置与连接域（`McpProjectRuntimeRegistry` / DSH 的
 * `mcpProjects`），Claude/Codex 的 MCP 由各自 CLI 管，压根不挂这件工具。这里只把
 * 「写 mcp.json → 重载连接域 → 广播清单」这条顺序写一遍，引擎差异通过回调注入：
 *
 * - `bridge()`：当前 cwd 的连接域（`peekBridge`；缺省 = 只读配置文件）；
 * - `reload(scope)`：让该作用域重新加载（pi / DSH 各自的连接域）；
 * - `afterChange()`：把新清单推给客户端（pi 走 `reloadMcp`，DSH 走 `broadcastMcpServers`）。
 */
export interface McpManageHostOptions {
	agentDir: string;
	dataDir: string;
	cwd: string;
	bridge?: () => McpBridge | undefined;
	prepare?: () => Promise<unknown>;
	reload?: (scope: McpScope) => Promise<void>;
	afterChange?: () => void | Promise<void>;
}

export function createMcpManageToolHost(options: McpManageHostOptions): McpManageToolHost {
	const base = () => ({
		agentDir: options.agentDir,
		cwd: options.cwd,
		dataDir: options.dataDir,
		bridge: options.bridge?.(),
	});
	const list = () => listAllMcpServers(base());

	return {
		listServers: () => list(),
		checkServer: (query: string) => checkMcpServer({ ...base(), query }),
		async installServer(spec) {
			await options.prepare?.();
			const res = await installMcpServer({ ...base(), spec });
			if (res.ok) {
				await options.reload?.(res.scope ?? "project");
				// 把刚装好的连接域健康 / 工具清单补回结果里（与 UI 的 save 口径一致）。
				const server = list().servers.find((s) => s.name === res.name && s.scope === res.scope);
				if (server) Object.assign(res, { server, status: server.status, tools: server.tools, error: server.error });
				await options.afterChange?.();
			}
			return res;
		},
		async removeServer(name: string, scope?: McpScope) {
			const targetScope: McpScope = scope ?? checkMcpServer({ ...base(), query: name }).server?.scope ?? "project";
			const res = await deleteMcpServer({ ...base(), name, scope: targetScope });
			if (res.ok) {
				await options.reload?.(targetScope);
				await options.afterChange?.();
			}
			return res;
		},
		async reloadServers() {
			await options.reload?.("global");
			await options.afterChange?.();
			return { servers: list().servers };
		},
	};
}
