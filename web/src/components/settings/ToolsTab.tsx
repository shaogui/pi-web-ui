import { useEffect, useMemo, useState } from "react";
import { FiShield, FiSliders, FiTool } from "react-icons/fi";
import { appSend } from "../../app-globals";
import { isZhLocale, useI18n, useT } from "../../i18n";
import { isWindowsPlatform } from "../../notify";
import { useEscapeKey } from "../../shortcut-stack";
import {
	applyFlowState,
	buildFlowCategories,
	buildOnDemandOptions,
	getFlowState,
	NEVER_LAZY_NAMES,
	nextFlowState,
} from "../../tool-inventory";
import type { UiPluginInfo, UiSettingsState, UiToolPromptOverride } from "../../types";
import type { ChatState } from "../../use-chat";
import { DSH_PERMISSION_ORDER, permLabelKey } from "../DshPermissionBar";
import { HintTip, TipButton } from "../HintTip";
import { ToolPromptEditor } from "../ToolPromptEditor";
import { FieldRow } from "./FieldRow";
import { ToggleRow } from "./ToggleRow";

export interface ToolsTabPatch {
	readDirEnabled?: boolean;
	internalMcpEnabled?: boolean;
	toolLazyLoading?: boolean;
	toolApprovalEnabled?: boolean;
	toolWatchdogTimeoutMs?: number;
	terminalBash?: boolean;
	terminalBashIdleMs?: number;
	terminalBashMaxForegroundMs?: number;
	codemodeMode?: "on" | "only";
	codemodeInlineBudget?: number;
	disabledAgentTools?: string[];
	disabledPluginTools?: string[];
	toolOnDemandTools?: string[];
	disabledMarkers?: string[];
	toolPromptOverrides?: Record<string, UiToolPromptOverride>;
}

