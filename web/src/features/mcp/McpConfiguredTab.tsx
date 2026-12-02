import { FiPlus, FiServer, FiShoppingBag } from "react-icons/fi";
import { CopyButton } from "../../components/copy-button";
import { useT } from "../../i18n";
import type { McpScope, UiMcpServer } from "../../types";
import { MCP_PRESETS, type McpDeleteConfirmState } from "./mcp-presets";
import { McpServerCard } from "./McpServerCard";

interface McpConfiguredTabProps {
	servers: UiMcpServer[];
	filteredServers: UiMcpServer[];
	scopeFilter: "all" | McpScope;
	globalCount: number;
	projectCount: number;
	globalPath: string;
	projectPath: string;
	expandedTools: Record<string, boolean>;
	loginActive: boolean;
	onScopeFilterChange: (scope: "all" | McpScope) => void;
	onBrowseMarket: () => void;
	onOpenNewModal: (scope: McpScope, presetId?: string) => void;
	onToggleToolsExpand: (key: string) => void;
	onStartLogin: (server: UiMcpServer) => void;
	onToggleServer: (server: UiMcpServer) => void;
	onEditServer: (server: UiMcpServer) => void;
	onRequestDelete: (target: McpDeleteConfirmState) => void;
}

export function McpConfiguredTab({
	servers,
	filteredServers,
	scopeFilter,
	globalCount,
	projectCount,
	globalPath,
	projectPath,
	expandedTools,
	loginActive,
	onScopeFilterChange,
	onBrowseMarket,
	onOpenNewModal,
	onToggleToolsExpand,
	onStartLogin,
	onToggleServer,
	onEditServer,
	onRequestDelete,
}: McpConfiguredTabProps) {
	const t = useT();

	return (
		<>
			<div className="mcp-meta-card">
				<div className="mcp-scope-filter">
					<button
						type="button"
						className={`mcp-scope-btn${scopeFilter === "all" ? " active" : ""}`}
						onClick={() => onScopeFilterChange("all")}
					>
						{t("mcpFilterAll")}
						<span className="mcp-filter-count">{servers.length}</span>
					</button>
					<button
						type="button"
						className={`mcp-scope-btn${scopeFilter === "global" ? " active" : ""}`}
						onClick={() => onScopeFilterChange("global")}
					>
						{t("mcpFilterGlobal")}
						<span className="mcp-filter-count">{globalCount}</span>
					</button>
					<button
						type="button"
						className={`mcp-scope-btn${scopeFilter === "project" ? " active" : ""}`}
						onClick={() => onScopeFilterChange("project")}
					>
						{t("mcpFilterProject")}
						<span className="mcp-filter-count">{projectCount}</span>
					</button>
				</div>
				<div className="mcp-paths-summary">
					{globalPath && (
						<div className="mcp-path-row">
							<span className="mcp-path-label">{t("mcpGlobalPath")}:</span>
							<code className="mcp-path-text" title={globalPath}>
								{globalPath}
							</code>
							<CopyButton text={globalPath} />
						</div>
					)}
					{projectPath && (
						<div className="mcp-path-row">
							<span className="mcp-path-label">{t("mcpProjectPath")}:</span>
							<code className="mcp-path-text" title={projectPath}>
								{projectPath}
							</code>
							<CopyButton text={projectPath} />
						</div>
					)}
				</div>
			</div>

			{filteredServers.length === 0 ? (
				<div className="mcp-empty-card">
					<div className="mcp-empty-icon">
						<FiServer />
					</div>
					<div className="mcp-empty-title">{t("mcpEmptyTitle")}</div>
					<div className="mcp-empty-desc">{t("mcpEmptyDesc")}</div>
					<div className="mcp-empty-quick-presets">
						<button type="button" className="mcp-goto-market-btn" onClick={onBrowseMarket}>
							<FiShoppingBag />
							{t("mcpBrowseMarket")}
						</button>
						<span className="mcp-quick-label">{t("mcpQuickAdd")}:</span>
						{MCP_PRESETS.filter((p) => p.id !== "custom").map((p) => (
							<button key={p.id} type="button" className="mcp-quick-btn" onClick={() => onOpenNewModal("global", p.id)}>
								<FiPlus />
								{t(p.label as Parameters<typeof t>[0])}
							</button>
						))}
					</div>
				</div>
			) : (
				<div className="mcp-servers-list">
					{filteredServers.map((s) => {
						const cardKey = `${s.scope}:${s.name}`;
						return (
							<McpServerCard
								key={cardKey}
								server={s}
								isExpanded={!!expandedTools[cardKey]}
								loginDisabled={loginActive}
								onToggleExpand={() => onToggleToolsExpand(cardKey)}
								onStartLogin={() => onStartLogin(s)}
								onToggleEnabled={() => onToggleServer(s)}
								onEdit={() => onEditServer(s)}
								onRequestDelete={() => onRequestDelete({ name: s.name, scope: s.scope })}
							/>
						);
					})}
				</div>
			)}
		</>
	);
}
