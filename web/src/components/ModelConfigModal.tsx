import {
	FiActivity,
	FiCheck,
	FiCopy,
	FiCpu,
	FiDownload,
	FiPlus,
	FiRefreshCw,
	FiSliders,
	FiTrash2,
	FiX,
} from "react-icons/fi";
import { THINKING_VALUES, THINKING_PRESET_PROFILES, THINKING_FORMAT_OPTIONS, PRESET_BUDGETS } from "../thinking-levels";
import type {
	ProviderKeyInfo,
	ProviderOAuthFlowState,
	ProviderStatus,
	UiEnrichResult,
	UiModelConfigEntry,
	UiProviderConfig,
} from "../types";
import { useT } from "../i18n";
import { appSend } from "../app-globals";
import { ProviderOAuthControls } from "./ProviderOAuthControls";
import { CandidatePickerModal } from "../features/models/CandidatePickerModal";
import { useModelConfig } from "../features/models/use-model-config";
import {
	API_TYPES,
	CTX_PRESETS,
	MAX_TOKENS_PRESETS,
	QUICK_PRESETS,
	emptyDraft,
	getPresetTagLabel,
	toDraft,
	validateJsonString,
	type CustomThinkingPreset,
} from "../features/models/model-config-presets";
export type { CustomThinkingPreset };

interface ModelConfigModalProps {
	providers: UiProviderConfig[];
	providerStatus: ProviderStatus[];
	providerKeys: Record<string, ProviderKeyInfo[]>;
	providerOAuthFlows: ProviderOAuthFlowState[];
	providerOAuthResults: Record<string, { ok: boolean; cancelled?: boolean; error?: string }>;
	fetchModelsResult?: {
		reqId: number;
		ok: boolean;
		models?: UiModelConfigEntry[];
		error?: string;
	} | null;
	testModelConnectionResult?: {
		reqId: number;
		ok: boolean;
		latencyMs?: number;
		error?: string;
	} | null;
	enrichModelsResult?: {
		reqId: number;
		ok: boolean;
		results?: UiEnrichResult[];
		error?: string;
	} | null;
	enrichModelsProgress?: {
		reqId: number;
		phase: "catalog" | "page" | "matching" | "aborted";
		current?: number;
		total?: number;
		message?: string;
	} | null;
	refreshBuiltinResult?: {
		reqId: number;
		ok: boolean;
		error?: string;
	} | null;
	refreshProviderResult?: {
		reqId: number;
		ok: boolean;
		added?: number;
		total?: number;
		error?: string;
	} | null;
	appendBuiltinResult?: {
		reqId: number;
		ok: boolean;
		error?: string;
	} | null;
	cloneProviderResult?: {
		reqId: number;
		ok: boolean;
		config?: UiProviderConfig;
		configs?: UiProviderConfig[];
		error?: string;
	} | null;
	defaultModel?: string | null;
	onClose: () => void;
}