/** 设置页「工具与标记」Tab：管理内置/插件工具流式三态、审批策略、终端接管与标记开关。 */
export function ToolsTab({
	settings,
	plugins,
	dshPermission,
	isClaude,
	isCodex,
	piPresetFiltering,
	piPresetName,
	blockedPresetCount,
	blockedPluginCount,
	isBlockedByPreset,
	onPatch,
	onOpenApprovalRules,
}: {
	settings: UiSettingsState;
	plugins: UiPluginInfo[];
	dshPermission: ChatState["dshPermission"];
	isClaude: boolean;
	isCodex: boolean;
	piPresetFiltering: boolean;
	piPresetName: string;
	blockedPresetCount: number;
	blockedPluginCount: number;
	isBlockedByPreset: (name: string) => boolean;
	onPatch: (patch: ToolsTabPatch) => void;
	onOpenApprovalRules: () => void;
}) {
	const t = useT();
	const { locale } = useI18n();
	const approvalPolicy = settings.approvalPolicy;

	const [editingToolPrompt, setEditingToolPrompt] = useState<string | null>(null);
	useEscapeKey(() => setEditingToolPrompt(null), Boolean(editingToolPrompt));
	const toolPromptEdits = settings.toolPromptOverrides ?? {};
	const editedToolNames = useMemo(() => new Set(Object.keys(toolPromptEdits)), [toolPromptEdits]);
	const [expandedToolConfigs, setExpandedToolConfigs] = useState<Set<string>>(() => new Set());
	const toggleToolConfigExpand = (name: string) => {
		setExpandedToolConfigs((prev) => {
			const next = new Set(prev);
			if (next.has(name)) next.delete(name);
			else next.add(name);
			return next;
		});
	};

	const applyToolPromptOverride = (name: string, override: UiToolPromptOverride | null) =>
		onPatch({ toolPromptOverrides: { [name]: override ?? {} } });

	const [idleMsDraft, setIdleMsDraft] = useState<string>(String(settings.terminalBashIdleMs ?? 15000));
	useEffect(() => {
		setIdleMsDraft(String(settings.terminalBashIdleMs ?? 15000));
	}, [settings.terminalBashIdleMs]);

	const [maxMsDraft, setMaxMsDraft] = useState<string>(String(settings.terminalBashMaxForegroundMs ?? 60000));
	useEffect(() => {
		setMaxMsDraft(String(settings.terminalBashMaxForegroundMs ?? 60000));
	}, [settings.terminalBashMaxForegroundMs]);

	const [watchdogMinDraft, setWatchdogMinDraft] = useState<string>(
		String(Math.round((settings.toolWatchdogTimeoutMs ?? 1200000) / 60_000)),
	);
	useEffect(() => {
		setWatchdogMinDraft(String(Math.round((settings.toolWatchdogTimeoutMs ?? 1200000) / 60_000)));
	}, [settings.toolWatchdogTimeoutMs]);

	const disabledTools = new Set(settings.disabledAgentTools ?? []);
	const disabledPlugins = new Set(settings.disabledPlugins ?? []);
	const onDemandTools = settings.toolOnDemandTools ?? [];
	const onDemandToolNames = new Set(onDemandTools);
	const onDemandEffectiveCount = onDemandTools.filter((n) => !NEVER_LAZY_NAMES.has(n)).length;

	const [toolFlowQuery, setToolFlowQuery] = useState("");
	const toolFlowMasterOn = settings.toolLazyLoading === true;
	const toolFlowInventory = buildOnDemandOptions({
		plugins,
		selections: [...onDemandTools, ...disabledTools, ...Array.from(new Set(settings.disabledPluginTools ?? []))],
	});
	const toolFlowCats = buildFlowCategories(toolFlowInventory, { isWindows: isWindowsPlatform() });

	const getFlowStateFor = (name: string) =>
		getFlowState(name, {
			disabled: disabledTools,
			disabledPlugin: new Set(settings.disabledPluginTools ?? []),
			onDemand: onDemandToolNames,
			masterOn: toolFlowMasterOn,
		});

	const cycleFlowTool = (name: string, isPlugin: boolean, neverLazy: boolean) => {
		if (neverLazy || isBlockedByPreset(name)) return;
		const cur = getFlowStateFor(name);
		const next = nextFlowState(cur, { masterOn: toolFlowMasterOn, neverLazy });
		const r = applyFlowState(name, next, {
			disabled: disabledTools,
			disabledPlugin: new Set(settings.disabledPluginTools ?? []),
			onDemand: onDemandToolNames,
			isPlugin,
		});
		const patch: ToolsTabPatch = {
			disabledAgentTools: r.disabled,
			disabledPluginTools: r.disabledPlugin,
			toolOnDemandTools: r.onDemand,
		};
		if (r.needMasterOn && !toolFlowMasterOn) patch.toolLazyLoading = true;
		onPatch(patch);
	};

	const bulkFlowCat = (names: string[], isPluginOf: (n: string) => boolean, target: "resident" | "lazy" | "off") => {
		const d = new Set(disabledTools);
		const dp = new Set(settings.disabledPluginTools ?? []);
		const od = new Set(onDemandToolNames);
		let needMaster = false;
		for (const n of names) {
			if (NEVER_LAZY_NAMES.has(n) || isBlockedByPreset(n)) continue;
			const r = applyFlowState(n, target, { disabled: d, disabledPlugin: dp, onDemand: od, isPlugin: isPluginOf(n) });
			d.clear();
			r.disabled.forEach((x) => d.add(x));
			dp.clear();
			r.disabledPlugin.forEach((x) => dp.add(x));
			od.clear();
			r.onDemand.forEach((x) => od.add(x));
			if (r.needMasterOn) needMaster = true;
		}
		const patch: ToolsTabPatch = {
			disabledAgentTools: [...d],
			disabledPluginTools: [...dp],
			toolOnDemandTools: [...od],
		};
		if (needMaster && !toolFlowMasterOn) patch.toolLazyLoading = true;
		onPatch(patch);
	};

	const disabledMarkers = new Set(settings.disabledMarkers ?? []);
	const markersOn = (settings.markers ?? []).filter((m) => m.enabled).length;
	const markersTotal = settings.markers?.length ?? 0;
	const toggleMarker = (name: string) => {
		const next = new Set(disabledMarkers);
		const currentlyEnabled = !next.has(name);
		if (currentlyEnabled) next.add(name);
		else next.delete(name);
		onPatch({ disabledMarkers: [...next] });
	};

	return (
		<div className="set-section">
			<div className="set-section-title">
				<FiTool className="set-section-icon" />
				{t("settingsTools")}
			</div>
			{piPresetFiltering && (
				<p className="set-catalog-hint warn">
					{t("toolsPresetBanner", { name: piPresetName, count: blockedPresetCount + blockedPluginCount })}{" "}
					<button
						type="button"
						className="chip"
						onClick={() => appSend({ type: "dsh_preset_default", preset: "standard" })}
					>
						{t("toolsBackToStandard")}
					</button>
				</p>
			)}
			<ToggleRow
				title={t("readDirEnabled")}
				tip={t("readDirEnabledDesc")}
				enabled={settings.readDirEnabled !== false}
				onToggle={() => onPatch({ readDirEnabled: settings.readDirEnabled === false })}
			/>
			{(isClaude || isCodex) && (
				<ToggleRow
					title={t("internalMcpEnabled")}
					tip={t("internalMcpEnabledDesc")}
					enabled={settings.internalMcpEnabled !== false}
					onToggle={() => onPatch({ internalMcpEnabled: settings.internalMcpEnabled === false })}
				/>
			)}
			<ToggleRow
				title={t("toolLazyLoading")}
				tip={t("toolLazyLoadingDesc")}
				enabled={settings.toolLazyLoading === true}
				onToggle={() => onPatch({ toolLazyLoading: settings.toolLazyLoading !== true })}
			/>

			<ToggleRow
				title={t("toolApprovalEnabled")}
				tip={t("toolApprovalEnabledDesc")}
				enabled={settings.toolApprovalEnabled !== false}
				onToggle={() => {
					onPatch({ toolApprovalEnabled: settings.toolApprovalEnabled === false });
				}}
				action={
					<button
						type="button"
						className="tpl-chip"
						onClick={onOpenApprovalRules}
						title={t("settingsApprovalRulesDesc")}
					>
						<FiShield /> {t("manageApprovalRules")}
					</button>
				}
			/>
			{dshPermission && dshPermission.options.length > 0 && (
				<div className="set-mode-row" style={{ marginTop: 8, marginBottom: 8 }}>
					<label className="set-field-label">
						{t("dshPermDefault")}
						<HintTip text={t("dshPermDefaultDesc")} />
					</label>
					<select
						className="set-select"
						value={dshPermission.defaultPreset}
						onChange={(e) => appSend({ type: "dsh_permission_default", preset: e.target.value })}
					>
						{DSH_PERMISSION_ORDER.filter((v) => dshPermission.options.some((o) => o.value === v)).map((v) => (
							<option key={v} value={v}>
								{t(permLabelKey(v))}
							</option>
						))}
					</select>
				</div>
			)}
			{approvalPolicy?.allowAll || (approvalPolicy?.categories.length ?? 0) > 0 ? (
				<div className="set-field" style={{ marginTop: 8 }}>
					<div className="set-field-label">
						{t("toolApprovalPolicyTitle")}
						<HintTip text={t("toolApprovalPolicyHint")} />
					</div>
					{approvalPolicy?.allowAll && (
						<div className="set-row">
							<span className="set-hint">{t("toolApprovalPolicyAllowAll")}</span>
							<button
								type="button"
								className="btn"
								onClick={() => appSend({ type: "set_approval_policy", allowAll: false })}
							>
								{t("toolApprovalPolicyRevoke")}
							</button>
						</div>
					)}
					{(approvalPolicy?.categories ?? []).map((c) => (
						<div className="set-row" key={c.id}>
							<span className="set-hint">{isZhLocale(locale) ? c.label : c.labelEn}</span>
							<button
								type="button"
								className="btn"
								onClick={() =>
									appSend({
										type: "set_approval_policy",
										categories: (approvalPolicy?.categories ?? []).filter((x) => x.id !== c.id).map((x) => x.id),
									})
								}
							>
								{t("toolApprovalPolicyRevoke")}
							</button>
						</div>
					))}
				</div>
			) : null}
			<FieldRow label={t("toolWatchdogTimeout")} tip={t("toolWatchdogTimeoutDesc")} htmlFor="tool-watchdog-timeout">
				<input
					id="tool-watchdog-timeout"
					className="set-input"
					type="number"
					min={0}
					step={1}
					placeholder={t("toolWatchdogOff")}
					value={watchdogMinDraft}
					onChange={(e) => setWatchdogMinDraft(e.target.value)}
					onBlur={() => {
						const raw = watchdogMinDraft.trim();
						const min = raw === "" ? 20 : Math.max(0, Math.floor(Number(raw) || 0));
						setWatchdogMinDraft(String(min));
						const ms = min * 60_000;
						if (ms !== settings.toolWatchdogTimeoutMs) {
							onPatch({ toolWatchdogTimeoutMs: ms });
						}
					}}
					onKeyDown={(e) => {
						if (e.key === "Enter") (e.target as HTMLInputElement).blur();
					}}
				/>
			</FieldRow>
			<ToggleRow
				title={t("terminalBashTakeover")}
				tip={t("terminalBashTakeoverDesc")}
				enabled={settings.terminalBash}
				onToggle={() => onPatch({ terminalBash: !settings.terminalBash })}
			/>
			{settings.terminalBash && (
				<>
					<FieldRow label={t("terminalBashIdleMs")} tip={t("terminalBashIdleMsDesc")} htmlFor="tb-idle-ms">
						<input
							id="tb-idle-ms"
							className="set-input"
							type="number"
							min={0}
							step={1000}
							value={idleMsDraft}
							onChange={(e) => setIdleMsDraft(e.target.value)}
							onBlur={() => {
								const n = Math.max(0, Math.floor(Number(idleMsDraft) || 0));
								setIdleMsDraft(String(n));
								if (n !== settings.terminalBashIdleMs) {
									onPatch({ terminalBashIdleMs: n });
								}
							}}
						/>
					</FieldRow>
					<FieldRow
						label={t("terminalBashMaxForegroundMs")}
						tip={t("terminalBashMaxForegroundMsDesc")}
						htmlFor="tb-max-ms"
					>
						<input
							id="tb-max-ms"
							className="set-input"
							type="number"
							min={0}
							step={1000}
							value={maxMsDraft}
							onChange={(e) => setMaxMsDraft(e.target.value)}
							onBlur={() => {
								const n = Math.max(0, Math.floor(Number(maxMsDraft) || 0));
								setMaxMsDraft(String(n));
								if (n !== settings.terminalBashMaxForegroundMs) {
									onPatch({ terminalBashMaxForegroundMs: n });
								}
							}}
						/>
					</FieldRow>
				</>
			)}
			{(() => {
				const blocked = isBlockedByPreset("codemode");
				const active = !blocked && !disabledTools.has("codemode");
				if (!active) return null;
				const expanded = expandedToolConfigs.has("codemode");
				return (
					<>
						<FieldRow label={t("codemodeModeLabel")} tip={t("codemodeModeHint")} htmlFor="codemode-mode-select">
							<div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
								<button
									type="button"
									className={`set-icon-btn tool-sub-config-btn${expanded ? " active" : ""}`}
									title={expanded ? t("collapseSection") : t("expandSection")}
									aria-expanded={expanded}
									aria-label={expanded ? t("collapseSection") : t("expandSection")}
									onClick={() => toggleToolConfigExpand("codemode")}
								>
									<FiSliders />
								</button>
								<select
									id="codemode-mode-select"
									className="set-select"
									style={{ width: "auto", minWidth: 140 }}
									value={settings.codemodeMode ?? "on"}
									onChange={(e) => onPatch({ codemodeMode: e.target.value as "on" | "only" })}
								>
									<option value="on">{t("codemodeModeOn")}</option>
									<option value="only">{t("codemodeModeOnly")}</option>
								</select>
							</div>
						</FieldRow>
						{expanded && (
							<FieldRow
								label={t("codemodeInlineBudgetLabel")}
								tip={t("codemodeInlineBudgetHint")}
								htmlFor="codemode-inline-budget"
							>
								<input
									id="codemode-inline-budget"
									type="number"
									className="set-input"
									min={500}
									max={50000}
									step={500}
									value={settings.codemodeInlineBudget ?? 3000}
									onChange={(e) => {
										const val = parseInt(e.target.value, 10);
										if (!isNaN(val) && val > 0) {
											onPatch({ codemodeInlineBudget: val });
										}
									}}
								/>
							</FieldRow>
						)}
					</>
				);
			})()}

			<div className="toolflow-top">
				<div className="toolflow-counts">
					{(() => {
						let rs = 0,
							lz = 0,
							of = 0;
						for (const c of toolFlowCats)
							for (const it of c.items) {
								const st = getFlowStateFor(it.name);
								if (st === "resident") rs++;
								else if (st === "lazy") lz++;
								else of++;
							}
						return (
							<>
								<span className="toolflow-count">
									{t("toolOnDemandTools")} · {onDemandEffectiveCount}
								</span>
								<span className="toolflow-count">
									{t("toolFlowResident")}
									<b>{rs}</b>
								</span>
								<span className="toolflow-count">
									{t("toolFlowLazy")}
									<b>{lz}</b>
								</span>
								<span className="toolflow-count">
									{t("toolFlowOff")}
									<b>{of}</b>
								</span>
							</>
						);
					})()}
					<HintTip text={t("toolOnDemandToolsDesc")} />
				</div>
				<div className="toolflow-search">
					<span>🔍</span>
					<input
						value={toolFlowQuery}
						onChange={(e) => setToolFlowQuery(e.target.value)}
						placeholder={t("settingsToolFlowSearch")}
					/>
					{toolFlowQuery && (
						<button type="button" className="tpl-chip" onClick={() => setToolFlowQuery("")}>
							×
						</button>
					)}
				</div>
			</div>
			{toolFlowCats.map((cat) => {
				const title = cat.titleKeys.map((key) => t(key)).join(" · ");
				const kw = toolFlowQuery.trim().toLowerCase();
				const items = cat.items.filter((it) => {
					if (!kw) return true;
					const desc =
						it.kind === "plugin"
							? (it.description ?? it.pluginName ?? "")
							: it.descKey
								? String(t(it.descKey as never) ?? "")
								: "";
					return (
						it.name.toLowerCase().includes(kw) ||
						desc.toLowerCase().includes(kw) ||
						(it.pluginName ?? "").toLowerCase().includes(kw)
					);
				});
				if (items.length === 0) return null;
				const isPluginCat = cat.id === "plugin" || cat.id === "orphan";
				const bulk = (target: "resident" | "lazy" | "off") =>
					bulkFlowCat(
						items.filter((it) => !NEVER_LAZY_NAMES.has(it.name)).map((it) => it.name),
						(n) => isPluginCat || toolFlowInventory.some((x) => x.name === n && x.kind === "plugin"),
						target,
					);
				const groups =
					cat.id === "plugin"
						? (() => {
								const order: string[] = [];
								const map = new Map<string, typeof items>();
								for (const it of items) {
									const pid = it.pluginId ?? "";
									if (!map.has(pid)) {
										map.set(pid, []);
										order.push(pid);
									}
									map.get(pid)!.push(it);
								}
								return order.map((pid) => {
									const list = map.get(pid)!;
									const first = list[0];
									return {
										key: pid || "__unknown__",
										label: first.pluginName ?? pid ?? t("settingsToolFlowUnknownPlugin"),
										sub: pid,
										list,
									};
								});
							})()
						: [{ key: "__all__", label: "", sub: "", list: items }];
				return (
					<div className="toolflow-cat" key={cat.id}>
						<div className="toolflow-chead">
							<b>{title}</b>
							<span className="sub">{t(cat.subKey)}</span>
							<span className="nums">
								{(() => {
									let rs = 0,
										lz = 0,
										of = 0;
									for (const it of items) {
										const st = getFlowStateFor(it.name);
										if (st === "resident") rs++;
										else if (st === "lazy") lz++;
										else of++;
									}
									return (
										<>
											<span>
												{t("settingsToolFlowStateResident")} {rs}
											</span>
											<span>
												{t("settingsToolFlowStateLazy")} {lz}
											</span>
											<span>
												{t("settingsToolFlowStateOff")} {of}
											</span>
										</>
									);
								})()}
							</span>
							<button type="button" className="tpl-chip" onClick={() => bulk("resident")}>
								{t("settingsBulkAllResident")}
							</button>
							<button type="button" className="tpl-chip" onClick={() => bulk("lazy")}>
								{t("settingsBulkAllLazy")}
							</button>
							<button type="button" className="tpl-chip" onClick={() => bulk("off")}>
								{t("settingsBulkAllOff")}
							</button>
						</div>
						{groups.map((g) => {
							const gBulk = (target: "resident" | "lazy" | "off") =>
								bulkFlowCat(
									g.list.filter((it) => !NEVER_LAZY_NAMES.has(it.name)).map((it) => it.name),
									() => true,
									target,
								);
							return (
								<div key={g.key}>
									{g.label ? (
										<div className="toolflow-subhead">
											<b>{g.label}</b>
											<span className="sub">{g.sub}</span>
											<span className="ops">
												<button type="button" className="tpl-chip" onClick={() => gBulk("resident")}>
													{t("settingsBulkAllResident")}
												</button>
												<button type="button" className="tpl-chip" onClick={() => gBulk("lazy")}>
													{t("settingsBulkAllLazy")}
												</button>
												<button type="button" className="tpl-chip" onClick={() => gBulk("off")}>
													{t("settingsBulkAllOff")}
												</button>
											</span>
										</div>
									) : null}
									<div className={cat.id === "plugin" ? "toolflow-flow toolflow-flow--wide" : "toolflow-flow"}>
										{g.list.map((item) => {
											const n = item.name;
											const neverLazy = item.neverLazy || NEVER_LAZY_NAMES.has(n);
											const blocked = isBlockedByPreset(n);
											const pluginOff = !!item.pluginId && disabledPlugins.has(item.pluginId);
											const st = getFlowStateFor(n);
											const desc =
												item.kind === "plugin"
													? (item.description ?? item.pluginName ?? "")
													: item.descKey
														? String(t(item.descKey as never) ?? "")
														: item.group;
											const stateLabel =
												st === "resident"
													? t("settingsToolFlowStateResident")
													: st === "lazy"
														? t("settingsToolFlowStateLazy")
														: t("settingsToolFlowStateOff");
											const reason = neverLazy
												? t("settingsToolFlowStateCoreResident")
												: blocked
													? t("toolsBlockedByPreset", { name: piPresetName })
													: pluginOff
														? t("pluginToolsDisabledByPlugin")
														: "";
											const fullDesc = desc || item.group;
											const capped = fullDesc.length > 42 ? fullDesc.slice(0, 42) + "…" : fullDesc;
											const disabled = neverLazy || blocked || pluginOff;
											const isPlugin = item.kind === "plugin" || item.kind === "orphan";
											return (
												<div
													key={n}
													role="button"
													tabIndex={disabled ? -1 : 0}
													className="toolflow-chip"
													data-s={st}
													aria-disabled={disabled}
													onClick={() => cycleFlowTool(n, isPlugin, neverLazy)}
													onKeyDown={(e) => {
														if (e.key === "Enter" || e.key === " ") {
															e.preventDefault();
															cycleFlowTool(n, isPlugin, neverLazy);
														}
													}}
												>
													<div className="nm" data-tip={n}>
														<span className="dot" />
														<span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{n}</span>
													</div>
													<div className="st">
														<span className="st-text">
															{stateLabel} · {desc || item.group}
														</span>
														<TipButton
															className="qbtn"
															tip={n + " · " + stateLabel + (reason ? " · " + reason : "") + " — " + capped}
															onClick={(e) => e.stopPropagation()}
															onKeyDown={(e) => e.stopPropagation()}
														>
															?
														</TipButton>
													</div>
													{!blocked && !pluginOff ? (
														<button
															type="button"
															className={"editbtn" + (editedToolNames.has(n) ? " has-edit" : "")}
															title={
																editedToolNames.has(n)
																	? t("settingsToolPromptCustomizedAction")
																	: t("settingsToolPromptEditAction")
															}
															onClick={(e) => {
																e.stopPropagation();
																setEditingToolPrompt(n);
															}}
														>
															{editedToolNames.has(n) ? "●✎" : "✎"}
														</button>
													) : null}
												</div>
											);
										})}
									</div>
								</div>
							);
						})}
					</div>
				);
			})}
			{markersTotal === 0 && <p className="set-empty">{t("loading")}...</p>}
			{markersTotal > 0 && settings.markers && (
				<div className="toolflow-cat">
					<div className="toolflow-chead">
						<b>{t("settingsMarkers")}</b>
						<HintTip text={`${t("settingsMarkersDesc")}\n${t("markerRenameTip")}`} />
						<span className="sub">
							{markersOn === 0
								? t("settingsMarkersAllOff")
								: t("settingsMarkersEnabledCount", { on: markersOn, total: markersTotal })}
						</span>
						<span className="ops">
							<button
								type="button"
								className="tpl-chip"
								onClick={() => {
									const keep = new Set(disabledMarkers);
									for (const m of settings.markers ?? []) keep.delete(m.name);
									onPatch({ disabledMarkers: [...keep] });
								}}
							>
								{t("toolFlowAllOn")}
							</button>
							<button
								type="button"
								className="tpl-chip"
								onClick={() => {
									const keep = new Set(disabledMarkers);
									for (const m of settings.markers ?? []) keep.add(m.name);
									onPatch({ disabledMarkers: [...keep] });
								}}
							>
								{t("settingsBulkAllOff")}
							</button>
						</span>
					</div>
					<div className="toolflow-flow toolflow-flow--wide">
						{settings.markers.map((m) => {
							const displayName = m.label
								? m.label
								: m.name === "notify"
									? t("markerGroupNotify")
									: m.name === "conv"
										? t("markerGroupRename")
										: m.name === "action"
											? t("markerGroupAction")
											: m.name;
							const detail =
								displayName + " · " + (m.enabled ? t("settingsMarkerStateOn") : t("settingsMarkerStateOff"));
							const guide = (m.guidance ?? []).join(" ");
							const capped = guide.length > 60 ? guide.slice(0, 60) + "…" : guide;
							return (
								<div
									key={m.name}
									role="button"
									tabIndex={0}
									className="toolflow-chip"
									data-s={m.enabled ? "resident" : "off"}
									onClick={() => toggleMarker(m.name)}
									onKeyDown={(e) => {
										if (e.key === "Enter" || e.key === " ") {
											e.preventDefault();
											toggleMarker(m.name);
										}
									}}
								>
									<div className="nm" data-tip={displayName}>
										<span className="dot" />
										<span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{displayName}</span>
										{m.pluginId ? <span className="plug">{m.pluginId}</span> : null}
									</div>
									<div className="st">
										<span className="st-text">
											{m.enabled ? t("settingsMarkerStateOn") : t("settingsMarkerStateOff")} · {m.pluginId ?? m.name}
										</span>
										<TipButton
											className="qbtn"
											tip={detail + (capped ? " — " + capped : "")}
											onClick={(e) => e.stopPropagation()}
											onKeyDown={(e) => e.stopPropagation()}
										>
											?
										</TipButton>
									</div>
								</div>
							);
						})}
					</div>
				</div>
			)}

			{editingToolPrompt && (
				<ToolPromptEditor
					name={editingToolPrompt}
					override={toolPromptEdits[editingToolPrompt] ?? null}
					onApply={applyToolPromptOverride}
					onClose={() => setEditingToolPrompt(null)}
				/>
			)}
		</div>
	);
}
