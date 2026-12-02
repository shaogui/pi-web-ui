import { useEffect, useMemo, useRef, useState } from "react";
import { FiEdit3, FiFileText, FiGitBranch, FiPlus, FiShare2, FiTrash2 } from "react-icons/fi";
import {
	collectTemplateTokens,
	DEFAULT_PROMPT_DISABLED,
	DEFAULT_PROMPT_TEMPLATE,
	effectiveTemplate,
	estimatePromptTokens,
	isLegacyPromptToken,
	isReadonlyPromptSource,
	overrideOf,
	PROMPT_TOKENS,
} from "../../../../server/prompt-composer.js";
import { appSend } from "../../app-globals";
import { useT } from "../../i18n";
import { reconcileOverrideDraft, releaseConfirmedDrafts } from "../../settings-sync";
import type { UiSettingsState } from "../../types";
import { CopyButton } from "../copy-button";
import { GlobalPromptFiles } from "../GlobalPromptFiles";
import { HintTip } from "../HintTip";
import type { PresetShareTab } from "../PresetShareModal";
import { PromptOverrideEditor } from "./PromptOverrideEditor";

export interface PromptTabPatch {
	promptMode?: "append" | "replace";
	customSystemPrompt?: string;
	promptTemplate?: string;
	promptOverrides?: Record<string, string>;
	promptDisabled?: string[];
	scmCommitMsgPromptMode?: "append" | "replace";
	scmCommitMsgPrompt?: string;
	planModePromptMode?: "append" | "replace";
	planModePrompt?: string;
}

