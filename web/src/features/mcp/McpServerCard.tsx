import {
	FiAlertTriangle,
	FiChevronDown,
	FiChevronUp,
	FiEdit2,
	FiFolder,
	FiGlobe,
	FiLayers,
	FiTerminal,
	FiTrash2,
} from "react-icons/fi";
import { useT } from "../../i18n";
import { getMcpServerDisplayState } from "../../mcp-server-draft";
import type { UiMcpServer, UiMcpToolInfo } from "../../types";

interface McpServerCardProps {
	server: UiMcpServer;
	isExpanded: boolean;
	loginDisabled: boolean;
	onToggleExpand: () => void;
	onStartLogin: () => void;
	onToggleEnabled: () => void;
	onEdit: () => void;
	onRequestDelete: () => void;
}

export function McpServerCard({
	server: s,
	isExpanded,
	loginDisabled,
	onToggleExpand,
	onStartLogin,
	onToggleEnabled,
	onEdit,
	onRequestDelete,
}: McpServerCardProps) {
	const t = useT();
	const { status, label, toolsCount } = getMcpServerDisplayState(s);

	return (
		<div className={`mcp-server-card${s.enabled ? "" : " disabled"}`}>
			<div className="mcp-card-head">
				<div className="mcp-card-title-group">
					<span className="mcp-server-name">{s.name}</span>
					<span className={`mcp-scope-badge scope-${s.scope}`}>
						{s.scope === "global" ? t("mcpScopeGlobal") : t("mcpScopeProject")}
					</span>
					<span className="mcp-transport-badge">{s.url ? "HTTP" : "stdio"}</span>
					<span className={`mcp-status-pill status-${status}`}>
						<span className="mcp-status-dot" />
						{t(label)}
						{status === "running" && toolsCount > 0 ? ` (${toolsCount})` : ""}
					</span>
				</div>
				<div className="mcp-card-actions">
					{s.url && (
						<button type="button" className="mcp-quick-btn" disabled={loginDisabled} onClick={onStartLogin}>
							{t("mcpOAuthLogin")}
						</button>
					)}
					<button
						type="button"
						role="switch"
						aria-checked={s.enabled}
						className={`set-switch${s.enabled ? " on" : ""}`}
						title={s.enabled ? t("mcpDisableHint") : t("mcpEnableHint")}
						onClick={onToggleEnabled}
					>
						<span className="set-switch-knob" />
					</button>
					<button type="button" className="icon-btn mcp-action-btn" title={t("edit")} onClick={onEdit}>
						<FiEdit2 />
					</button>
					<button
						type="button"
						className="icon-btn mcp-action-btn delete-btn"
						title={t("delete")}
						onClick={onRequestDelete}
					>
						<FiTrash2 />
					</button>
				</div>
			</div>

			<div className="mcp-card-body">
				{s.description && <div className="mcp-server-desc">{s.description}</div>}

				<div className="mcp-spec-line">
					{s.url ? (
						<div className="mcp-spec-http">
							<FiGlobe className="mcp-spec-icon" />
							<code className="mcp-spec-code">{s.url}</code>
						</div>
					) : (
						<div className="mcp-spec-cmd">
							<FiTerminal className="mcp-spec-icon" />
							<code className="mcp-spec-code">
								{s.command} {s.args?.join(" ")}
							</code>
						</div>
					)}
				</div>

				{s.cwd && (
					<div className="mcp-spec-detail">
						<FiFolder className="mcp-detail-icon" />
						<span className="mcp-detail-label">cwd:</span>
						<code>{s.cwd}</code>
					</div>
				)}

				{s.env && Object.keys(s.env).length > 0 && (
					<div className="mcp-spec-detail">
						<span className="mcp-detail-label">env:</span>
						<span className="mcp-env-tags">
							{Object.keys(s.env).map((k) => (
								<span key={k} className="mcp-env-tag">
									{k}
								</span>
							))}
						</span>
					</div>
				)}

				{s.error && (
					<div className="mcp-error-box">
						<FiAlertTriangle className="mcp-error-icon" />
						<div className="mcp-error-text">{s.error}</div>
					</div>
				)}

				{toolsCount > 0 && (
					<div className="mcp-tools-accordion">
						<button type="button" className="mcp-tools-toggle" onClick={onToggleExpand}>
							<FiLayers className="mcp-tools-icon" />
							<span>{t("mcpToolsCount", { count: toolsCount })}</span>
							{isExpanded ? <FiChevronUp /> : <FiChevronDown />}
						</button>
						{isExpanded && (
							<div className="mcp-tools-content">
								{s.tools?.map((tool: UiMcpToolInfo) => (
									<div key={tool.name} className="mcp-tool-item">
										<span className="mcp-tool-name">{tool.name}</span>
										{tool.description && <span className="mcp-tool-desc">{tool.description}</span>}
									</div>
								))}
							</div>
						)}
					</div>
				)}
			</div>
		</div>
	);
}