export function ModelConfigModal({
	providers,
	providerStatus,
	providerKeys,
	providerOAuthFlows,
	providerOAuthResults,
	fetchModelsResult,
	testModelConnectionResult,
	enrichModelsResult,
	enrichModelsProgress: _enrichModelsProgress,
	cloneProviderResult,
	refreshBuiltinResult,
	refreshProviderResult,
	appendBuiltinResult,
	defaultModel,
	onClose,
}: ModelConfigModalProps) {
	const t = useT();
	const {
		activeNav,
		setActiveNav,
		editing,
		setEditing,
		candidateList,
		setCandidateList,
		testingConn,
		connFeedback,
		setConnFeedback,
		addKeys,
		setAddKeys,
		addKeyNames,
		setAddKeyNames,
		addKeyBusy,
		fetching,
		fetchMsg,
		setFetchMsg,
		enriching,
		enrichCancelling,
		enrichMsg,
		expandedThinkingIdx,
		setExpandedThinkingIdx,
		userPresets,
		presetNameInput,
		setPresetNameInput,
		savingPresetForIdx,
		setSavingPresetForIdx,
		handleSaveAsUserPreset,
		handleDeleteUserPreset,
		builtinBusy,
		builtinMsg,
		appendingFor,
		setAppendingFor,
		appendId,
		setAppendId,
		appendName,
		setAppendName,
		appendBusy,
		appendMsg,
		setAppendMsg,
		refreshing,
		cloning,
		refreshProvider,
		cloneBuiltin,
		runTestConnection,
		fetchModels,
		adoptSelectedModels,
		sendEnrich,
		abortEnrich,
		applyQuickPreset,
		saveCustomProvider,
		setModelRow,
		addModelRow,
		removeModelRow,
		addKey,
		activateKey,
		removeKey,
		clearBuiltinKey,
		removeProvider,
		closeProviderDetail,
		submitAppend,
		refreshBuiltin,
	} = useModelConfig({
		providers,
		providerStatus,
		providerKeys,
		fetchModelsResult,
		testModelConnectionResult,
		enrichModelsResult,
		refreshBuiltinResult,
		refreshProviderResult,
		appendBuiltinResult,
		cloneProviderResult,
		onClose,
	});

	return (
		<div className="modal-backdrop" onClick={onClose}>
			<div className="modal model-studio-modal" onClick={(e) => e.stopPropagation()}>
				<div className="studio-header">
					<div className="studio-header-left">
						<div className="studio-header-icon-box">
							<FiCpu />
						</div>
						<div className="studio-header-title-wrap">
							<h2 className="studio-header-title">{t("modelManagementTitle")}</h2>
							<span className="studio-header-badge">Studio</span>
						</div>
					</div>
					<div className="studio-header-actions">
						{defaultModel !== undefined && defaultModel && (
							<div
								style={{
									display: "inline-flex",
									alignItems: "center",
									gap: 5,
									padding: "3px 8px",
									borderRadius: 6,
									background: "rgba(251, 191, 36, 0.08)",
									border: "1px solid rgba(251, 191, 36, 0.3)",
									fontSize: 11.5,
									color: "var(--amber)",
								}}
								title={t("defaultModelLabel", { model: defaultModel })}
							>
								<span>★</span>
								<span
									style={{
										maxWidth: 120,
										overflow: "hidden",
										textOverflow: "ellipsis",
										whiteSpace: "nowrap",
										fontFamily: "var(--mono)",
									}}
								>
									{defaultModel.split("/").slice(1).join("/")}
								</span>
								<button
									type="button"
									style={{
										background: "transparent",
										border: "none",
										color: "var(--amber)",
										cursor: "pointer",
										fontSize: 10,
										padding: "0 2px",
										opacity: 0.7,
									}}
									title={t("clearDefaultModel")}
									onClick={() => appSend({ type: "clear_default_model" })}
								>
									✕
								</button>
							</div>
						)}
						<button
							type="button"
							className="studio-header-btn"
							title={t("refreshBuiltinHint")}
							disabled={builtinBusy}
							onClick={refreshBuiltin}
						>
							<FiDownload />
							<span>{builtinBusy ? t("refreshBuiltinBusy") : t("refreshBuiltinCatalog")}</span>
						</button>
						<button
							type="button"
							className="studio-header-iconbtn"
							title={t("reloadModelsHint")}
							onClick={() => appSend({ type: "reload_models_config" })}
						>
							<FiRefreshCw />
						</button>
						<button type="button" className="studio-header-iconbtn close-btn" aria-label={t("close")} onClick={onClose}>
							<FiX />
						</button>
					</div>
				</div>
				{builtinMsg && (
					<div
						style={{
							padding: "6px 20px",
							background: "var(--bg-elev2)",
							fontSize: 12,
							borderBottom: "1px solid var(--border-soft)",
						}}
					>
						<span className={`fetch-msg ${builtinMsg.ok ? "ok" : "err"}`}>{builtinMsg.text}</span>
					</div>
				)}

				<div className="model-studio-body">
					<div className="model-studio-sidebar">
						<div style={{ padding: "12px 10px 6px" }}>
							<button
								type="button"
								className="btn primary sm"
								style={{ width: "100%", justifyContent: "center" }}
								onClick={() => {
									setActiveNav({ type: "custom", id: "" });
									setEditing(emptyDraft());
									setConnFeedback(null);
									setFetchMsg(null);
								}}
							>
								<FiPlus /> {t("addCustomProvider")}
							</button>
						</div>

						<div className="studio-sidebar-section">
							<span className="studio-sidebar-title">{t("customProvidersCount", { n: providers.length })}</span>
							{providers.length === 0 && (
								<div style={{ fontSize: 11.5, color: "var(--text-faint)", padding: "6px 8px" }}>
									{t("noCustomProviders")}
								</div>
							)}
							{providers.map((p) => {
								const active = activeNav.type === "custom" && activeNav.id === p.providerId;
								return (
									<div
										key={p.providerId}
										className={`studio-nav-item ${active ? "active" : ""}`}
										onClick={() => {
											setActiveNav({ type: "custom", id: p.providerId });
											setEditing(toDraft(p));
											setConnFeedback(null);
											setFetchMsg(null);
										}}
									>
										<span className="studio-nav-label">
											<span className="studio-nav-dot configured" />
											<span>{p.name || p.providerId}</span>
										</span>
										<span style={{ fontSize: 10.5, color: "var(--text-faint)", fontFamily: "var(--mono)" }}>
											{p.models.length}m
										</span>
									</div>
								);
							})}
						</div>

						<div className="studio-sidebar-section">
							<span className="studio-sidebar-title">{t("builtinProvidersCount", { n: providerStatus.length })}</span>
							{providerStatus.map((p) => {
								const active = activeNav.type === "builtin" && activeNav.id === p.id;
								const pkeys = providerKeys[p.id] ?? [];
								return (
									<div
										key={p.id}
										className={`studio-nav-item ${active ? "active" : ""}`}
										onClick={() => {
											setActiveNav({ type: "builtin", id: p.id });
											setEditing(null);
										}}
									>
										<span className="studio-nav-label">
											<span className={`studio-nav-dot ${p.configured ? "configured" : ""}`} />
											<span>{p.name}</span>
										</span>
										{pkeys.length > 0 && (
											<span style={{ fontSize: 10.5, color: "var(--text-faint)", fontFamily: "var(--mono)" }}>
												{pkeys.length}k
											</span>
										)}
									</div>
								);
							})}
						</div>
					</div>

					<div className="model-studio-main">
						{editing && (
							<div className="studio-card">
								<div className="studio-card-head">
									<div className="studio-card-title">
										<span>
											{editing.providerId
												? t("editProviderTitle", { id: editing.providerId })
												: t("newCustomProviderTitle")}
										</span>
										{editing.providerId && providers.some((p) => p.providerId === editing.providerId) && (
											<>
												<button
													type="button"
													className="iconbtn sm"
													title={t("refreshModels")}
													disabled={refreshing[editing.providerId]}
													onClick={() => refreshProvider(editing.providerId)}
												>
													<FiRefreshCw className={refreshing[editing.providerId] ? "spin" : ""} />
												</button>
												<button
													type="button"
													className="iconbtn danger sm"
													title={t("deleteProviderTooltip")}
													onClick={() => {
														const target = providers.find((p) => p.providerId === editing.providerId);
														if (target) removeProvider(target);
													}}
												>
													<FiTrash2 />
												</button>
											</>
										)}
									</div>
									<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
										<div className="conn-test-box">
											<button
												type="button"
												className="conn-test-btn"
												disabled={testingConn || !editing.baseUrl.trim()}
												onClick={runTestConnection}
											>
												<FiActivity /> {testingConn ? t("testingConnection") : t("testConnection")}
											</button>
											{connFeedback && (
												<span className={`ping-indicator ${connFeedback.ok ? "ok" : "err"}`}>
													<span className="ping-dot" />
													<span>
														{connFeedback.ok
															? t("connSuccess", { latency: connFeedback.latencyMs ?? 0 })
															: t("connFailed")}
													</span>
												</span>
											)}
										</div>
										<button type="button" className="btn primary sm" onClick={saveCustomProvider}>
											{t("save")}
										</button>
										<button
											type="button"
											className="iconbtn studio-card-close"
											title={t("close")}
											aria-label={t("close")}
											onClick={closeProviderDetail}
										>
											<FiX />
										</button>
									</div>
								</div>

								<div className="quick-chips-wrapper">
									<span className="quick-chips-label">{t("quickPresetsLabel")}</span>
									<div className="quick-chips-grid">
										{QUICK_PRESETS.map((preset) => (
											<button
												type="button"
												key={preset.id}
												className="quick-chip"
												onClick={() => applyQuickPreset(preset)}
											>
												<span className="quick-chip-name">{preset.name}</span>
												{preset.tag && <span className="quick-chip-tag">{getPresetTagLabel(preset.tag, t)}</span>}
											</button>
										))}
									</div>
								</div>

								<div className="form-grid">
									<label className="field">
										<span className="field-label">
											{t("providerId")} <em>{t("providerIdHint")}</em>
										</span>
										<input
											type="text"
											value={editing.providerId}
											disabled={providers.some((p) => p.providerId === editing.providerId)}
											onChange={(e) => setEditing({ ...editing, providerId: e.target.value })}
											placeholder={t("providerIdPlaceholder")}
										/>
									</label>
									<label className="field">
										<span className="field-label">{t("displayName")}</span>
										<input
											type="text"
											value={editing.name}
											onChange={(e) => setEditing({ ...editing, name: e.target.value })}
											placeholder={t("displayNamePh")}
										/>
									</label>
									<label className="field">
										<span className="field-label">{t("apiType")}</span>
										<select value={editing.api} onChange={(e) => setEditing({ ...editing, api: e.target.value })}>
											{API_TYPES.map((a) => (
												<option key={a} value={a}>
													{a}
												</option>
											))}
										</select>
									</label>
									<label className="field">
										<span className="field-label">
											baseUrl <em>{t("baseUrlHint")}</em>
										</span>
										<input
											type="text"
											value={editing.baseUrl}
											onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })}
											placeholder="https://api.deepseek.com/v1"
										/>
									</label>
									<label className="field">
										<span className="field-label">{t("apiKey")}</span>
										<input
											type="password"
											value={editing.apiKey}
											onChange={(e) => setEditing({ ...editing, apiKey: e.target.value })}
											placeholder={editing.hasApiKey ? t("apiKeySavedHint") : t("apiKeyHint")}
										/>
									</label>
									<label className="field check" style={{ alignSelf: "center", paddingTop: 16 }}>
										<input
											type="checkbox"
											checked={editing.authHeader}
											onChange={(e) => setEditing({ ...editing, authHeader: e.target.checked })}
										/>
										<span>{t("authHeader")}</span>
									</label>
								</div>

								<div style={{ marginTop: 8 }}>
									<div className="model-section-head">
										<span className="form-section-title" style={{ fontSize: 13, fontWeight: 600 }}>
											{t("modelMatrixCount", { n: editing.models.filter((m) => m.id.trim()).length })}
										</span>
										<div className="model-section-actions">
											{fetchMsg && (
												<span className={`fetch-msg ${fetchMsg.ok ? "ok" : "err"}`} title={fetchMsg.text}>
													{fetchMsg.text}
												</span>
											)}
											{enrichMsg && (
												<span className={`fetch-msg ${enrichMsg.ok ? "ok" : "err"}`} title={enrichMsg.text}>
													{enrichMsg.text}
												</span>
											)}
											<button
												type="button"
												className="btn sm"
												disabled={fetching || !editing.baseUrl.trim()}
												title={t("fetchModelsHint")}
												onClick={fetchModels}
											>
												<FiDownload /> {fetching ? t("fetchingModels") : t("autoFetchAndAdopt")}
											</button>
											<button
												type="button"
												className="btn sm"
												disabled={enriching}
												title={t("enrichModelsHint")}
												onClick={sendEnrich}
											>
												<FiDownload /> {enriching ? t("enrichingModels") : t("enrichModels")}
											</button>
											{enriching && (
												<button
													type="button"
													className="btn sm"
													disabled={enrichCancelling}
													title={t("enrichModelsAbort")}
													onClick={abortEnrich}
													style={{ color: "var(--red)" }}
												>
													<FiX /> {enrichCancelling ? t("enrichCancelling") : t("enrichModelsCancel")}
												</button>
											)}
										</div>
									</div>

									<div className="model-matrix-list">
										{editing.models.map((m, idx) => (
											<div key={idx} className="model-matrix-card">
												<div className="matrix-main-row">
													<div className="matrix-input-group id-group">
														<span className="matrix-input-prefix">
															<FiCpu /> ID
														</span>
														<input
															type="text"
															className="matrix-input-field mono"
															value={m.id}
															onChange={(e) => setModelRow(idx, { id: e.target.value })}
															placeholder={t("modelIdPlaceholder")}
														/>
													</div>

													<div className="matrix-input-group name-group">
														<span className="matrix-input-prefix">{t("modelAliasPrefix")}</span>
														<input
															type="text"
															className="matrix-input-field"
															value={m.name}
															onChange={(e) => setModelRow(idx, { name: e.target.value })}
															placeholder={t("modelAliasPlaceholder")}
														/>
													</div>

													<div className="matrix-toggles">
														<button
															type="button"
															className={`matrix-toggle-tag ${m.input === "text-image" ? "active vision" : ""}`}
															onClick={() =>
																setModelRow(idx, { input: m.input === "text-image" ? "text" : "text-image" })
															}
															title={t("visionCheckboxTitle")}
														>
															{t("visionCheckboxLabel")}
														</button>
														<button
															type="button"
															className={`matrix-toggle-tag ${m.reasoning ? "active reasoning" : ""}`}
															onClick={() => setModelRow(idx, { reasoning: !m.reasoning })}
															title={t("reasoningCheckboxTitle")}
														>
															{t("reasoningCheckboxLabel")}
														</button>
														{m.reasoning && (
															<button
																type="button"
																className={`matrix-toggle-tag ${expandedThinkingIdx === idx ? "active thinking-config" : ""}`}
																onClick={() => setExpandedThinkingIdx(expandedThinkingIdx === idx ? null : idx)}
																title={t("thinkingConfigTitle")}
															>
																<FiSliders /> {t("thinkingConfigBtn")}{" "}
																{m.thinkingLevelMap ? `(${t("thinkingCustomized")})` : ""}
															</button>
														)}
														{defaultModel !== undefined &&
															m.id.trim() &&
															(() => {
																const fullId = `${editing.providerId}/${m.id.trim()}`;
																const isDefault = defaultModel === fullId || defaultModel === m.id.trim();
																return (
																	<button
																		type="button"
																		className={`matrix-star-btn ${isDefault ? "active" : ""}`}
																		title={isDefault ? t("cancelDefaultTooltip") : t("setDefaultTooltip")}
																		onClick={() => {
																			if (isDefault) {
																				appSend({ type: "clear_default_model" });
																			} else {
																				appSend({ type: "set_default_model", modelId: fullId });
																			}
																		}}
																	>
																		<span className="matrix-star-icon">{isDefault ? "★" : "☆"}</span>
																		<span>{isDefault ? t("defaultModelBadge") : t("setDefaultModelBtn")}</span>
																	</button>
																);
															})()}
														<button
															type="button"
															className="matrix-delete-btn"
															title={t("delete")}
															onClick={() => removeModelRow(idx)}
														>
															<FiTrash2 />
														</button>
													</div>
												</div>

												<div className="matrix-spec-bar">
													<div className="spec-combobox">
														<span className="spec-combobox-label">{t("contextWindowLabel")}</span>
														<select
															className="spec-combobox-select"
															value={CTX_PRESETS.some((p) => p.value === m.contextWindow) ? m.contextWindow : "custom"}
															onChange={(e) => {
																if (e.target.value !== "custom") {
																	setModelRow(idx, { contextWindow: e.target.value });
																}
															}}
														>
															{CTX_PRESETS.map((p) => (
																<option key={p.value} value={p.value}>
																	{p.label} ({Math.round(Number(p.value) / 1024)}K)
																</option>
															))}
															<option value="custom">{t("customOption")}</option>
														</select>
														{(!CTX_PRESETS.some((p) => p.value === m.contextWindow) || m.contextWindow === "") && (
															<input
																type="text"
																className="spec-combobox-custom-input"
																value={m.contextWindow}
																onChange={(e) => setModelRow(idx, { contextWindow: e.target.value })}
																placeholder={t("contextPlaceholder")}
															/>
														)}
													</div>

													<div className="spec-combobox">
														<span className="spec-combobox-label">{t("maxOutputLabel")}</span>
														<select
															className="spec-combobox-select"
															value={MAX_TOKENS_PRESETS.some((p) => p.value === m.maxTokens) ? m.maxTokens : "custom"}
															onChange={(e) => {
																if (e.target.value !== "custom") {
																	setModelRow(idx, { maxTokens: e.target.value });
																}
															}}
														>
															{MAX_TOKENS_PRESETS.map((p) => (
																<option key={p.value} value={p.value}>
																	{p.label} ({Math.round(Number(p.value) / 1024)}K)
																</option>
															))}
															<option value="custom">{t("customOption")}</option>
														</select>
														{(!MAX_TOKENS_PRESETS.some((p) => p.value === m.maxTokens) || m.maxTokens === "") && (
															<input
																type="text"
																className="spec-combobox-custom-input"
																value={m.maxTokens}
																onChange={(e) => setModelRow(idx, { maxTokens: e.target.value })}
																placeholder={t("maxOutputPlaceholder")}
															/>
														)}
													</div>

													<div className="matrix-spec-quick-pills">
														{["32K", "128K", "200K"].map((lbl) => {
															const match = CTX_PRESETS.find((p) => p.label === lbl);
															if (!match) return null;
															return (
																<button
																	type="button"
																	key={lbl}
																	className={`param-pill ${m.contextWindow === match.value ? "active" : ""}`}
																	onClick={() => setModelRow(idx, { contextWindow: match.value })}
																	title={t("contextPresetTooltip", { label: lbl })}
																>
																	{lbl}
																</button>
															);
														})}
													</div>
												</div>

												{m.reasoning && expandedThinkingIdx === idx && (
													<div className="matrix-thinking-config-drawer">
														<div className="thinking-drawer-header">
															<div className="thinking-drawer-title">
																<FiSliders />
																<span>{t("thinkingConfigBtn")}</span>
															</div>
															<div className="thinking-drawer-actions">
																<button
																	type="button"
																	className="btn xs text-btn"
																	style={{ whiteSpace: "nowrap" }}
																	onClick={() =>
																		setModelRow(idx, {
																			thinkingLevelMap: undefined,
																			compat: undefined,
																			customExtraBody: "",
																		})
																	}
																	title={t("thinkingResetDefault")}
																>
																	{t("thinkingResetDefault")}
																</button>
															</div>
														</div>

														<div className="thinking-presets-row">
															<span className="thinking-presets-label">{t("thinkingQuickApply")}</span>
															<div className="thinking-preset-pills">
																{THINKING_PRESET_PROFILES.map((profile) => (
																	<button
																		key={profile.id}
																		type="button"
																		className="param-pill"
																		onClick={() => {
																			const currentCompat = { ...m.compat };
																			if (profile.thinkingFormat) {
																				currentCompat.thinkingFormat = profile.thinkingFormat;
																			} else if (profile.id === "fixed-deepseek" || profile.id === "claude-budget") {
																				delete currentCompat.thinkingFormat;
																			}
																			if (profile.chatTemplateKwargs) {
																				currentCompat.chatTemplateKwargs = profile.chatTemplateKwargs;
																			} else {
																				delete currentCompat.chatTemplateKwargs;
																			}
																			setModelRow(idx, {
																				thinkingLevelMap: profile.map,
																				compat: Object.keys(currentCompat).length ? currentCompat : undefined,
																				...(profile.customExtraBody !== undefined
																					? { customExtraBody: profile.customExtraBody }
																					: {}),
																			});
																		}}
																		title={t(profile.descKey)}
																	>
																		{t(profile.nameKey)}
																	</button>
																))}

																{userPresets.map((preset) => (
																	<span key={preset.id} className="param-pill user-preset-pill">
																		<button
																			type="button"
																			className="user-preset-btn"
																			onClick={() => {
																				const currentCompat = { ...m.compat };
																				if (preset.thinkingFormat) {
																					currentCompat.thinkingFormat = preset.thinkingFormat;
																				} else {
																					delete currentCompat.thinkingFormat;
																				}
																				setModelRow(idx, {
																					thinkingLevelMap: preset.map,
																					compat: Object.keys(currentCompat).length ? currentCompat : undefined,
																					customExtraBody: preset.customExtraBody ?? "",
																				});
																			}}
																			title={t("modelConfigApplyPresetTitle", { name: preset.name })}
																		>
																			🏷️ {preset.name}
																		</button>
																		<button
																			type="button"
																			className="user-preset-del"
																			onClick={(e) => handleDeleteUserPreset(preset.id, e)}
																			title={t("modelConfigDeletePreset")}
																		>
																			×
																		</button>
																	</span>
																))}
															</div>
														</div>

														<div className="thinking-advanced-row">
															<div className="thinking-advanced-head">
																<div className="thinking-format-selector">
																	<span className="spec-combobox-label">{t("thinkingFormatLabel")}</span>
																	<select
																		className="spec-combobox-select"
																		value={(m.compat?.thinkingFormat as string) ?? ""}
																		onChange={(e) => {
																			const fmt = e.target.value.trim();
																			const currentCompat = { ...m.compat };
																			if (fmt) {
																				currentCompat.thinkingFormat = fmt;
																			} else {
																				delete currentCompat.thinkingFormat;
																			}
																			setModelRow(idx, {
																				compat: Object.keys(currentCompat).length ? currentCompat : undefined,
																			});
																		}}
																	>
																		{THINKING_FORMAT_OPTIONS.map((opt) => (
																			<option key={opt.value} value={opt.value}>
																				{t(opt.labelKey)}
																			</option>
																		))}
																	</select>
																</div>

																{savingPresetForIdx === idx ? (
																	<div className="save-preset-inline">
																		<input
																			type="text"
																			className="spec-combobox-custom-input"
																			style={{ width: 130, textAlign: "left" }}
																			placeholder={t("modelConfigPresetNamePlaceholder")}
																			value={presetNameInput}
																			onChange={(e) => setPresetNameInput(e.target.value)}
																			onKeyDown={(e) => {
																				if (e.key === "Enter") handleSaveAsUserPreset(idx);
																			}}
																		/>
																		<button
																			type="button"
																			className="btn xs"
																			onClick={() => handleSaveAsUserPreset(idx)}
																		>
																			{t("save")}
																		</button>
																		<button
																			type="button"
																			className="btn xs text-btn"
																			onClick={() => setSavingPresetForIdx(null)}
																		>
																			{t("cancel")}
																		</button>
																	</div>
																) : (
																	<button
																		type="button"
																		className="btn xs"
																		onClick={() => {
																			setSavingPresetForIdx(idx);
																			setPresetNameInput("");
																		}}
																		title={t("modelConfigSavePresetTitle")}
																	>
																		<FiPlus /> {t("modelConfigSavePreset")}
																	</button>
																)}
															</div>

															<div className="thinking-raw-body-block">
																<div
																	style={{
																		display: "flex",
																		justifyContent: "space-between",
																		alignItems: "center",
																	}}
																>
																	<span className="spec-combobox-label">{t("thinkingRawBodyLabel")}</span>
																	{m.customExtraBody && (
																		<span
																			style={{
																				fontSize: "10.5px",
																				color: validateJsonString(m.customExtraBody, t).valid
																					? "var(--green, #22c55e)"
																					: "var(--red, #ef4444)",
																			}}
																		>
																			{validateJsonString(m.customExtraBody, t).valid
																				? t("modelConfigJsonValid")
																				: `✕ ${validateJsonString(m.customExtraBody, t).error}`}
																		</span>
																	)}
																</div>
																<textarea
																	className="thinking-raw-body-textarea"
																	placeholder='{"thinking": {"type": "enabled", "budget_tokens": 16000}}'
																	rows={2}
																	value={m.customExtraBody ?? ""}
																	onChange={(e) => setModelRow(idx, { customExtraBody: e.target.value })}
																/>
															</div>
														</div>

														<div className="thinking-levels-grid">
															{THINKING_VALUES.map((lvl) => {
																const map = m.thinkingLevelMap;
																const isNull = map && map[lvl] === null;
																const isEnabled = !isNull;
																const customVal =
																	map && map[lvl] !== null && map[lvl] !== undefined ? String(map[lvl]) : "";
																const defaultBudget = PRESET_BUDGETS[lvl];
																const placeholder =
																	defaultBudget !== undefined && defaultBudget !== null ? String(defaultBudget) : lvl;

																return (
																	<div key={lvl} className={`thinking-level-col ${isEnabled ? "enabled" : "disabled"}`}>
																		<div className="level-col-head">
																			<label className="level-check-label">
																				<input
																					type="checkbox"
																					checked={isEnabled}
																					onChange={(e) => {
																						const currentMap = { ...m.thinkingLevelMap };
																						if (e.target.checked) {
																							delete currentMap[lvl];
																						} else {
																							currentMap[lvl] = null;
																						}
																						setModelRow(idx, { thinkingLevelMap: currentMap });
																					}}
																				/>
																				<span className="level-name">{t(`thinking.${lvl}`) || lvl}</span>
																			</label>
																		</div>
																		{isEnabled && (
																			<input
																				type="text"
																				className="level-val-input"
																				value={customVal}
																				placeholder={placeholder}
																				title={t("modelConfigRawBodyTitle")}
																				onChange={(e) => {
																					const currentMap = { ...m.thinkingLevelMap };
																					const val = e.target.value.trim();
																					if (!val) {
																						delete currentMap[lvl];
																					} else {
																						currentMap[lvl] = val;
																					}
																					setModelRow(idx, { thinkingLevelMap: currentMap });
																				}}
																			/>
																		)}
																	</div>
																);
															})}
														</div>
													</div>
												)}
											</div>
										))}

										<button
											type="button"
											className="btn sm"
											style={{ alignSelf: "flex-start", marginTop: 4 }}
											onClick={addModelRow}
										>
											<FiPlus /> {t("addModelRow")}
										</button>
									</div>
								</div>
							</div>
						)}

						{activeNav.type === "builtin" &&
							(() => {
								const p = providerStatus.find((x) => x.id === activeNav.id);
								if (!p) return null;
								const pkeys = providerKeys[p.id] ?? [];
								return (
									<div className="studio-card">
										<div className="studio-card-head">
											<div className="studio-card-title">
												<span>{t("builtinProviderTitle", { name: p.name })}</span>
												{p.configured && <span className="auth-badge">{t("configuredBadge")}</span>}
												{p.source && !p.configured && <span className="auth-badge dim">{p.source}</span>}
											</div>
											<div style={{ display: "flex", alignItems: "center", gap: 6 }}>
												<button
													type="button"
													className="btn sm"
													title={t("cloneProvider")}
													disabled={cloning === p.id}
													onClick={() => cloneBuiltin(p)}
												>
													<FiCopy /> {t("cloneProvider")}
												</button>
												<button
													type="button"
													className="btn sm"
													onClick={() => {
														setAppendingFor(appendingFor === p.id ? null : p.id);
														setAppendMsg(null);
													}}
												>
													<FiPlus /> {t("appendModel")}
												</button>
												{p.supportsApiKey && p.source === "stored" && !p.usingOAuth && (
													<button
														type="button"
														className="btn sm danger"
														title={t("clearKeyTitle")}
														onClick={() => clearBuiltinKey(p.id)}
													>
														<FiTrash2 /> {t("clearKey")}
													</button>
												)}
												<button
													type="button"
													className="iconbtn studio-card-close"
													title={t("close")}
													aria-label={t("close")}
													onClick={closeProviderDetail}
												>
													<FiX />
												</button>
											</div>
										</div>

										{p.supportsOAuth && (
											<ProviderOAuthControls
												provider={p}
												flow={providerOAuthFlows.find((f) => f.provider === p.id)}
												result={providerOAuthResults[p.id]}
											/>
										)}

										{p.supportsApiKey && (
											<div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
												<span style={{ fontSize: 12.5, fontWeight: 600 }}>{t("apiKeyManagement")}</span>
												<div className="provider-keys">
													{pkeys.length === 0 && <div className="provider-key-empty">{t("noKeyYet")}</div>}
													{pkeys.map((k) => (
														<div className={`provider-key-item ${k.active ? "active" : ""}`} key={k.name}>
															<span className="provider-key-dot">{k.active ? "●" : "○"}</span>
															<span className="provider-key-label">{k.name}</span>
															{!k.active && (
																<button
																	type="button"
																	className="iconbtn"
																	title={t("activateKey")}
																	onClick={() => activateKey(p.id, k.name)}
																>
																	<FiCheck />
																</button>
															)}
															<button
																type="button"
																className="iconbtn danger"
																title={t("removeKey")}
																onClick={() => removeKey(p.id, k.name)}
															>
																<FiTrash2 />
															</button>
														</div>
													))}
												</div>

												<div className="provider-add-key" style={{ marginTop: 6 }}>
													<input
														type="text"
														className="key-input key-input-name"
														placeholder={t("keyNamePh")}
														value={addKeyNames[p.id] ?? ""}
														onChange={(e) => setAddKeyNames((k) => ({ ...k, [p.id]: e.target.value }))}
													/>
													<input
														type="password"
														className="key-input key-input-value"
														placeholder={t("addKeyPlaceholder")}
														value={addKeys[p.id] ?? ""}
														onChange={(e) => setAddKeys((k) => ({ ...k, [p.id]: e.target.value }))}
													/>
													<button
														type="button"
														className="btn primary sm"
														disabled={!(addKeys[p.id] ?? "").trim() || addKeyBusy === p.id}
														onClick={() => addKey(p)}
													>
														<FiPlus /> {addKeyBusy === p.id ? t("savingKey") : t("addKey")}
													</button>
												</div>
											</div>
										)}

										{appendingFor === p.id && (
											<div
												style={{
													marginTop: 12,
													padding: 12,
													background: "var(--bg)",
													borderRadius: 8,
													border: "1px dashed var(--border-soft)",
												}}
											>
												<span style={{ fontSize: 12, fontWeight: 600, display: "block", marginBottom: 8 }}>
													{t("addBuiltinOverlay")}
												</span>
												<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
													<input
														type="text"
														className="key-input"
														placeholder={t("overlayModelIdPlaceholder")}
														value={appendId}
														onChange={(e) => setAppendId(e.target.value)}
													/>
													<input
														type="text"
														className="key-input"
														placeholder={t("overlayModelNamePlaceholder")}
														value={appendName}
														onChange={(e) => setAppendName(e.target.value)}
													/>
													<button
														type="button"
														className="btn primary sm"
														disabled={!appendId.trim() || appendBusy}
														onClick={() => submitAppend(p.id)}
													>
														<FiPlus /> {t("submitOverlayBtn")}
													</button>
												</div>
												{appendMsg && (
													<span
														style={{ fontSize: 12, color: appendMsg.ok ? "var(--green)" : "var(--red)", marginTop: 6 }}
													>
														{appendMsg.text}
													</span>
												)}
											</div>
										)}
									</div>
								);
							})()}

						{!editing && activeNav.type === "custom" && (
							<div className="studio-card studio-empty-card">
								<div className="studio-empty-icon">
									<FiCpu />
								</div>
								<p className="studio-empty-hint">{t("providerDetailEmptyHint")}</p>
								<button
									type="button"
									className="btn primary sm"
									onClick={() => {
										setActiveNav({ type: "custom", id: "" });
										setEditing(emptyDraft());
										setConnFeedback(null);
										setFetchMsg(null);
									}}
								>
									<FiPlus /> {t("addCustomProvider")}
								</button>
							</div>
						)}
					</div>
				</div>

				{candidateList && (
					<CandidatePickerModal
						candidates={candidateList}
						preselectedIds={editing?.models.map((m) => m.id.trim()).filter(Boolean) ?? []}
						onAdopt={adoptSelectedModels}
						onClose={() => setCandidateList(null)}
					/>
				)}
			</div>
		</div>
	);
}
