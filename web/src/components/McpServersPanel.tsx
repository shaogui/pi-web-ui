import { FiPlus, FiRefreshCw, FiServer, FiShoppingBag } from "react-icons/fi";
import { McpConfiguredTab } from "../features/mcp/McpConfiguredTab";
import { McpDeleteConfirmModal } from "../features/mcp/McpDeleteConfirmModal";
import { McpMarketTab } from "../features/mcp/McpMarketTab";
import { McpOAuthModal } from "../features/mcp/McpOAuthModal";
import { McpServerFormModal } from "../features/mcp/McpServerFormModal";
import { useMcpPanel, type McpServersPanelProps } from "../features/mcp/use-mcp-panel";
import { useT } from "../i18n";
import { MCP_MARKETS } from "../mcp-catalog";
import { HintTip } from "./HintTip";

export type { McpMarketCategoryFilter } from "../features/mcp/mcp-presets";
export type { McpServersPanelProps };

export function McpServersPanel({ settings, chat }: McpServersPanelProps) {
	const t = useT();
	const mcp = useMcpPanel({ settings, chat });

	return (
		<div className="set-section mcp-section">
			<div className="set-section-title">
				<FiServer className="set-section-icon" />
				{t("settingsMcp")}
				<HintTip text={t("settingsMcpDesc")} />
				<span className="set-count">{mcp.servers.length}</span>
				<div className="mcp-title-actions">
					<button
						type="button"
						className={`set-save-btn mcp-reload-btn${mcp.reloading ? " spinning" : ""}`}
						title={t("mcpReload")}
						onClick={mcp.handleReload}
					>
						<FiRefreshCw />
						<span>{t("mcpReload")}</span>
					</button>
					<button
						type="button"
						className="set-save-btn mcp-add-btn"
						title={t("mcpAddServer")}
						onClick={() => mcp.openNewServerModal(mcp.scopeFilter === "project" ? "project" : "global")}
					>
						<FiPlus />
						<span>{t("mcpAddServer")}</span>
					</button>
				</div>
			</div>

			<div className="mcp-tab-bar">
				<button
					type="button"
					className={`mcp-tab-btn${mcp.viewMode === "configured" ? " active" : ""}`}
					onClick={() => mcp.setViewMode("configured")}
				>
					<FiServer />
					<span>{t("mcpTabConfigured")}</span>
					<span className="set-count">{mcp.servers.length}</span>
				</button>
				<button
					type="button"
					className={`mcp-tab-btn${mcp.viewMode === "market" ? " active" : ""}`}
					onClick={() => mcp.setViewMode("market")}
				>
					<FiShoppingBag />
					<span>{t("mcpTabMarket")}</span>
					<span className="set-count">{MCP_MARKETS.length}</span>
				</button>
			</div>

			{mcp.viewMode === "configured" && (
				<McpConfiguredTab
					servers={mcp.servers}
					filteredServers={mcp.filteredServers}
					scopeFilter={mcp.scopeFilter}
					globalCount={mcp.globalCount}
					projectCount={mcp.projectCount}
					globalPath={mcp.globalPath}
					projectPath={mcp.projectPath}
					expandedTools={mcp.expandedTools}
					loginActive={!!mcp.login}
					onScopeFilterChange={mcp.setScopeFilter}
					onBrowseMarket={() => mcp.setViewMode("market")}
					onOpenNewModal={mcp.openNewServerModal}
					onToggleToolsExpand={mcp.toggleToolsExpand}
					onStartLogin={mcp.startLogin}
					onToggleServer={mcp.handleToggle}
					onEditServer={mcp.openEditServerModal}
					onRequestDelete={mcp.setDeleteConfirm}
				/>
			)}

			{mcp.viewMode === "market" && (
				<McpMarketTab
					marketSearch={mcp.marketSearch}
					marketCategory={mcp.marketCategory}
					filteredMcpMarkets={mcp.filteredMcpMarkets}
					copiedMarketId={mcp.copiedMarketId}
					onSearchChange={mcp.setMarketSearch}
					onCategoryChange={mcp.setMarketCategory}
					onCopyMarketUrl={mcp.handleCopyMarketUrl}
				/>
			)}

			{mcp.login && (
				<McpOAuthModal
					login={mcp.login}
					result={mcp.oauthResult}
					redirectUrl={mcp.redirectUrl}
					finishing={mcp.finishing}
					onRedirectUrlChange={mcp.setRedirectUrl}
					onClose={mcp.closeLogin}
					onFinish={mcp.finishLogin}
				/>
			)}

			{mcp.deleteConfirm && (
				<McpDeleteConfirmModal
					target={mcp.deleteConfirm}
					onCancel={() => mcp.setDeleteConfirm(null)}
					onConfirm={mcp.handleDelete}
				/>
			)}

			{mcp.draft && (
				<McpServerFormModal
					draft={mcp.draft}
					setDraft={mcp.setDraft}
					selectedPresetId={mcp.selectedPresetId}
					draftExposure={mcp.draftExposure}
					onDraftExposureChange={mcp.setDraftExposure}
					onApplyPreset={mcp.handleApplyPreset}
					onClose={() => mcp.setDraft(null)}
					onSave={mcp.handleSaveDraft}
				/>
			)}
		</div>
	);
}
