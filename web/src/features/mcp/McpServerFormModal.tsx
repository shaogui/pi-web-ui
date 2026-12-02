import type { Dispatch, SetStateAction } from "react";
import { FiCheck, FiGlobe, FiPlus, FiServer, FiTerminal, FiTrash2, FiX } from "react-icons/fi";
import { useT } from "../../i18n";
import type { McpDraft } from "../../mcp-server-draft";
import { MCP_PRESETS, type McpExposureChoice } from "./mcp-presets";

interface McpServerFormModalProps {
	draft: McpDraft;
	setDraft: Dispatch<SetStateAction<McpDraft | null>>;
	selectedPresetId: string;
	draftExposure: McpExposureChoice;
	onDraftExposureChange: (exposure: McpExposureChoice) => void;
	onApplyPreset: (presetId: string) => void;
	onClose: () => void;
	onSave: () => void;
}

export function McpServerFormModal({
	draft,
	setDraft,
	selectedPresetId,
	draftExposure,
	onDraftExposureChange,
	onApplyPreset,
	onClose,
	onSave,
}: McpServerFormModalProps) {
	const t = useT();

	return (
		<div className="modal-backdrop sub-modal" onClick={onClose}>
			<div className="modal mcp-edit-modal" onClick={(e) => e.stopPropagation()}>
				<button type="button" className="modal-close" aria-label={t("close")} onClick={onClose}>
					<FiX />
				</button>
				<div className="modal-head">
					<FiServer className="modal-head-icon" />
					<h3>{draft.isNew ? t("mcpAddModalTitle") : t("mcpEditModalTitle")}</h3>
				</div>

				<div className="modal-body mcp-form-body">
					{draft.isNew && (
						<div className="set-field">
							<label className="set-field-label">{t("mcpPresetSelect")}</label>
							<select className="set-select" value={selectedPresetId} onChange={(e) => onApplyPreset(e.target.value)}>
								{MCP_PRESETS.map((p) => (
									<option key={p.id} value={p.id}>
										{t(p.label as Parameters<typeof t>[0])}
									</option>
								))}
							</select>
						</div>
					)}

					<div className="set-field">
						<label className="set-field-label">
							{t("mcpScopeLabel")}
							<span className="field-required">*</span>
						</label>
						<div className="mcp-scope-selector">
							<label className={`mcp-scope-radio${draft.scope === "global" ? " selected" : ""}`}>
								<input
									type="radio"
									name="scope"
									checked={draft.scope === "global"}
									onChange={() => setDraft((d) => (d ? { ...d, scope: "global" } : null))}
								/>
								<div className="mcp-radio-content">
									<div className="mcp-radio-title">{t("mcpScopeGlobal")}</div>
									<div className="mcp-radio-hint">{t("mcpScopeGlobalHint")}</div>
								</div>
							</label>
							<label className={`mcp-scope-radio${draft.scope === "project" ? " selected" : ""}`}>
								<input
									type="radio"
									name="scope"
									checked={draft.scope === "project"}
									onChange={() => setDraft((d) => (d ? { ...d, scope: "project" } : null))}
								/>
								<div className="mcp-radio-content">
									<div className="mcp-radio-title">{t("mcpScopeProject")}</div>
									<div className="mcp-radio-hint">{t("mcpScopeProjectHint")}</div>
								</div>
							</label>
						</div>
					</div>

					<div className="set-field">
						<label className="set-field-label">
							{t("mcpNameLabel")}
							<span className="field-required">*</span>
						</label>
						<input
							type="text"
							className="set-input"
							placeholder={t("mcpNamePlaceholder")}
							value={draft.name}
							onChange={(e) => setDraft((d) => (d ? { ...d, name: e.target.value } : null))}
						/>
					</div>

					<div className="set-field">
						<label className="set-field-label">{t("mcpTransportLabel")}</label>
						<div className="mcp-transport-selector">
							<button
								type="button"
								className={`mcp-transport-btn${draft.transport === "stdio" ? " active" : ""}`}
								onClick={() => setDraft((d) => (d ? { ...d, transport: "stdio" } : null))}
							>
								<FiTerminal />
								stdio ({t("mcpTransportStdio")})
							</button>
							<button
								type="button"
								className={`mcp-transport-btn${draft.transport === "http" ? " active" : ""}`}
								onClick={() => setDraft((d) => (d ? { ...d, transport: "http" } : null))}
							>
								<FiGlobe />
								HTTP ({t("mcpTransportHttp")})
							</button>
						</div>
					</div>

					{draft.transport === "stdio" ? (
						<>
							<div className="set-field">
								<label className="set-field-label">
									{t("mcpCommandLabel")}
									<span className="field-required">*</span>
								</label>
								<input
									type="text"
									className="set-input"
									placeholder={t("mcpCommandPlaceholder")}
									value={draft.command}
									onChange={(e) => setDraft((d) => (d ? { ...d, command: e.target.value } : null))}
								/>
							</div>

							<div className="set-field">
								<div className="mcp-field-header">
									<label className="set-field-label">{t("mcpArgsLabel")}</label>
									<button
										type="button"
										className="mcp-mini-btn"
										aria-label={`${t("mcpArgsLabel")} +`}
										onClick={() => setDraft((d) => (d ? { ...d, args: [...d.args, ""] } : null))}
									>
										<FiPlus />
									</button>
								</div>
								{draft.args.map((arg, index) => (
									<div className="mcp-kv-row" key={index}>
										<textarea
											className="set-input"
											rows={1}
											aria-label={`${t("mcpArgsLabel")} ${index + 1}`}
											value={arg}
											onChange={(e) =>
												setDraft((d) =>
													d ? { ...d, args: d.args.map((value, i) => (i === index ? e.target.value : value)) } : null,
												)
											}
										/>
										<button
											type="button"
											className="mcp-mini-btn"
											aria-label={`${t("delete")} ${t("mcpArgsLabel")} ${index + 1}`}
											onClick={() => setDraft((d) => (d ? { ...d, args: d.args.filter((_, i) => i !== index) } : null))}
										>
											<FiX />
										</button>
									</div>
								))}
							</div>

							<div className="set-field">
								<label className="set-field-label">{t("mcpCwdLabel")}</label>
								<input
									type="text"
									className="set-input"
									placeholder={t("mcpCwdPlaceholder")}
									value={draft.cwd}
									onChange={(e) => setDraft((d) => (d ? { ...d, cwd: e.target.value } : null))}
								/>
							</div>

							<div className="set-field">
								<div className="mcp-field-header">
									<label className="set-field-label">{t("mcpEnvLabel")}</label>
									<button
										type="button"
										className="mcp-mini-btn"
										onClick={() => setDraft((d) => (d ? { ...d, env: [...d.env, { key: "", value: "" }] } : null))}
									>
										<FiPlus />
										{t("mcpAddEnv")}
									</button>
								</div>
								{draft.env.map((item, idx) => (
									<div key={idx} className="mcp-kv-row">
										<input
											type="text"
											className="set-input mcp-kv-key"
											placeholder={t("mcpEnvKeyPlaceholder")}
											value={item.key}
											onChange={(e) => {
												const next = [...draft.env];
												next[idx].key = e.target.value;
												setDraft((d) => (d ? { ...d, env: next } : null));
											}}
										/>
										<input
											type="text"
											className="set-input mcp-kv-val"
											placeholder={t("mcpEnvValuePlaceholder")}
											value={item.value}
											onChange={(e) => {
												const next = [...draft.env];
												next[idx].value = e.target.value;
												setDraft((d) => (d ? { ...d, env: next } : null));
											}}
										/>
										<button
											type="button"
											className="icon-btn delete-btn"
											onClick={() => {
												const next = draft.env.filter((_, i) => i !== idx);
												setDraft((d) => (d ? { ...d, env: next } : null));
											}}
										>
											<FiTrash2 />
										</button>
									</div>
								))}
							</div>
						</>
					) : (
						<>
							<div className="set-field">
								<label className="set-field-label">
									{t("mcpUrlLabel")}
									<span className="field-required">*</span>
								</label>
								<input
									type="text"
									className="set-input"
									placeholder={t("mcpUrlPlaceholder")}
									value={draft.url}
									onChange={(e) => setDraft((d) => (d ? { ...d, url: e.target.value } : null))}
								/>
							</div>

							<div className="set-field">
								<div className="mcp-field-header">
									<label className="set-field-label">{t("mcpHeadersLabel")}</label>
									<button
										type="button"
										className="mcp-mini-btn"
										onClick={() =>
											setDraft((d) => (d ? { ...d, headers: [...d.headers, { key: "", value: "" }] } : null))
										}
									>
										<FiPlus />
										{t("mcpAddHeader")}
									</button>
								</div>
								{draft.headers.map((item, idx) => (
									<div key={idx} className="mcp-kv-row">
										<input
											type="text"
											className="set-input mcp-kv-key"
											placeholder={t("mcpHeaderKeyPlaceholder")}
											value={item.key}
											onChange={(e) => {
												const next = [...draft.headers];
												next[idx].key = e.target.value;
												setDraft((d) => (d ? { ...d, headers: next } : null));
											}}
										/>
										<input
											type="text"
											className="set-input mcp-kv-val"
											placeholder={t("mcpHeaderValuePlaceholder")}
											value={item.value}
											onChange={(e) => {
												const next = [...draft.headers];
												next[idx].value = e.target.value;
												setDraft((d) => (d ? { ...d, headers: next } : null));
											}}
										/>
										<button
											type="button"
											className="icon-btn delete-btn"
											onClick={() => {
												const next = draft.headers.filter((_, i) => i !== idx);
												setDraft((d) => (d ? { ...d, headers: next } : null));
											}}
										>
											<FiTrash2 />
										</button>
									</div>
								))}
							</div>
						</>
					)}

					<div className="set-field">
						<label className="set-field-label">{t("mcpDescriptionLabel")}</label>
						<input
							type="text"
							className="set-input"
							placeholder={t("mcpDescriptionPlaceholder")}
							value={draft.description}
							onChange={(e) => setDraft((d) => (d ? { ...d, description: e.target.value } : null))}
						/>
					</div>

					<div className="set-field">
						<label className="set-field-label" htmlFor="mcp-exposure-select">
							{t("mcpExposureLabel")}
						</label>
						<select
							id="mcp-exposure-select"
							className="set-select"
							value={draftExposure}
							onChange={(e) => onDraftExposureChange(e.target.value as McpExposureChoice)}
						>
							<option value="">{t("mcpExposureDefault")}</option>
							<option value="direct">{t("mcpExposureDirect")}</option>
							<option value="deferred">{t("mcpExposureDeferred")}</option>
							<option value="hidden">{t("mcpExposureHidden")}</option>
						</select>
						<div className="mcp-radio-hint">{t("mcpExposureHint")}</div>
					</div>

					<div className="set-row">
						<div className="set-row-text">
							<div className="set-row-label">{t("mcpEnabledLabel")}</div>
							<div className="set-row-desc">{t("mcpEnabledDesc")}</div>
						</div>
						<button
							type="button"
							role="switch"
							aria-checked={draft.enabled}
							className={`set-switch${draft.enabled ? " on" : ""}`}
							onClick={() => setDraft((d) => (d ? { ...d, enabled: !d.enabled } : null))}
						>
							<span className="set-switch-knob" />
						</button>
					</div>
				</div>

				<div className="modal-actions">
					<button type="button" className="set-cancel-btn" onClick={onClose}>
						{t("cancel")}
					</button>
					<button
						type="button"
						className="set-save-btn"
						disabled={
							!draft.name.trim() ||
							(draft.transport === "stdio" && !draft.command.trim()) ||
							(draft.transport === "http" && !draft.url.trim())
						}
						onClick={onSave}
					>
						<FiCheck />
						<span>{t("save")}</span>
					</button>
				</div>
			</div>
		</div>
	);
}
