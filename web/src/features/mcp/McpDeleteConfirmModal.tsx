import { FiAlertTriangle } from "react-icons/fi";
import { useT } from "../../i18n";
import type { McpScope } from "../../types";
import type { McpDeleteConfirmState } from "./mcp-presets";

interface McpDeleteConfirmModalProps {
	target: McpDeleteConfirmState;
	onCancel: () => void;
	onConfirm: (name: string, scope: McpScope) => void;
}

export function McpDeleteConfirmModal({ target, onCancel, onConfirm }: McpDeleteConfirmModalProps) {
	const t = useT();

	return (
		<div className="modal-backdrop sub-modal" onClick={onCancel}>
			<div className="modal confirm-modal" onClick={(e) => e.stopPropagation()}>
				<div className="modal-head">
					<FiAlertTriangle className="modal-head-icon" />
					<h3>{t("mcpDeleteConfirmTitle")}</h3>
				</div>
				<div className="modal-body">
					<p>
						{t("mcpDeleteConfirmDesc", {
							name: target.name,
							scope: target.scope === "global" ? t("mcpScopeGlobal") : t("mcpScopeProject"),
						})}
					</p>
				</div>
				<div className="modal-actions">
					<button type="button" className="set-cancel-btn" onClick={onCancel}>
						{t("cancel")}
					</button>
					<button type="button" className="btn-danger" onClick={() => onConfirm(target.name, target.scope)}>
						{t("delete")}
					</button>
				</div>
			</div>
		</div>
	);
}