/** 设置页「提示词」Tab：系统提示词拼装、片段覆盖、预设模板、提交信息与计划模式提示词。 */
export function PromptTab({
	settings,
	serverSettings,
	onPatch,
	onJumpToModels,
	onOpenPresetShare,
}: {
	settings: UiSettingsState;
	serverSettings: UiSettingsState;
	onPatch: (patch: PromptTabPatch) => void;
	onJumpToModels: () => void;
	onOpenPresetShare: (target: { name: string; tab: PresetShareTab }) => void;
}) {
	const t = useT();
	const tt = (k: string) => t(k as Parameters<typeof t>[0]);

	const [promptTemplateDraft, setPromptTemplateDraft] = useState("");
	const promptTemplateDraftRef = useRef(promptTemplateDraft);
	promptTemplateDraftRef.current = promptTemplateDraft;
	const templateDebounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	/** 模板有未回执的本地修改：服务端快照不得覆盖（focus 只是其中一种情况） */
	const templateDirtyRef = useRef(false);
	/** 服务端已确认的模板值（未回执前不得被服务端快照覆盖） */
	const templateSentRef = useRef<string | null>(null);

	const [promptOverridesDraft, setPromptOverridesDraft] = useState<Record<string, string>>({});
	const promptOverridesDraftRef = useRef(promptOverridesDraft);
	promptOverridesDraftRef.current = promptOverridesDraft;
	/** 已改但未拿到服务端回执的 token：草稿重建时必须保留，否则“保存了又变回去” */
	const overridesDirtyRef = useRef<Set<string>>(new Set());
	const overrideCommitTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
	const templateFocus = useRef(false);
	const overrideFocus = useRef<string | null>(null);
	const [editingSource, setEditingSource] = useState<string | null>(null);
	const [openSource, setOpenSource] = useState<string | null>(null);
	const [defaultOpen, setDefaultOpen] = useState<Record<string, boolean>>({});

	const [scmMsgDraft, setScmMsgDraft] = useState("");
	const [scmMsgMode, setScmMsgMode] = useState<"append" | "replace">("append");
	const scmMsgFocus = useRef(false);
	const [planModeDraft, setPlanModeDraft] = useState("");
	const [planModeMode, setPlanModeMode] = useState<"append" | "replace">("append");
	const planModeFocus = useRef(false);
	const [showFullPrompt, setShowFullPrompt] = useState(false);
	const [showToolsSchema, setShowToolsSchema] = useState(false);
	const [promptTemplateName, setPromptTemplateName] = useState("");

	const promptTokenEstimate = useMemo(
		() => estimatePromptTokens(settings.effectiveSystemPrompt ?? ""),
		[settings.effectiveSystemPrompt],
	);
	const toolsSchemaTokenEstimate = useMemo(
		() => estimatePromptTokens(settings.toolsSchema ?? ""),
		[settings.toolsSchema],
	);
	const totalContextTokenEstimate = promptTokenEstimate + toolsSchemaTokenEstimate;

	useEffect(() => {
		if (!templateDirtyRef.current) {
			setPromptTemplateDraft(settings.promptTemplate ?? "");
			promptTemplateDraftRef.current = settings.promptTemplate ?? "";
		}
		const keepTokens = new Set<string>(overridesDirtyRef.current);
		if (overrideFocus.current) keepTokens.add(overrideFocus.current);
		setPromptOverridesDraft((prev) => {
			const next = reconcileOverrideDraft(prev, settings.promptOverrides, keepTokens);
			promptOverridesDraftRef.current = next;
			return next;
		});
		setScmMsgMode(settings.scmCommitMsgPromptMode);
		if (!scmMsgFocus.current) {
			setScmMsgDraft(
				settings.scmCommitMsgPromptMode === "append" || settings.scmCommitMsgPrompt
					? settings.scmCommitMsgPrompt
					: settings.scmCommitMsgDefaultPrompt || "",
			);
		}
		setPlanModeMode(settings.planModePromptMode);
		if (!planModeFocus.current) {
			setPlanModeDraft(
				settings.planModePromptMode === "append" || settings.planModePrompt
					? settings.planModePrompt
					: settings.planModeDefaultPrompt || "",
			);
		}
	}, [settings]);

	// 服务端回执到达：解除本地占用（用服务端快照比对，不能用叠加了本次补丁的 settings，否则永远算“已确认”）
	useEffect(() => {
		const released = releaseConfirmedDrafts(
			overridesDirtyRef.current,
			promptOverridesDraftRef.current,
			serverSettings.promptOverrides,
		);
		if (released.size !== overridesDirtyRef.current.size) overridesDirtyRef.current = released;
		if (templateDirtyRef.current && templateSentRef.current === (serverSettings.promptTemplate ?? "")) {
			templateDirtyRef.current = false;
		}
	}, [serverSettings]);

	const clearOverrideTimer = (token: string) => {
		const timer = overrideCommitTimers.current.get(token);
		if (timer) {
			clearTimeout(timer);
			overrideCommitTimers.current.delete(token);
		}
	};

	const commitOverride = (token: string) => {
		clearOverrideTimer(token);
		const val = promptOverridesDraftRef.current[token] ?? "";
		if (val === ((serverSettings.promptOverrides ?? {})[token] ?? "")) return;
		overridesDirtyRef.current.add(token);
		onPatch({ promptOverrides: { [token]: val } });
	};

	const scheduleOverrideCommit = (token: string) => {
		clearOverrideTimer(token);
		overrideCommitTimers.current.set(
			token,
			setTimeout(() => {
				overrideCommitTimers.current.delete(token);
				commitOverride(token);
			}, 800),
		);
	};

	const resetOverride = (token: string) => {
		if (overrideFocus.current === token) overrideFocus.current = null;
		clearOverrideTimer(token);
		overridesDirtyRef.current.delete(token);
		setEditingSource(null);
		setPromptOverridesDraft((p) => {
			const n = { ...p };
			delete n[token];
			promptOverridesDraftRef.current = n;
			return n;
		});
		if ((settings.promptOverrides ?? {})[token] !== undefined) {
			onPatch({ promptOverrides: { [token]: "" } });
		}
	};

	const toggleDefault = (tk: string) => setDefaultOpen((p) => ({ ...p, [tk]: !p[tk] }));

	const seedFromDefault = (tk: string, def: string) => {
		overridesDirtyRef.current.add(tk);
		setPromptOverridesDraft((p) => {
			const next = { ...p, [tk]: def };
			promptOverridesDraftRef.current = next;
			return next;
		});
		setEditingSource(tk);
	};

	const resetAllPrompt = () => {
		if (templateDebounceTimer.current) {
			clearTimeout(templateDebounceTimer.current);
			templateDebounceTimer.current = null;
		}
		for (const token of overrideCommitTimers.current.keys()) clearOverrideTimer(token);
		templateFocus.current = false;
		overrideFocus.current = null;
		overridesDirtyRef.current.clear();
		templateDirtyRef.current = false;
		setPromptTemplateDraft(DEFAULT_PROMPT_TEMPLATE);
		promptTemplateDraftRef.current = DEFAULT_PROMPT_TEMPLATE;
		setPromptOverridesDraft({});
		promptOverridesDraftRef.current = {};
		const clearing: Record<string, string> = {};
		for (const tk of new Set([
			...Object.keys(serverSettings.promptOverrides ?? {}),
			...Object.keys(settings.promptOverrides ?? {}),
		])) {
			clearing[tk] = "";
		}
		onPatch({
			promptTemplate: DEFAULT_PROMPT_TEMPLATE,
			promptOverrides: clearing,
			promptDisabled: [...DEFAULT_PROMPT_DISABLED],
		});
	};

	const templateCustom = useMemo(() => {
		const raw = promptTemplateDraft.trim();
		if (!raw || raw === DEFAULT_PROMPT_TEMPLATE) return null;
		const all = collectTemplateTokens(raw);
		const toks = all.filter((tk) => (PROMPT_TOKENS as readonly string[]).includes(tk) && !isLegacyPromptToken(tk));
		const rest = raw.replace(/\{\{\s*[\w]+\s*\}\}/g, " ").trim();
		const unknown = all.some((tk) => !(PROMPT_TOKENS as readonly string[]).includes(tk) || isLegacyPromptToken(tk));
		return { toks, hasExtras: rest.length > 0 || unknown };
	}, [promptTemplateDraft]);

	const assemblyRows: readonly string[] = templateCustom ? templateCustom.toks : PROMPT_TOKENS;
	const sourceEnabled = (tk: string) =>
		templateCustom ? templateCustom.toks.includes(tk) : !(settings.promptDisabled ?? []).includes(tk);
	const offSourceChips = templateCustom ? PROMPT_TOKENS.filter((tk) => !templateCustom.toks.includes(tk)) : [];

	const setTemplateValue = (nextRaw: string) => {
		if (templateDebounceTimer.current) {
			clearTimeout(templateDebounceTimer.current);
			templateDebounceTimer.current = null;
		}
		const next = nextRaw === DEFAULT_PROMPT_TEMPLATE ? "" : nextRaw;
		setPromptTemplateDraft(next);
		promptTemplateDraftRef.current = next;
		if (next === (serverSettings.promptTemplate ?? "")) {
			templateDirtyRef.current = false;
			return;
		}
		templateDirtyRef.current = true;
		templateSentRef.current = next;
		onPatch({ promptTemplate: next });
	};

	const toggleSource = (tk: string, on: boolean) => {
		if (templateCustom) {
			const toks = templateCustom.toks.filter((x) => x !== tk);
			if (on) toks.push(tk);
			setTemplateValue(toks.map((k) => `{{${k}}}`).join("\n\n"));
			return;
		}
		const cur = new Set(settings.promptDisabled ?? []);
		if (on) cur.delete(tk);
		else cur.add(tk);
		onPatch({ promptDisabled: [...cur] });
	};

	const moveSource = (idx: number, dir: 1 | -1) => {
		const j = idx + dir;
		if (j < 0 || j >= assemblyRows.length) return;
		const list = [...assemblyRows];
		[list[idx], list[j]] = [list[j], list[idx]];
		if (templateCustom) {
			setTemplateValue(list.map((k) => `{{${k}}}`).join("\n\n"));
			return;
		}
		const dis = new Set(settings.promptDisabled ?? []);
		setTemplateValue(
			list
				.filter((k) => !dis.has(k))
				.map((k) => `{{${k}}}`)
				.join("\n\n"),
		);
	};

	const promptTemplates = useMemo(() => settings.presets.filter((p) => p.scope === "prompt"), [settings.presets]);

	const templateActive = (p: (typeof settings.presets)[number]) => {
		if (effectiveTemplate(p.promptTemplate) !== effectiveTemplate(serverSettings.promptTemplate)) return false;
		const normOv = (m: Record<string, string> | undefined) =>
			Object.entries(m ?? {})
				.filter(([, v]) => v.trim())
				.map(([k, v]) => `${k}=${v.trim()}`)
				.sort()
				.join("|");
		if (normOv(p.promptOverrides) !== normOv(serverSettings.promptOverrides)) return false;
		const normList = (l: string[] | undefined) => [...(l ?? [])].sort().join("|");
		return normList(p.promptDisabled) === normList(serverSettings.promptDisabled);
	};

	const templateMeta = (p: (typeof settings.presets)[number]) => {
		const toks = collectTemplateTokens(effectiveTemplate(p.promptTemplate));
		const est = toks.reduce(
			(n, tk) =>
				n + estimatePromptTokens(overrideOf(p.promptOverrides, tk) || settings.promptSourceDefaults?.[tk] || ""),
			0,
		);
		const ovs = Object.values(p.promptOverrides ?? {}).filter((v) => v.trim()).length;
		const off = (p.promptDisabled ?? []).length;
		return `≈${est.toLocaleString()} · ${t("promptTemplateMetaOv", { n: ovs })}${off ? ` · ${t("promptTemplateMetaOff", { n: off })}` : ""}`;
	};

	const savePromptTemplate = () => {
		const n = promptTemplateName.trim();
		if (!n) return;
		appSend({ type: "save_preset", name: n, groups: ["prompt"] });
		setPromptTemplateName("");
	};

	const flushAllDrafts = () => {
		if (templateDebounceTimer.current) {
			clearTimeout(templateDebounceTimer.current);
			templateDebounceTimer.current = null;
		}
		const curTpl = promptTemplateDraftRef.current;
		if (curTpl !== (serverSettings.promptTemplate ?? "")) {
			templateDirtyRef.current = true;
			templateSentRef.current = curTpl;
			onPatch({ promptTemplate: curTpl });
		}
		templateFocus.current = false;

		for (const token of overrideCommitTimers.current.keys()) clearOverrideTimer(token);
		const curOvs = promptOverridesDraftRef.current;
		const savedOvs = serverSettings.promptOverrides ?? {};
		const patchOvs: Record<string, string> = {};
		let hasOvsDiff = false;
		for (const tk of new Set([...Object.keys(curOvs), ...overridesDirtyRef.current])) {
			const val = curOvs[tk] ?? "";
			const def = settings.promptSourceDefaults?.[tk] ?? "";
			const effVal = val.trim() && val === def ? "" : val;
			if (effVal !== (savedOvs[tk] ?? "")) {
				patchOvs[tk] = effVal;
				hasOvsDiff = true;
			}
		}
		if (hasOvsDiff) {
			for (const tk of Object.keys(patchOvs)) overridesDirtyRef.current.add(tk);
			onPatch({ promptOverrides: patchOvs });
		}
		overrideFocus.current = null;
	};

	const flushRef = useRef(flushAllDrafts);
	flushRef.current = flushAllDrafts;
	useEffect(() => {
		return () => {
			flushRef.current();
		};
	}, []);

	const hasPromptCustom =
		(promptTemplateDraft.trim() && promptTemplateDraft.trim() !== DEFAULT_PROMPT_TEMPLATE) ||
		Object.values(promptOverridesDraft).some((v) => v.trim());

	return (
		<>
			<div className="set-section prompt-a">
				<div className="prompt-a-engine-note">
					<span className="prompt-a-dot" />
					<span className="prompt-a-engine-name">{t("settingsSystemPrompt")}</span>
					<HintTip text={`${t("promptComposeHint")}\n${t("promptComposeDesc")}`} />
					<button type="button" className="prompt-a-engine-jump" onClick={onJumpToModels}>
						{t("settingsEngineSection")} ›
					</button>
				</div>
				{totalContextTokenEstimate > 0 ? (
					<div className="set-token-meter-card">
						<div className="set-token-meter-header">
							<div className="set-token-meter-stats">
								<span className="set-token-tag prompt-tag">
									<span className="set-token-dot prompt-dot" />
									{t("settingsSystemPrompt")} {promptTokenEstimate.toLocaleString()}
								</span>
								<span className="set-token-tag tools-tag">
									<span className="set-token-dot tools-dot" />
									{t("settingsTools")} Schema {toolsSchemaTokenEstimate.toLocaleString()}
								</span>
								<span className="set-token-tag total-tag">
									{t("settingsPromptContextTotal", { n: totalContextTokenEstimate.toLocaleString() })}
								</span>
							</div>
							<span className="set-token-safe-badge">🛡️ {t("settingsContextSafeZone")}</span>
						</div>
						<div className="set-token-bar-track">
							<div
								className="set-token-bar-segment prompt-segment"
								style={{
									width: `${Math.max(2, Math.min(100, (promptTokenEstimate / totalContextTokenEstimate) * 100))}%`,
								}}
								title={`${t("settingsSystemPrompt")}: ${promptTokenEstimate.toLocaleString()} tokens`}
							/>
							<div
								className="set-token-bar-segment tools-segment"
								style={{
									width: `${Math.max(2, Math.min(100, (toolsSchemaTokenEstimate / totalContextTokenEstimate) * 100))}%`,
								}}
								title={`Tools Schema: ${toolsSchemaTokenEstimate.toLocaleString()} tokens`}
							/>
						</div>
						<div className="set-token-bar-footer">
							<span className="set-token-cache-hint">✓ {t("settingsCacheReady")}</span>
							<div className="set-prompt-view-triggers">
								<button
									type="button"
									className="set-view-prompt-btn"
									aria-expanded={showFullPrompt}
									onClick={() => setShowFullPrompt((v) => !v)}
								>
									<span>{t("settingsViewPrompt")}</span>
									{promptTokenEstimate > 0 && (
										<span className="set-prompt-token-est">
											{t("settingsViewPromptTokens", { n: promptTokenEstimate.toLocaleString() })}
										</span>
									)}
									<span>{showFullPrompt ? "▴" : "▾"}</span>
								</button>
								<button
									type="button"
									className="set-view-prompt-btn"
									aria-expanded={showToolsSchema}
									onClick={() => setShowToolsSchema((v) => !v)}
								>
									<span>{t("settingsViewToolsSchema")}</span>
									{toolsSchemaTokenEstimate > 0 && (
										<span className="set-prompt-token-est">
											{t("settingsViewPromptTokens", { n: toolsSchemaTokenEstimate.toLocaleString() })}
										</span>
									)}
									<span>{showToolsSchema ? "▴" : "▾"}</span>
								</button>
							</div>
						</div>
					</div>
				) : (
					<div className="set-prompt-view-triggers">
						<button
							type="button"
							className="set-view-prompt-btn"
							aria-expanded={showFullPrompt}
							onClick={() => setShowFullPrompt((v) => !v)}
						>
							<span>{t("settingsViewPrompt")}</span>
							{promptTokenEstimate > 0 && (
								<span className="set-prompt-token-est">
									{t("settingsViewPromptTokens", { n: promptTokenEstimate.toLocaleString() })}
								</span>
							)}
							<span>{showFullPrompt ? "▴" : "▾"}</span>
						</button>
						<button
							type="button"
							className="set-view-prompt-btn"
							aria-expanded={showToolsSchema}
							onClick={() => setShowToolsSchema((v) => !v)}
						>
							<span>{t("settingsViewToolsSchema")}</span>
							{toolsSchemaTokenEstimate > 0 && (
								<span className="set-prompt-token-est">
									{t("settingsViewPromptTokens", { n: toolsSchemaTokenEstimate.toLocaleString() })}
								</span>
							)}
							<span>{showToolsSchema ? "▴" : "▾"}</span>
						</button>
					</div>
				)}
				{showFullPrompt && (
					<div className="set-prompt-view">
						<div className="set-prompt-view-head">
							<span>{t("settingsViewPrompt")}</span>
							<HintTip text={t("settingsViewPromptHint")} />
							<CopyButton text={settings.effectiveSystemPrompt} />
						</div>
						{settings.effectiveSystemPrompt ? (
							<pre className="set-prompt-view-text">{settings.effectiveSystemPrompt}</pre>
						) : (
							<p className="set-empty">{t("settingsViewPromptEmpty")}</p>
						)}
					</div>
				)}
				{showToolsSchema && (
					<div className="set-prompt-view">
						<div className="set-prompt-tools">
							<div className="set-prompt-view-head">
								<span>{t("settingsViewToolsSchema")}</span>
								<HintTip text={t("settingsViewToolsSchemaHint")} />
								<CopyButton text={settings.toolsSchema} />
							</div>
							{settings.toolsSchema ? (
								<pre className="set-prompt-view-text">{settings.toolsSchema}</pre>
							) : (
								<p className="set-empty">{t("settingsViewToolsSchemaEmpty")}</p>
							)}
						</div>
					</div>
				)}
				<>
					<GlobalPromptFiles onApplied={() => appSend({ type: "extensions_reload" })} />
					<details className="set-field prompt-templates set-fold">
						<summary className="prompt-templates-head">
							<span className="set-field-label">{t("promptTemplateLibLabel")}</span>
							<HintTip text={t("promptTemplateLibHint")} />
							<span className="set-count">{promptTemplates.length}</span>
							<span className="set-fold-chev" aria-hidden="true">
								▾
							</span>
						</summary>
						<div className="prompt-templates-body">
							<div className="prompt-templates-actions">
								<button
									type="button"
									className="set-btn-mini"
									onClick={() => onOpenPresetShare({ name: "", tab: "import" })}
								>
									{t("presetShareImportBtn")}
								</button>
							</div>
							{promptTemplates.length === 0 ? (
								<p className="set-hint">{t("promptTemplateEmpty")}</p>
							) : (
								<div className="prompt-template-list">
									{promptTemplates.map((p) => {
										const active = templateActive(p);
										return (
											<div className={`prompt-template-row${active ? " active" : ""}`} key={p.name}>
												<span className="prompt-template-name">{p.name}</span>
												{active && <span className="prompt-template-badge">{t("promptTemplateActive")}</span>}
												<span className="set-muted prompt-template-meta">{templateMeta(p)}</span>
												<span className="prompt-template-actions">
													{!active && (
														<button
															type="button"
															className="set-btn-mini"
															onClick={() => appSend({ type: "apply_preset", name: p.name })}
														>
															{t("promptTemplateApply")}
														</button>
													)}
													<button
														type="button"
														className="set-icon-btn"
														title={t("presetShare")}
														onClick={() => onOpenPresetShare({ name: p.name, tab: "export" })}
													>
														<FiShare2 />
													</button>
													<button
														type="button"
														className="set-icon-btn danger"
														title={t("deletePreset")}
														onClick={() => appSend({ type: "delete_preset", name: p.name })}
													>
														<FiTrash2 />
													</button>
												</span>
											</div>
										);
									})}
								</div>
							)}
							<div className="set-preset-save">
								<input
									className="set-input"
									placeholder={t("promptTemplateSaveNamePh")}
									value={promptTemplateName}
									onChange={(e) => setPromptTemplateName(e.target.value)}
									onKeyDown={(e) => {
										if (e.key === "Enter") savePromptTemplate();
									}}
								/>
								<button
									type="button"
									className="set-save-btn"
									disabled={!promptTemplateName.trim()}
									onClick={savePromptTemplate}
								>
									<FiPlus /> {t("promptTemplateSaveBtn")}
								</button>
							</div>
						</div>
					</details>
					<div className="set-field prompt-sources">
						<div className="prompt-sources-head">
							<label className="set-field-label">{t("promptAssemblyLabel")}</label>
							<HintTip text={t("promptAssemblyHint")} />
							<span className="set-muted prompt-assembly-count">
								{assemblyRows.filter((tk) => sourceEnabled(tk)).length}/{PROMPT_TOKENS.length}
							</span>
						</div>
						{templateCustom?.hasExtras && <p className="prompt-assembly-warn">{t("promptAssemblyLegacyWarn")}</p>}
						<div className="prompt-src-list" role="group" aria-label={t("promptSourcesLabel")}>
							{assemblyRows.map((tk, idx) => {
								const v = promptOverridesDraft[tk] ?? "";
								const def = settings.promptSourceDefaults?.[tk] ?? "";
								const on = sourceEnabled(tk);
								const open = openSource === tk;
								const edited = Boolean(v.trim());
								const readonly = isReadonlyPromptSource(tk);
								const isLong = def.split("\n").length > 6 || def.length > 480;
								const effTokens = on ? estimatePromptTokens(v.trim() ? v : def) : 0;
								const shownDef = readonly && edited ? v : def;
								return (
									<div className={`prompt-src${on ? "" : " off"}${open ? " open" : ""}`} data-token={tk} key={tk}>
										<div className="prompt-src-row">
											<button
												type="button"
												role="switch"
												aria-checked={on}
												className={`set-switch${on ? " on" : ""}`}
												title={t("promptToggleEnabled")}
												onClick={() => toggleSource(tk, !on)}
											>
												<span className="set-switch-knob" />
											</button>
											<button
												type="button"
												className="prompt-src-main"
												aria-expanded={open}
												onClick={() => {
													const next = open ? null : tk;
													setOpenSource(next);
													if (next) setEditingSource(next);
												}}
											>
												<span className="prompt-src-name">{tt(`promptTok_${tk}`)}</span>
												<span className="prompt-src-desc">{tt(`promptTok_${tk}_desc`)}</span>
											</button>
											{edited ? (
												<span className="prompt-src-flag edited">{t("promptSecEdited")}</span>
											) : (
												<span className="prompt-src-flag" title={readonly ? t("promptReadonlyBadge") : undefined}>
													{t("promptAutoBadge")}
												</span>
											)}
											<span className="prompt-src-meta">≈{effTokens.toLocaleString()}</span>
											<span className="prompt-src-move">
												<button
													type="button"
													className="set-btn-mini"
													disabled={idx === 0}
													title={t("promptMoveUp")}
													onClick={() => moveSource(idx, -1)}
												>
													↑
												</button>
												<button
													type="button"
													className="set-btn-mini"
													disabled={idx === assemblyRows.length - 1}
													title={t("promptMoveDown")}
													onClick={() => moveSource(idx, 1)}
												>
													↓
												</button>
											</span>
											<span className={`prompt-src-chev${open ? " open" : ""}`} aria-hidden="true">
												▾
											</span>
										</div>
										{open && (
											<div className="prompt-src-body">
												<div className="prompt-src-label">
													<span>{tt(`promptSec_${tk}_edit`)}</span>
													<em>{tt(`promptSec_${tk}_hint`)}</em>
												</div>
												{readonly ? (
													<>
														<div
															className={`source-default readonly${shownDef.trim() ? "" : " empty"}`}
															title={t("promptReadonlyTitle")}
														>
															{shownDef.trim() ? (
																<>
																	<pre
																		className={`source-default-text${
																			isLong ? (defaultOpen[tk] ? " expanded" : " clamped") : ""
																		}`}
																	>
																		{shownDef}
																	</pre>
																	{isLong && (
																		<button
																			type="button"
																			className="source-default-toggle"
																			onClick={() => toggleDefault(tk)}
																		>
																			{defaultOpen[tk] ? t("promptSourceCollapse") : t("promptSourceExpand")}
																		</button>
																	)}
																</>
															) : (
																<span className="source-default-empty">{t("promptSourceDefaultEmpty")}</span>
															)}
														</div>
														{edited && (
															<div className="prompt-src-foot">
																<button
																	type="button"
																	className="set-btn-mini"
																	title={t("promptReadonlyLockedHint")}
																	onClick={() => resetOverride(tk)}
																>
																	{t("promptResetSource")}
																</button>
															</div>
														)}
													</>
												) : (
													<>
														<textarea
															className="set-prompt-input override-input"
															rows={Math.min(10, Math.max(1, v.split("\n").length))}
															autoFocus={editingSource === tk}
															placeholder={t("promptOverridePlaceholder")}
															value={v}
															onFocus={(e) => {
																overrideFocus.current = tk;
																setEditingSource(tk);
																const el = e.currentTarget as HTMLTextAreaElement;
																if (el.value && el.value === def)
																	el.setSelectionRange(el.value.length, el.value.length);
															}}
															onBlur={() => {
																if (overrideFocus.current === tk) overrideFocus.current = null;
																const val = promptOverridesDraftRef.current[tk] ?? "";
																if (val.trim() && val === def) {
																	resetOverride(tk);
																	return;
																}
																commitOverride(tk);
															}}
															onChange={(e) => {
																const val = e.target.value;
																overridesDirtyRef.current.add(tk);
																setPromptOverridesDraft((p) => {
																	const next = { ...p, [tk]: val };
																	promptOverridesDraftRef.current = next;
																	return next;
																});
																scheduleOverrideCommit(tk);
															}}
														/>
														<div className="prompt-src-foot">
															{def.trim() ? (
																<button
																	type="button"
																	className="source-default-toggle"
																	onClick={() => toggleDefault(tk)}
																>
																	{defaultOpen[tk] ? t("promptSourceCollapse") : t("promptSecShowDefault")}
																</button>
															) : (
																<span className="set-muted">{t("promptSourceDefaultEmpty")}</span>
															)}
															<span className="prompt-src-foot-spacer" />
															{edited && (
																<button type="button" className="set-btn-mini" onClick={() => resetOverride(tk)}>
																	{t("promptResetSource")}
																</button>
															)}
														</div>
														{defaultOpen[tk] && def.trim() && (
															<div className="prompt-src-ref" title={t("promptSourceDefaultEditHint")}>
																<div className="prompt-src-ref-head">
																	<span className="set-muted">{t("promptSourceRefLabel")}</span>
																</div>
																<pre className="source-default-text expanded">{def}</pre>
																{!edited && (
																	<button
																		type="button"
																		className="override-seed-btn"
																		title={t("promptSourceSeedTip")}
																		onClick={() => seedFromDefault(tk, def)}
																	>
																		{t("promptSourceSeedButton")}
																	</button>
																)}
															</div>
														)}
													</>
												)}
											</div>
										)}
									</div>
								);
							})}
						</div>
						{offSourceChips.length > 0 && (
							<div className="compose-toolbar">
								<span className="set-field-label set-muted">{t("promptAssemblyOff")}</span>
								{offSourceChips.map((tk) => (
									<button
										key={tk}
										type="button"
										className="token-chip"
										title={t("promptAssemblyAddHint")}
										onClick={() => toggleSource(tk, true)}
									>
										{tt(`promptTok_${tk}`)}
									</button>
								))}
							</div>
						)}
						<div className="compose-toolbar">
							<button type="button" className="set-btn" onClick={resetAllPrompt} disabled={!hasPromptCustom}>
								{t("promptResetAll")}
							</button>
						</div>
					</div>
				</>
			</div>

			<details className="set-section prompt-a-fold">
				<summary className="prompt-a-fold-head">
					<FiGitBranch className="set-section-icon" />
					{t("scmCommitMsgSettingsTitle")}
					<HintTip text={t("scmCommitMsgSettingsDesc")} />
					<span className="prompt-a-fold-chev">›</span>
				</summary>
				<div className="prompt-a-fold-body">
					<PromptOverrideEditor
						mode={scmMsgMode}
						onModeChange={setScmMsgMode}
						draft={scmMsgDraft}
						onDraftChange={setScmMsgDraft}
						defaultPrompt={settings.scmCommitMsgDefaultPrompt}
						placeholder={t("scmCommitMsgPromptPlaceholder")}
						rows={4}
						onCommit={(mode, text) => {
							onPatch({
								scmCommitMsgPromptMode: mode,
								scmCommitMsgPrompt: text,
							});
						}}
						hint={t("scmCommitMsgSettingsHint")}
						focusRef={scmMsgFocus}
					/>
				</div>
			</details>

			<details className="set-section prompt-a-fold">
				<summary className="prompt-a-fold-head">
					<FiEdit3 className="set-section-icon" />
					{t("planModePromptSettingsTitle")}
					<HintTip text={t("planModePromptSettingsDesc")} />
					<span className="prompt-a-fold-chev">›</span>
				</summary>
				<div className="prompt-a-fold-body">
					<PromptOverrideEditor
						mode={planModeMode}
						onModeChange={setPlanModeMode}
						draft={planModeDraft}
						onDraftChange={setPlanModeDraft}
						defaultPrompt={settings.planModeDefaultPrompt}
						placeholder={t("planModePromptPlaceholder")}
						rows={8}
						onCommit={(mode, text) => {
							onPatch({ planModePromptMode: mode, planModePrompt: text });
						}}
						modeLabel={t("planModePromptMode")}
						hint={t("planModePromptSettingsHint")}
						focusRef={planModeFocus}
					/>
				</div>
			</details>
		</>
	);
}
