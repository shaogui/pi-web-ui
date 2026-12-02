import { useEffect, useMemo, useState } from "react";
import {
	FiCheck,
	FiCpu,
	FiExternalLink,
	FiEye,
	FiGlobe,
	FiRefreshCw,
	FiSearch,
	FiShare2,
	FiShoppingBag,
	FiX,
} from "react-icons/fi";
import { presetShowsSkillCatalog } from "../../../../server/tool-manager.js";
import { appSend } from "../../app-globals";
import { isZhLocale, useI18n, useT } from "../../i18n";
import { useEscapeKey } from "../../shortcut-stack";
import { SKILL_MARKETS, type SkillMarketCategory } from "../../skill-catalog";
import type { UiSettingsState, UiSkillInfo } from "../../types";
import { HintTip } from "../HintTip";
import { Markdown } from "../Markdown";
import { FieldRow } from "./FieldRow";
import { ToggleRow } from "./ToggleRow";

const kbDraft = (bytes: number | undefined, fallback: number) => String(Math.round((bytes ?? fallback) / 1024));

export interface SkillsTabPatch {
	skillsCatalogMaxDesc?: number;
	skillsMaxFileBytes?: number;
	skillsFullTextMaxBytes?: number;
	skillsCatalogShowLocation?: boolean;
	disabledSkills?: string[];
	skillsFullText?: string[];
}

