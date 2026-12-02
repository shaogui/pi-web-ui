import { FiExternalLink } from "react-icons/fi";
import { useT } from "../../i18n";
import type { ServerMessage } from "../../types";
import type { McpOAuthLoginState } from "./mcp-presets";

interface McpOAuthModalProps {
	login: McpOAuthLoginState;
	result: Extract<ServerMessage, { type: "mcp_oauth_result" }> | null | undefined;
	redirectUrl: string;
	finishing: boolean;
	onRedirectUrlChange: (value: string) => void;
	onClose: () => void;
	onFinish: () => void;
}

export function McpOAuthModal({
	login,
	result,
	redirectUrl,
	finishing,
	onRedirectUrlChange,
	onClose,
	onFinish,
}: McpOAuthModalProps) {
	const t = useT();

	return (
		<div className="modal-backdrop sub-modal" onClick={onClose}>
			<div
				className="modal mcp-edit-modal"
				role="dialog"
				aria-modal="true"
				aria-labelledby="mcp-oauth-title"
				onClick={(e) => e.stopPropagation()}
				onKeyDown={(e) => {
					if (e.key === "Escape") {
						e.stopPropagation();
						onClose();
					}
				}}
			>
				<div className="modal-head">
					<h3 id="mcp-oauth-title">
						{t("mcpOAuthLogin")} · {login.name}
					</h3>
				</div>
				<div className="modal-body">
					{!result && <p role="status">{t("mcpOAuthStarting")}</p>}
					{result?.status === "complete" && <p role="status">{t("mcpOAuthComplete")}</p>}
					{result?.status === "error" && <p role="alert">{t("mcpOAuthError")}</p>}
					{result?.status === "pending" && (
						<>
							<p>{t("mcpOAuthInstructions")}</p>
							{result.authorizationUrl && (
								<a className="mcp-quick-btn" href={result.authorizationUrl} target="_blank" rel="noopener noreferrer">
									{t("mcpOAuthOpen")} <FiExternalLink />
								</a>
							)}
							<p role="status">{finishing ? t("mcpOAuthFinishing") : t("mcpOAuthWaiting")}</p>
							{result.error && <p role="alert">{t("mcpOAuthInvalidRedirect")}</p>}
							<label htmlFor="mcp-oauth-redirect">{t("mcpOAuthRedirect")}</label>
							<input
								id="mcp-oauth-redirect"
								className="set-input"
								type="url"
								autoComplete="off"
								spellCheck={false}
								value={redirectUrl}
								disabled={finishing}
								onChange={(e) => onRedirectUrlChange(e.target.value)}
							/>
						</>
					)}
				</div>
				<div className="modal-actions">
					<button type="button" className="set-cancel-btn" onClick={onClose}>
						{result?.status === "complete" || result?.status === "error" ? t("close") : t("cancel")}
					</button>
					{result?.status === "pending" && (
						<button
							type="button"
							className="btn primary"
							disabled={finishing || !redirectUrl.trim() || !result.id}
							onClick={onFinish}
						>
							{t("mcpOAuthFinish")}
						</button>
					)}
				</div>
			</div>
		</div>
	);
}