/** 设置页「技能」Tab：管理已安装技能、目录预算、全文注入与技能市场发现。 */
export function SkillsTab({
	settings,
	piPresetFiltering,
	piPresetId,
	piPresetName,
	skillContentResult,
	onPatch,
}: {
	settings: UiSettingsState;
	piPresetFiltering: boolean;
	piPresetId: string | null;
	piPresetName: string;
	skillContentResult?: { skillId?: string; content?: string } | null;
	onPatch: (patch: SkillsTabPatch) => void;
}) {
	const t = useT();
	const { locale } = useI18n();

	const [skillSubTab, setSkillSubTab] = useState<"installed" | "market">("installed");
	const [skillMarketCategory, setSkillMarketCategory] = useState<SkillMarketCategory | "all">("all");
	const [skillMarketSearch, setSkillMarketSearch] = useState<string>("");
	const [copiedMarketId, setCopiedMarketId] = useState<string | null>(null);

	const [inspectingSkill, setInspectingSkill] = useState<{ name: string; content?: string } | null>(null);
	const [inspectLoading, setInspectLoading] = useState(false);
	const [inspectCopied, setInspectCopied] = useState(false);

	useEscapeKey(() => setInspectingSkill(null), Boolean(inspectingSkill));

	useEffect(() => {
		if (skillContentResult && inspectingSkill && skillContentResult.skillId === inspectingSkill.name) {
			setInspectingSkill((prev) => (prev ? { ...prev, content: skillContentResult?.content || "" } : null));
			setInspectLoading(false);
		}
	}, [skillContentResult]);

	const [skillsMaxDescDraft, setSkillsMaxDescDraft] = useState<string>(String(settings.skillsCatalogMaxDesc ?? 250));
	useEffect(() => {
		setSkillsMaxDescDraft(String(settings.skillsCatalogMaxDesc ?? 250));
	}, [settings.skillsCatalogMaxDesc]);

	const [skillsFileLimitDraft, setSkillsFileLimitDraft] = useState<string>(kbDraft(settings.skillsMaxFileBytes, 8192));
	useEffect(() => {
		setSkillsFileLimitDraft(kbDraft(settings.skillsMaxFileBytes, 8192));
	}, [settings.skillsMaxFileBytes]);

	const [skillsFullTextBudgetDraft, setSkillsFullTextBudgetDraft] = useState<string>(
		kbDraft(settings.skillsFullTextMaxBytes, 32768),
	);
	useEffect(() => {
		setSkillsFullTextBudgetDraft(kbDraft(settings.skillsFullTextMaxBytes, 32768));
	}, [settings.skillsFullTextMaxBytes]);

	const disabledSkills = new Set(settings.disabledSkills);
	const fullTextSkills = new Set(settings.skillsFullText ?? []);

	const toggleSkill = (s: UiSkillInfo) => {
		const next = new Set(disabledSkills);
		if (s.enabled) next.add(s.name);
		else next.delete(s.name);
		onPatch({ disabledSkills: [...next] });
	};

	const toggleSkillFullText = (name: string) => {
		const next = new Set(fullTextSkills);
		if (next.has(name)) next.delete(name);
		else next.add(name);
		onPatch({ skillsFullText: [...next] });
	};

	const handleOpenSkillInspect = (skillName: string) => {
		setInspectingSkill({ name: skillName });
		setInspectLoading(true);
		appSend({ type: "fetch_skill_content", repo: "local", skillId: skillName });
	};

	const handleCopyMarketUrl = (id: string, url: string) => {
		navigator.clipboard.writeText(url).then(
			() => {
				setCopiedMarketId(id);
				setTimeout(() => setCopiedMarketId(null), 1500);
			},
			() => {},
		);
	};

	const filteredSkillMarkets = useMemo(() => {
		const q = skillMarketSearch.trim().toLowerCase();
		return SKILL_MARKETS.filter((item) => {
			if (skillMarketCategory !== "all" && item.category !== skillMarketCategory) {
				return false;
			}
			if (!q) return true;
			const matchName = item.name.toLowerCase().includes(q) || item.nameZh.toLowerCase().includes(q);
			const matchDesc = item.description.toLowerCase().includes(q) || item.descriptionZh.toLowerCase().includes(q);
			const matchUrl = item.url.toLowerCase().includes(q);
			const matchTags = item.tags?.some((tag) => tag.toLowerCase().includes(q));
			return matchName || matchDesc || matchUrl || matchTags;
		});
	}, [skillMarketCategory, skillMarketSearch]);

	const skillMarketCategoryBadge = (category: SkillMarketCategory | string) => {
		switch (category) {
			case "official":
				return t("skillCatOfficial");
			case "marketplace":
				return t("skillCatMarketplace");
			case "community":
				return t("skillCatCommunity");
			case "directory":
				return t("skillCatDirectory");
			default:
				return t("skillCatAll");
		}
	};

	return (
		<div className="set-section">
			<div className="set-section-title">
				<FiCpu className="set-section-icon" />
				{t("settingsSkills")}
				<HintTip text={`${t("skillFullTextLabel")}：${t("skillFullTextDesc")}`} />
				<span className="set-count">{settings.skills.length}</span>
			</div>

			<div className="mcp-tab-bar">
				<button
					type="button"
					className={`mcp-tab-btn${skillSubTab === "installed" ? " active" : ""}`}
					onClick={() => setSkillSubTab("installed")}
				>
					<FiCpu />
					<span>{t("skillTabInstalled")}</span>
					<span className="set-count">{settings.skills.length}</span>
				</button>
				<button
					type="button"
					className={`mcp-tab-btn${skillSubTab === "market" ? " active" : ""}`}
					onClick={() => setSkillSubTab("market")}
				>
					<FiShoppingBag />
					<span>{t("skillTabMarket")}</span>
					<span className="set-count">{SKILL_MARKETS.length}</span>
				</button>
			</div>

			{skillSubTab === "installed" && (
				<>
					{piPresetFiltering && !presetShowsSkillCatalog(piPresetId ?? undefined) && (
						<p className="set-catalog-hint warn">{t("skillsHiddenByPreset", { name: piPresetName })}</p>
					)}
					<div className="set-catalog-opts">
						<FieldRow label={t("skillsCatalogMaxDesc")} tip={t("skillsCatalogMaxDescTip")} htmlFor="skills-max-desc">
							<input
								id="skills-max-desc"
								className="set-input"
								type="number"
								min={0}
								max={2000}
								step={50}
								value={skillsMaxDescDraft}
								onChange={(e) => setSkillsMaxDescDraft(e.target.value)}
								onBlur={() => {
									const raw = Math.floor(Number(skillsMaxDescDraft));
									const n = Number.isFinite(raw) && raw >= 0 ? raw : 250;
									setSkillsMaxDescDraft(String(n));
									if (n !== settings.skillsCatalogMaxDesc) {
										onPatch({ skillsCatalogMaxDesc: n });
									}
								}}
								onKeyDown={(e) => {
									if (e.key === "Enter") (e.target as HTMLInputElement).blur();
								}}
							/>
						</FieldRow>
						<FieldRow label={t("skillsMaxFileBytes")} tip={t("skillsMaxFileBytesTip")} htmlFor="skills-file-limit">
							<input
								id="skills-file-limit"
								className="set-input"
								type="number"
								min={0}
								max={1024}
								step={1}
								value={skillsFileLimitDraft}
								onChange={(e) => setSkillsFileLimitDraft(e.target.value)}
								onBlur={() => {
									const kb = Math.floor(Number(skillsFileLimitDraft));
									const n = Number.isFinite(kb) && kb >= 0 ? kb : 8;
									setSkillsFileLimitDraft(String(n));
									if (n * 1024 !== settings.skillsMaxFileBytes) {
										onPatch({ skillsMaxFileBytes: n * 1024 });
									}
								}}
								onKeyDown={(e) => {
									if (e.key === "Enter") (e.target as HTMLInputElement).blur();
								}}
							/>
						</FieldRow>
						<FieldRow
							label={t("skillsFullTextMaxBytes")}
							tip={t("skillsFullTextMaxBytesTip")}
							htmlFor="skills-fulltext-budget"
						>
							<input
								id="skills-fulltext-budget"
								className="set-input"
								type="number"
								min={0}
								max={4096}
								step={4}
								value={skillsFullTextBudgetDraft}
								onChange={(e) => setSkillsFullTextBudgetDraft(e.target.value)}
								onBlur={() => {
									const kb = Math.floor(Number(skillsFullTextBudgetDraft));
									const n = Number.isFinite(kb) && kb >= 0 ? kb : 32;
									setSkillsFullTextBudgetDraft(String(n));
									if (n * 1024 !== settings.skillsFullTextMaxBytes) {
										onPatch({ skillsFullTextMaxBytes: n * 1024 });
									}
								}}
								onKeyDown={(e) => {
									if (e.key === "Enter") (e.target as HTMLInputElement).blur();
								}}
							/>
						</FieldRow>
						<ToggleRow
							title={t("skillsCatalogShowLocation")}
							tip={t("skillsCatalogShowLocationTip")}
							enabled={settings.skillsCatalogShowLocation ?? false}
							onToggle={() =>
								onPatch({
									skillsCatalogShowLocation: !(settings.skillsCatalogShowLocation ?? false),
								})
							}
						/>
					</div>
					{settings.skills.length === 0 ? (
						<div className="mcp-empty-card">
							<div className="mcp-empty-icon">
								<FiCpu />
							</div>
							<div className="mcp-empty-title">{t("noSkills")}</div>
							<div className="mcp-empty-desc">{t("skillEmptyDesc")}</div>
							<button type="button" className="mcp-goto-market-btn" onClick={() => setSkillSubTab("market")}>
								<FiShoppingBag />
								{t("skillBrowseMarket")}
							</button>
						</div>
					) : (
						<div className="set-list">
							{settings.skills.map((s) => {
								const isFull = fullTextSkills.has(s.name);
								return (
									<ToggleRow
										key={s.name}
										title={
											<span className="skill-row-title-wrap">
												<span className="skill-row-name">{s.name}</span>
												<span className="skill-row-inspect-hint" title={t("skillClickToInspect")}>
													<FiEye style={{ verticalAlign: "middle" }} />
												</span>
											</span>
										}
										subtitle={s.description}
										enabled={s.enabled}
										onToggle={() => toggleSkill(s)}
										onInfoClick={() => handleOpenSkillInspect(s.name)}
										infoTitle={t("skillClickToInspect")}
										action={
											<button
												type="button"
												className={`skill-fulltext-chip${isFull ? " on" : ""}`}
												title={t("skillFullTextDesc")}
												onClick={(e) => {
													e.stopPropagation();
													toggleSkillFullText(s.name);
												}}
											>
												{isFull && <span className="skill-fulltext-check">✓</span>}
												{t("skillFullTextShort")}
											</button>
										}
									/>
								);
							})}
						</div>
					)}
				</>
			)}

			{skillSubTab === "market" && (
				<div className="skill-market-view">
					<div className="skill-market-notice">
						<FiShoppingBag className="skill-market-notice-icon" />
						<div className="skill-market-notice-content">
							<div className="skill-market-notice-title">{t("skillMarketNoticeTitle")}</div>
							<p className="skill-market-notice-desc">{t("skillMarketNoticeDesc")}</p>
						</div>
					</div>

					<div className="mcp-market-toolbar">
						<div className="mcp-search-wrap">
							<FiSearch className="mcp-search-icon" />
							<input
								type="text"
								className="set-input mcp-search-input"
								placeholder={t("skillMarketSearchPlaceholder")}
								value={skillMarketSearch}
								onChange={(e) => setSkillMarketSearch(e.target.value)}
							/>
							{skillMarketSearch && (
								<button type="button" className="mcp-search-clear" onClick={() => setSkillMarketSearch("")}>
									<FiX />
								</button>
							)}
						</div>
						<div className="mcp-category-chips">
							{[
								{ id: "all", label: t("skillCatAll") },
								{ id: "official", label: t("skillCatOfficial") },
								{ id: "marketplace", label: t("skillCatMarketplace") },
								{ id: "community", label: t("skillCatCommunity") },
								{ id: "directory", label: t("skillCatDirectory") },
							].map((cat) => (
								<button
									key={cat.id}
									type="button"
									className={`mcp-cat-chip${skillMarketCategory === cat.id ? " active" : ""}`}
									onClick={() => setSkillMarketCategory(cat.id as SkillMarketCategory | "all")}
								>
									{cat.label}
								</button>
							))}
						</div>
					</div>

					{filteredSkillMarkets.length === 0 ? (
						<div className="mcp-empty-card">
							<div className="mcp-empty-icon">
								<FiSearch />
							</div>
							<div className="mcp-empty-title">{t("skillMarketEmpty")}</div>
							<button
								type="button"
								className="mcp-mini-btn"
								onClick={() => {
									setSkillMarketSearch("");
									setSkillMarketCategory("all");
								}}
							>
								{t("skillMarketEmptyClear")}
							</button>
						</div>
					) : (
						<div className="mcp-market-grid">
							{filteredSkillMarkets.map((market) => {
								const descText = isZhLocale(locale) ? market.descriptionZh : market.description;
								const badgeText = isZhLocale(locale)
									? market.badgeZh || skillMarketCategoryBadge(market.category)
									: market.badge || skillMarketCategoryBadge(market.category);

								return (
									<div key={market.id} className="mcp-market-card skill-market-card">
										<div className="mcp-market-card-head">
											<div className="mcp-market-title-wrap">
												<span className="mcp-market-name">{market.name}</span>
												{isZhLocale(locale) && market.nameZh !== market.name && (
													<span className="mcp-market-subname">({market.nameZh})</span>
												)}
											</div>
											<span className="mcp-badge-official">{badgeText}</span>
										</div>

										<p className="mcp-market-desc">{descText}</p>

										<div className="skill-market-url-row" title={market.url}>
											<FiGlobe className="skill-market-url-icon" />
											<span className="skill-market-url-text">{market.url}</span>
										</div>

										{market.tags && market.tags.length > 0 && (
											<div className="skill-market-tags">
												{market.tags.map((tag) => (
													<span key={tag} className="skill-market-tag-chip">
														#{tag}
													</span>
												))}
											</div>
										)}

										<div className="skill-market-card-actions">
											<button
												type="button"
												className="skill-market-copy-btn"
												title={market.url}
												onClick={() => handleCopyMarketUrl(market.id, market.url)}
											>
												{copiedMarketId === market.id ? (
													<>
														<FiCheck />
														<span>{t("skillMarketCopied")}</span>
													</>
												) : (
													<>
														<FiShare2 />
														<span>{t("skillMarketCopyLink")}</span>
													</>
												)}
											</button>
											<a
												href={market.url}
												target="_blank"
												rel="noopener noreferrer"
												className="skill-market-open-btn"
												title={t("skillMarketVisit")}
											>
												<span>{t("skillMarketVisit")}</span>
												<FiExternalLink />
											</a>
										</div>
									</div>
								);
							})}
						</div>
					)}
				</div>
			)}

			{inspectingSkill && (
				<div className="modal-backdrop" onClick={() => setInspectingSkill(null)} style={{ zIndex: 1200 }}>
					<div className="modal-dialog skill-inspect-dialog" onClick={(e) => e.stopPropagation()}>
						<div className="modal-header">
							<div className="modal-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
								<span>📦</span>
								<span>{t("skillInspectModalTitle", { name: inspectingSkill.name })}</span>
							</div>
							<button
								type="button"
								className="modal-close"
								onClick={() => setInspectingSkill(null)}
								aria-label={t("close")}
							>
								<FiX />
							</button>
						</div>
						<div className="skill-inspect-body">
							{inspectLoading && !inspectingSkill.content ? (
								<div style={{ textAlign: "center", padding: "48px 0", color: "var(--text-dim)" }}>
									<FiRefreshCw
										className="spin"
										style={{ fontSize: "24px", marginBottom: "12px", display: "inline-block" }}
									/>
									<div>{t("skillContentLoading")}</div>
								</div>
							) : inspectingSkill.content ? (
								<div className="skill-inspect-markdown">
									<Markdown text={inspectingSkill.content} />
								</div>
							) : (
								<div style={{ textAlign: "center", padding: "48px 0", color: "var(--text-faint)" }}>暂无指令内容</div>
							)}
						</div>
						<div className="skill-inspect-footer">
							<div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
								{inspectingSkill.content && (
									<button
										type="button"
										className="btn small"
										onClick={() => {
											navigator.clipboard.writeText(inspectingSkill.content || "").then(() => {
												setInspectCopied(true);
												setTimeout(() => setInspectCopied(false), 1500);
											});
										}}
									>
										{inspectCopied ? t("copiedSkillContent") : t("copySkillContent")}
									</button>
								)}
								<button
									type="button"
									className={`skill-fulltext-chip${fullTextSkills.has(inspectingSkill.name) ? " on" : ""}`}
									title={t("skillFullTextDesc")}
									onClick={() => toggleSkillFullText(inspectingSkill.name)}
								>
									{fullTextSkills.has(inspectingSkill.name) && <span className="skill-fulltext-check">✓</span>}
									{t("skillFullTextShort")}
								</button>
							</div>
							<button type="button" className="btn primary small" onClick={() => setInspectingSkill(null)}>
								{t("close")}
							</button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
