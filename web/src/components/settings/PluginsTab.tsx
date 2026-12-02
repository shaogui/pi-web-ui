import { useEffect, useMemo, useState } from "react";
import {
	FiBox,
	FiChevronDown,
	FiChevronUp,
	FiDownload,
	FiExternalLink,
	FiFolder,
	FiGlobe,
	FiKey,
	FiPackage,
	FiPlus,
	FiRefreshCw,
	FiSearch,
	FiSliders,
	FiTrash2,
	FiX,
} from "react-icons/fi";
import { appSend } from "../../app-globals";
import { isZhLocale, useI18n, useT } from "../../i18n";
import { PluginIcon } from "../../plugin-icon";
import type {
	UiExtensionInfo,
	UiExtensionInventoryEntry,
	UiPluginCatalogEntry,
	UiPluginInfo,
	UiPluginUpdateInfo,
	UiSettingsState,
} from "../../types";
import type { UiSlotEntry } from "../../ui-slots";
import type { CatalogSyncState, PluginInstallInspectState, PluginJobState } from "../../use-chat";
import { randomUuid } from "../../uuid";
import { InstalledPluginsPanel } from "../InstalledPluginsPanel";
import { OFFICIAL_PLUGIN_CATALOG_URL, OFFICIAL_PLUGINS_REPO_URL, pluginOfficialUrl } from "./plugin-links";

const CATALOG_SYNC_RECENT_KEY = "pi-web-ui:catalog-sync-urls";
const CATALOG_SYNC_RECENT_MAX = 8;
function loadCatalogSyncRecent(): string[] {
	try {
		const raw = localStorage.getItem(CATALOG_SYNC_RECENT_KEY);
		if (!raw) return [];
		const arr: unknown = JSON.parse(raw);
		if (!Array.isArray(arr)) return [];
		return arr.filter((s): s is string => typeof s === "string" && s.trim() !== "").slice(0, CATALOG_SYNC_RECENT_MAX);
	} catch {
		return [];
	}
}
function rememberCatalogSyncUrl(url: string): string[] {
	const src = url.trim();
	if (!src) return loadCatalogSyncRecent();
	const next = [src, ...loadCatalogSyncRecent().filter((s) => s !== src)].slice(0, CATALOG_SYNC_RECENT_MAX);
	try {
		localStorage.setItem(CATALOG_SYNC_RECENT_KEY, JSON.stringify(next));
	} catch {}
	return next;
}

export interface PluginsTabChat {
	plugins: UiPluginInfo[];
	pluginCatalog: UiPluginCatalogEntry[];
	pluginUpdates?: Record<string, UiPluginUpdateInfo> | null;
	pluginJobs: Record<string, PluginJobState>;
	catalogSync: CatalogSyncState | null;
	installInspect: PluginInstallInspectState | null;
	pluginsEpoch: number;
	pluginGrants: { pluginId: string; paths: string[] }[];
	pluginPermissions: {
		pluginId: string;
		family: "net" | "llm";
		hosts?: string[];
		models?: string[];
		reason?: string;
		session?: boolean;
	}[];
	extensionInventory?: UiExtensionInventoryEntry[] | null;
	extensionInventoryDirty?: number;
}

/** 设置页「插件与市场」Tab：管理已安装插件/扩展、目录同步、官方/社区市场与权限授权。 */
export function PluginsTab({
	settings,
	chat,
	managed,
	hasPluginUpdate,
	pageEntries,
	onPatch,
	onRunTerminalCommand,
	onScrollTop,
}: {
	settings: UiSettingsState;
	chat: PluginsTabChat;
	managed: boolean;
	hasPluginUpdate: boolean;
	pageEntries: UiSlotEntry[];
	onPatch: (patch: { disabledPlugins?: string[]; disabledExtensions?: string[] }) => void;
	onRunTerminalCommand: (title: string, command: string) => void;
	onScrollTop: () => void;
}) {
	const t = useT();
	const { locale } = useI18n();

	const [pluginTab, setPluginTab] = useState<"installed" | "market">("installed");
	const [marketOrigin, setMarketOrigin] = useState<"official" | "community">("official");
	const pluginSub: "official" | "community" | "installed" = pluginTab === "installed" ? "installed" : marketOrigin;

	const [confirmUiUninstall, setConfirmUiUninstall] = useState<string | null>(null);
	useEffect(() => {
		if (!confirmUiUninstall) return;
		const id = window.setTimeout(() => setConfirmUiUninstall(null), 5000);
		return () => window.clearTimeout(id);
	}, [confirmUiUninstall]);

	const [catSource, setCatSource] = useState("");
	const [catId, setCatId] = useState("");
	const [catName, setCatName] = useState("");
	const [catDesc, setCatDesc] = useState("");
	const [catIcon, setCatIcon] = useState("");
	const [showCatAdd, setShowCatAdd] = useState(false);
	const [catBuild, setCatBuild] = useState(false);
	const [showCatSync, setShowCatSync] = useState(false);
	const [catSyncSource, setCatSyncSource] = useState("");
	const [catSyncInstall, setCatSyncInstall] = useState(false);
	const [catSyncReplace, setCatSyncReplace] = useState(false);
	const [catSyncReq, setCatSyncReq] = useState<string | null>(null);
	const [catSyncSent, setCatSyncSent] = useState("");
	const [catSyncRecent, setCatSyncRecent] = useState<string[]>(() => loadCatalogSyncRecent());
	type _I18nKeyPreserve = "pluginCatalogTabAll" | "pluginCatalogTabCustom";
	const [catalogSearch, setCatalogSearch] = useState("");
	const [expandedPluginId, setExpandedPluginId] = useState<string | null>(null);

	const disabledExts = new Set(settings.disabledExtensions);
	const disabledPlugins = new Set(settings.disabledPlugins ?? []);
	const installedPluginIds = new Set(chat.plugins.map((p) => p.id));

	const togglePlugin = (p: UiPluginInfo) => {
		const next = new Set(disabledPlugins);
		if (next.has(p.id)) next.delete(p.id);
		else next.add(p.id);
		onPatch({ disabledPlugins: [...next] });
	};

	const toggleExtension = (e: UiExtensionInfo) => {
		const next = new Set(disabledExts);
		if (next.has(e.id)) next.delete(e.id);
		else next.add(e.id);
		onPatch({ disabledExtensions: [...next] });
	};

	const inventoryDirty = chat.extensionInventoryDirty ?? 0;
	const inventoryEntries: UiExtensionInventoryEntry[] = useMemo(() => {
		const server = chat.extensionInventory;
		if (Array.isArray(server) && server.length > 0) return server;
		const out: UiExtensionInventoryEntry[] = [];
		for (const e of settings.extensions ?? []) {
			out.push({
				name: e.id,
				source: "cli",
				enabled: e.enabled,
				description: e.path ? `${t("settingsInventoryCliDesc")} ${e.path}` : t("settingsInventoryCliDesc"),
			});
		}
		for (const p of chat.plugins ?? []) {
			out.push({
				name: p.id,
				source: "webui",
				enabled: !(settings.disabledPlugins ?? []).includes(p.id),
				version: p.version,
				description: p.description?.trim() ? p.description.trim() : t("settingsInventoryWebuiDesc"),
				...(p.error?.trim() ? { error: p.error.trim() } : {}),
			});
		}
		for (const s of settings.mcpServers ?? []) {
			const err =
				typeof (s as { error?: unknown }).error === "string" && ((s as { error?: string }).error ?? "").trim()
					? ((s as { error?: string }).error ?? "").trim()
					: undefined;
			const status =
				typeof (s as { status?: unknown }).status === "string" ? ((s as { status?: string }).status ?? "") : "";
			const health = err
				? ("error" as const)
				: s.enabled === false
					? ("stopped" as const)
					: status === "running"
						? ("online" as const)
						: status === "error"
							? ("error" as const)
							: status === "stopped"
								? ("offline" as const)
								: undefined;
			const tools = Array.isArray((s as { tools?: unknown }).tools)
				? ((s as { tools?: unknown[] }).tools ?? [])
				: undefined;
			out.push({
				name: `mcp:${s.scope}:${s.name}`,
				source: "external",
				enabled: s.enabled !== false,
				description:
					typeof (s as { description?: unknown }).description === "string" &&
					((s as { description?: string }).description ?? "").trim()
						? ((s as { description?: string }).description ?? "").trim()
						: t("settingsInventoryMcpDesc", { scope: s.scope }),
				...(err ? { error: err } : {}),
				...(health ? { health } : {}),
				...(typeof tools?.length === "number" ? { toolCount: tools.length } : {}),
			});
		}
		out.sort((a, b) => a.source.localeCompare(b.source) || a.name.localeCompare(b.name));
		return out;
	}, [chat, settings, t]);

	useEffect(() => {
		try {
			appSend({ type: "extension_inventory", reqId: Date.now() % 1_000_000_000 } as never);
		} catch {}
	}, [inventoryDirty]);

	const runUninstall = (pkgName: string) => {
		onRunTerminalCommand(`${t("uninstallTitle")} ${pkgName}`, `pi remove npm:${pkgName}`);
	};

	const runPluginJob = (action: "install" | "update" | "uninstall", id: string, source?: string) => {
		appSend({
			type: "plugin_job",
			jobId: randomUuid(),
			action,
			id,
			...(source ? { source } : {}),
			...(action !== "uninstall" && catBuild ? { build: true } : {}),
		});
	};

	const jobFor = (pluginId: string): PluginJobState | null => {
		let best: PluginJobState | null = null;
		for (const j of Object.values(chat.pluginJobs ?? {})) {
			if (j.pluginId !== pluginId) continue;
			if (!best || j.startedAt >= best.startedAt) best = j;
		}
		return best;
	};

	const inspectHint = (r: PluginInstallInspectState | null) => {
		if (!r) return null;
		if (r.problem === "already-installed")
			return (
				<div className="set-catalog-hint warn" data-problem={r.problem}>
					{t("pluginInspectAlreadyInstalled", { id: r.suggestedId })}
				</div>
			);
		if (r.problem === "network")
			return (
				<div className="set-catalog-hint" data-problem={r.problem}>
					{t("pluginInspectNetwork")}
				</div>
			);
		if (r.problem === "invalid-spec")
			return (
				<div className="set-catalog-hint warn" data-problem={r.problem}>
					{t("pluginInspectInvalid")}
				</div>
			);
		if (r.problem === "not-found" || r.problem === "not-a-package" || r.problem === "not-a-bundle")
			return (
				<div className="set-catalog-hint warn" data-problem={r.problem}>
					{t("pluginInspectNotPlugin")}
				</div>
			);
		if (r.problem) return <div className="set-catalog-hint warn">{r.detail}</div>;
		if (!r.manifest) return null;
		return (
			<div className="set-catalog-hint ok" data-problem="ok">
				<span aria-hidden>✓ </span>
				{r.manifest.name ?? r.manifest.id ?? r.suggestedId}
				{r.manifest.version ? ` v${r.manifest.version}` : ""}
				{r.manifest.description ? ` · ${r.manifest.description}` : ""}
			</div>
		);
	};

	const renderJobStatus = (pluginId: string) => {
		const job = jobFor(pluginId);
		if (!job) return null;
		if (job.phase !== "done") {
			const last = job.lines[job.lines.length - 1] ?? "";
			return (
				<div className="set-catalog-job running" title={last}>
					<FiRefreshCw className="set-job-spin" />
					{t("pluginJobRunning")}
					<span className="set-catalog-job-line">{last}</span>
					<button
						type="button"
						className="set-job-cancel"
						onClick={() => appSend({ type: "plugin_job_cancel", jobId: job.jobId })}
					>
						{t("cancel")}
					</button>
				</div>
			);
		}
		if (job.ok) return <div className="set-catalog-job ok">✓ {t("pluginJobDone")}</div>;
		return (
			<div className="set-catalog-job error">
				<span>✗ {job.error || t("pluginJobFailed")}</span>
				{job.output ? <pre className="set-catalog-job-out">{job.output}</pre> : null}
			</div>
		);
	};

	const runUiPluginUninstall = (id: string) => {
		setConfirmUiUninstall(null);
		runPluginJob("uninstall", id);
	};

	const runUiPluginUpdate = (id: string, source: string) => {
		runPluginJob("update", id, source);
	};

	const runCatalogInstall = (e: UiPluginCatalogEntry) => {
		runPluginJob("install", e.id, e.source);
	};

	const runCatalogRemove = (id: string) => {
		appSend({ type: "plugin_catalog_remove", id });
	};

	const submitCatalogAdd = () => {
		const source = catSource.trim();
		if (!source) return;
		appSend({
			type: "plugin_catalog_add",
			entry: {
				source,
				...(catId.trim() ? { id: catId.trim() } : {}),
				...(catName.trim() ? { name: catName.trim() } : {}),
				...(catDesc.trim() ? { description: catDesc.trim() } : {}),
				...(catIcon.trim() ? { icon: catIcon.trim() } : {}),
			},
		});
		setCatSource("");
		setCatId("");
		setCatName("");
		setCatDesc("");
		setCatIcon("");
		setShowCatAdd(false);
	};

	const runCatalogSync = (source?: string) => {
		const src = (typeof source === "string" ? source : catSyncSource).trim() || OFFICIAL_PLUGIN_CATALOG_URL;
		const requestId = randomUuid();
		setCatSyncReq(requestId);
		setCatSyncSent(src);
		appSend({
			type: "plugin_catalog_sync",
			requestId,
			source: src,
			...(catSyncInstall ? { install: true } : {}),
			...(catSyncReplace ? { replace: true } : {}),
		});
	};

	const [catInspectReq, setCatInspectReq] = useState("");
	useEffect(() => {
		const source = catSource.trim();
		if (!source) {
			setCatInspectReq("");
			return;
		}
		const timer = setTimeout(() => {
			const requestId = randomUuid();
			setCatInspectReq(requestId);
			appSend({
				type: "plugin_install_inspect",
				requestId,
				source,
				...(catId.trim() ? { explicitId: catId.trim() } : {}),
			});
		}, 500);
		return () => clearTimeout(timer);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [catSource, catId]);
	const insp = chat.installInspect;
	const catInspect = insp && insp.requestId === catInspectReq && insp.source === catSource.trim() ? insp : null;

	const syncReceipt = chat.catalogSync && chat.catalogSync.requestId === catSyncReq ? chat.catalogSync : null;
	const isSyncingCatalog = Boolean(catSyncReq && !syncReceipt);
	useEffect(() => {
		if (syncReceipt?.ok && catSyncSent) setCatSyncRecent(rememberCatalogSyncUrl(catSyncSent));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [syncReceipt?.requestId, syncReceipt?.ok]);

	if (managed) {
		return (
			<div className="set-section">
				<div className="set-note">{t("updatesManaged")}</div>
			</div>
		);
	}

	const officialCount = chat.pluginCatalog.filter(
		(e) => (e.origin ?? (e.builtin ? "builtin" : "custom")) !== "community",
	).length;
	const communityCount = chat.pluginCatalog.filter(
		(e) => (e.origin ?? (e.builtin ? "builtin" : "custom")) === "community",
	).length;
	const q = catalogSearch.trim().toLowerCase();
	const filteredCatalog = chat.pluginCatalog.filter((e) => {
		const origin = e.origin ?? (e.builtin ? "builtin" : "custom");
		if (pluginSub === "community" ? origin !== "community" : origin === "community") return false;
		if (!q) return true;
		const name = (!isZhLocale(locale) && e.nameEn ? e.nameEn : e.name).toLowerCase();
		const desc = (!isZhLocale(locale) && e.descriptionEn ? e.descriptionEn : (e.description ?? "")).toLowerCase();
		return name.includes(q) || desc.includes(q) || e.id.toLowerCase().includes(q) || e.source.toLowerCase().includes(q);
	});

	return (
		<div className="set-section">
			<div className="smart-market-head">
				<div className="smart-market-title">
					{pluginSub === "community" ? (
						<>
							<FiGlobe className="set-section-icon" />
							<span>{t("pluginCatalogTabCommunity")}</span>
							<span className="set-count">{communityCount}</span>
						</>
					) : pluginSub === "installed" ? (
						<>
							<FiBox className="set-section-icon" />
							<span>{t("pluginsInstalledTab")}</span>
							<span className="set-count">{chat.plugins.length + settings.extensions.length}</span>
						</>
					) : (
						<>
							<FiPackage className="set-section-icon" />
							<span>{t("pluginMarket")}</span>
							<span className="set-count">{officialCount}</span>
						</>
					)}
				</div>
				<div className="smart-market-tools" style={{ display: pluginTab === "market" ? undefined : "none" }}>
					{pluginSub === "installed" ? null : (
						<>
							<button
								type="button"
								className={`smart-tool-btn${isSyncingCatalog ? " active" : ""}`}
								title={t("pluginCatalogSyncHint")}
								disabled={isSyncingCatalog}
								onClick={() => runCatalogSync(OFFICIAL_PLUGIN_CATALOG_URL)}
							>
								<FiRefreshCw className={isSyncingCatalog ? "spin" : ""} />
								<span>{isSyncingCatalog ? t("loading") : t("fileRefresh")}</span>
							</button>
							<button
								type="button"
								className={`smart-tool-btn${showCatSync ? " active" : ""}`}
								title={t("pluginCatalogSyncHint")}
								onClick={() => setShowCatSync((v) => !v)}
							>
								<FiSliders />
								<span>{t("pluginCatalogSync")}</span>
							</button>
							<button
								type="button"
								className={`smart-tool-btn${showCatAdd ? " active" : ""}`}
								title={t("pluginCatalogAddHint")}
								onClick={() => setShowCatAdd((v) => !v)}
							>
								<FiPlus />
								<span>{t("pluginCatalogAdd")}</span>
							</button>
							<label className="smart-build-toggle" title={t("pluginBuildHint")}>
								<input type="checkbox" checked={catBuild} onChange={(ev) => setCatBuild(ev.target.checked)} />
								<span>{t("pluginBuildSource")}</span>
							</label>
							<a
								href={OFFICIAL_PLUGINS_REPO_URL}
								target="_blank"
								rel="noreferrer noopener"
								className="smart-tool-link"
								title={t("pluginOfficialMarketHint")}
							>
								<FiExternalLink />
								<span>{t("pluginCatalogCommunitySubmit")}</span>
							</a>
						</>
					)}
				</div>
			</div>

			{!showCatSync && syncReceipt && pluginSub !== "installed" && (
				<div className={`set-catalog-job ${syncReceipt.ok ? "ok" : "error"}`} style={{ marginTop: 8 }}>
					<span>
						{syncReceipt.ok
							? `✓ ${t("pluginCatalogSyncOk", { n: syncReceipt.entryCount ?? chat.pluginCatalog.length })}`
							: `✗ ${syncReceipt.error || t("pluginJobFailed")}`}
					</span>
				</div>
			)}

			{pluginSub !== "installed" && showCatSync && (
				<div className="set-catalog-add">
					<div className="set-note">{t("pluginCatalogSyncHint")}</div>
					<input
						className="set-input"
						placeholder={t("pluginCatalogSyncSource")}
						value={catSyncSource}
						onChange={(ev) => setCatSyncSource(ev.target.value)}
						onKeyDown={(ev) => {
							if (ev.key === "Enter") runCatalogSync(catSyncSource);
						}}
					/>
					<label className="set-catalog-build" title={t("pluginCatalogSyncInstall")}>
						<input type="checkbox" checked={catSyncInstall} onChange={(ev) => setCatSyncInstall(ev.target.checked)} />
						{t("pluginCatalogSyncInstall")}
					</label>
					<label className="set-catalog-build" title={t("pluginCatalogSyncReplace")}>
						<input type="checkbox" checked={catSyncReplace} onChange={(ev) => setCatSyncReplace(ev.target.checked)} />
						{t("pluginCatalogSyncReplace")}
					</label>
					{catSyncRecent.length > 0 && (
						<div className="set-catalog-recent">
							<span className="set-catalog-recent-label">{t("pluginCatalogSyncRecent")}</span>
							{catSyncRecent.map((u) => (
								<button
									key={u}
									type="button"
									className="set-catalog-recent-item"
									title={u}
									onClick={() => {
										setCatSyncSource(u);
										runCatalogSync(u);
									}}
								>
									{u}
								</button>
							))}
						</div>
					)}
					<div className="set-catalog-add-actions">
						<button
							type="button"
							className="set-uninstall confirm"
							disabled={!catSyncSource.trim()}
							onClick={() => runCatalogSync(catSyncSource)}
						>
							{t("pluginCatalogSyncSubmit")}
						</button>
						<button type="button" className="set-uninstall" onClick={() => setShowCatSync(false)}>
							{t("cancel")}
						</button>
					</div>
					{syncReceipt &&
						(syncReceipt.ok ? (
							<div className="set-catalog-job ok">
								<span>
									✓ {t("pluginCatalogSyncOk", { n: syncReceipt.entryCount ?? 0 })}
									{syncReceipt.installed
										? ` · ${t("pluginCatalogSyncInstalled", {
												ok: syncReceipt.installed.filter((i) => i.ok).length,
												fail: syncReceipt.installed.filter((i) => !i.ok).length,
											})}`
										: null}
								</span>
								{syncReceipt.installed?.some((i) => !i.ok) && (
									<pre className="set-catalog-job-out">
										{syncReceipt.installed
											.filter((i) => !i.ok)
											.map((i) => `${i.id}：${i.error ?? "?"}`)
											.join("\n")}
									</pre>
								)}
							</div>
						) : (
							<div className="set-catalog-job error">
								<span>✗ {syncReceipt.error || t("pluginJobFailed")}</span>
							</div>
						))}
				</div>
			)}

			{pluginSub !== "installed" && showCatAdd && (
				<div className="set-catalog-add">
					<input
						className="set-input"
						placeholder={t("pluginCatalogSource")}
						value={catSource}
						onChange={(ev) => setCatSource(ev.target.value)}
					/>
					{inspectHint(catInspect)}
					<input
						className="set-input"
						placeholder={t("pluginCatalogId")}
						value={catId}
						onChange={(ev) => setCatId(ev.target.value)}
					/>
					<input
						className="set-input"
						placeholder={t("pluginCatalogName")}
						value={catName}
						onChange={(ev) => setCatName(ev.target.value)}
					/>
					<input
						className="set-input"
						placeholder={t("pluginCatalogIcon")}
						value={catIcon}
						onChange={(ev) => setCatIcon(ev.target.value)}
					/>
					<textarea
						className="set-input"
						rows={2}
						placeholder={t("pluginCatalogDesc")}
						value={catDesc}
						onChange={(ev) => setCatDesc(ev.target.value)}
					/>
					<div className="set-catalog-add-actions">
						<button
							type="button"
							className="set-uninstall confirm"
							disabled={!catSource.trim()}
							onClick={submitCatalogAdd}
						>
							{t("pluginCatalogAddSubmit")}
						</button>
						<button type="button" className="set-uninstall" onClick={() => setShowCatAdd(false)}>
							{t("cancel")}
						</button>
					</div>
				</div>
			)}

			<div className="smart-filter-bar">
				<div className="smart-filter-tabs" role="tablist">
					<button
						type="button"
						role="tab"
						data-tab="installed"
						aria-selected={pluginTab === "installed"}
						className={`smart-tab-pill${pluginTab === "installed" ? " active" : ""}`}
						onClick={() => {
							setPluginTab("installed");
							onScrollTop();
						}}
					>
						{t("pluginsInstalledTab")}
						<span className="smart-pill-count">{chat.plugins.length + settings.extensions.length}</span>
						{hasPluginUpdate && <span className="update-dot" style={{ marginLeft: 4 }} />}
					</button>
					<button
						type="button"
						role="tab"
						data-tab="market"
						aria-selected={pluginTab === "market"}
						className={`smart-tab-pill${pluginTab === "market" ? " active" : ""}`}
						onClick={() => {
							setPluginTab("market");
							onScrollTop();
						}}
					>
						{t("pluginMarket")}
						<span className="smart-pill-count">{officialCount + communityCount}</span>
					</button>
					{pluginTab === "market" && (
						<>
							<button
								type="button"
								role="tab"
								data-tab="official"
								aria-selected={marketOrigin === "official"}
								className={`smart-tab-pill${marketOrigin === "official" ? " active" : ""}`}
								onClick={() => {
									setMarketOrigin("official");
									onScrollTop();
								}}
							>
								{t("pluginCatalogTabBuiltin")}
								<span className="smart-pill-count">{officialCount}</span>
							</button>
							<button
								type="button"
								role="tab"
								data-tab="community"
								aria-selected={marketOrigin === "community"}
								className={`smart-tab-pill${marketOrigin === "community" ? " active" : ""}`}
								onClick={() => {
									setMarketOrigin("community");
									onScrollTop();
								}}
							>
								{t("pluginCatalogTabCommunity")}
								<span className="smart-pill-count">{communityCount}</span>
							</button>
						</>
					)}
				</div>

				<div className="smart-search-wrap" style={{ display: pluginTab === "market" ? undefined : "none" }}>
					<FiSearch className="smart-search-icon" />
					<input
						type="text"
						className="smart-search-input"
						placeholder={t("pluginCatalogSearchPlaceholder")}
						value={catalogSearch}
						onChange={(e) => setCatalogSearch(e.target.value)}
					/>
					{catalogSearch && (
						<button
							type="button"
							className="smart-search-clear"
							aria-label="Clear search"
							onClick={() => setCatalogSearch("")}
						>
							<FiX />
						</button>
					)}
				</div>
			</div>

			{pluginSub === "community" && (
				<div className="set-catalog-community-banner">
					<span>{t("pluginCatalogCommunityDesc")}</span>
					<a
						href={OFFICIAL_PLUGINS_REPO_URL}
						target="_blank"
						rel="noreferrer noopener"
						title={t("pluginCatalogCommunitySubmit")}
					>
						<FiExternalLink />
						{t("pluginCatalogCommunitySubmit")}
					</a>
				</div>
			)}

			{(pluginSub === "official" || pluginSub === "community") &&
				(chat.pluginCatalog.length === 0 ? (
					<p className="set-empty">{t("noPluginCatalog")}</p>
				) : filteredCatalog.length === 0 ? (
					<p className="set-empty">
						{pluginSub === "community" ? t("pluginCatalogCommunityEmpty") : t("searchNoResults")}
					</p>
				) : (
					<div className="smart-plugin-list">
						{filteredCatalog.map((e) => {
							const origin = e.origin ?? (e.builtin ? "builtin" : "custom");
							const installed = installedPluginIds.has(e.id);
							const upd = chat.pluginUpdates?.[e.id];
							const isUpdatable = installed && upd?.updatable === true;
							const isRunning = Boolean(jobFor(e.id) && jobFor(e.id)?.phase !== "done");
							const name = !isZhLocale(locale) && e.nameEn ? e.nameEn : e.name;
							const desc = !isZhLocale(locale) && e.descriptionEn ? e.descriptionEn : e.description;
							const isExpanded = expandedPluginId === e.id;

							return (
								<div key={e.id} className={`smart-plugin-row${isExpanded ? " expanded" : ""}`}>
									<div className="smart-row-wrapper">
										<div className="smart-row-main" onClick={() => setExpandedPluginId(isExpanded ? null : e.id)}>
											<div className="smart-plugin-icon">
												<PluginIcon icon={e.icon} iconSvg={e.iconSvg} />
											</div>
											<div className="smart-plugin-info">
												<div className="smart-plugin-title-row">
													<span className="smart-plugin-name">{name}</span>
													{origin === "community" && (
														<span className="smart-badge smart-badge-community">{t("pluginCatalogCommunity")}</span>
													)}
													{origin === "custom" && (
														<span className="smart-badge smart-badge-custom" title={t("pluginCatalogCustomHint")}>
															{t("pluginCatalogCustom")}
														</span>
													)}
													{isUpdatable && (
														<span
															className="smart-badge smart-badge-update"
															title={
																upd?.latestVersion
																	? `${upd?.version ?? ""} → v${upd.latestVersion}`
																	: (upd?.remoteSha ?? "")
															}
														>
															{t("pluginUpdateAvailableBadge")}
															{upd?.latestVersion ? ` v${upd.latestVersion}` : ""}
														</span>
													)}
													<span className="smart-plugin-source" title={e.source}>
														{e.source}
													</span>
												</div>
												<div className="smart-plugin-desc" title={desc}>
													{desc || e.id}
												</div>
											</div>
										</div>

										<div className="smart-plugin-actions">
											{pluginOfficialUrl(e) ? (
												<a
													href={pluginOfficialUrl(e)!}
													target="_blank"
													rel="noreferrer noopener"
													className="smart-icon-btn"
													title={t("pluginOfficialLinkHint")}
												>
													<FiExternalLink />
												</a>
											) : (
												<span className="smart-icon-slot" aria-hidden="true" />
											)}
											{installed ? (
												<>
													{isUpdatable && (
														<button
															type="button"
															className="smart-btn-action update"
															disabled={isRunning}
															title={
																upd?.latestVersion
																	? t("pluginUpdateAvailableDetail", {
																			version: `v${upd.latestVersion}`,
																		})
																	: t("pluginUpdateHint")
															}
															onClick={() => runUiPluginUpdate(e.id, e.source)}
														>
															<FiRefreshCw className={isRunning ? "set-job-spin" : ""} />
															<span>{isRunning ? t("pluginJobRunning") : t("pluginUpdate")}</span>
														</button>
													)}
													<button
														type="button"
														className={`smart-btn-action danger${confirmUiUninstall === e.id ? " confirming" : ""}`}
														disabled={isRunning}
														title={t("pluginUninstallHint")}
														onClick={() => {
															if (confirmUiUninstall === e.id) runUiPluginUninstall(e.id);
															else setConfirmUiUninstall(e.id);
														}}
													>
														<FiTrash2 />
														<span>{confirmUiUninstall === e.id ? t("uninstallConfirm") : t("pluginUninstall")}</span>
													</button>
												</>
											) : (
												<button
													type="button"
													className="smart-btn-action install"
													title={t("pluginInstallHint")}
													disabled={isRunning}
													onClick={() => runCatalogInstall(e)}
												>
													{isRunning ? (
														<>
															<FiRefreshCw className="set-job-spin" />
															<span>{t("pluginJobRunning")}</span>
														</>
													) : (
														<>
															<FiDownload />
															<span>{t("pluginInstall")}</span>
														</>
													)}
												</button>
											)}
											{origin === "custom" && !installed && (
												<button
													type="button"
													className="smart-icon-btn danger"
													title={t("pluginCatalogRemoveHint")}
													disabled={isRunning}
													onClick={() => runCatalogRemove(e.id)}
												>
													<FiX />
												</button>
											)}
											<button
												type="button"
												className="smart-expand-btn"
												title={isExpanded ? t("collapseSection") : t("expandSection")}
												aria-label={isExpanded ? t("collapseSection") : t("expandSection")}
												onClick={() => setExpandedPluginId(isExpanded ? null : e.id)}
											>
												{isExpanded ? <FiChevronUp /> : <FiChevronDown />}
											</button>
										</div>
									</div>

									{isExpanded && (
										<div className="smart-plugin-detail-panel">
											{desc && (
												<div className="smart-detail-desc">
													<strong>{t("pluginCatalogDesc")}：</strong>
													<p>{desc}</p>
												</div>
											)}
											<div className="smart-detail-meta">
												<span className="smart-detail-meta-item">
													<strong>ID：</strong> <code>{e.id}</code>
												</span>
												<span className="smart-detail-meta-item">
													<strong>{t("pluginCatalogSource")}：</strong> <code>{e.source}</code>
												</span>
											</div>
											{renderJobStatus(e.id)}
										</div>
									)}
								</div>
							);
						})}
					</div>
				))}

			{pluginSub === "installed" && (
				<>
					<InstalledPluginsPanel
						plugins={chat.plugins}
						extensions={settings.extensions ?? []}
						disabledPlugins={settings.disabledPlugins ?? []}
						disabledExtensions={settings.disabledExtensions ?? []}
						pluginUpdates={chat.pluginUpdates}
						pluginJobs={chat.pluginJobs}
						inventoryEntries={inventoryEntries}
						pageEntries={pageEntries}
						models={settings.subagentModels ?? []}
						epoch={chat.pluginsEpoch}
						onTogglePlugin={togglePlugin}
						onToggleExtension={toggleExtension}
						onUpdatePlugin={runUiPluginUpdate}
						onUninstallPlugin={runUiPluginUninstall}
						onInstallExtension={(spec) => onRunTerminalCommand(t("pluginInstall"), `pi install npm:${spec}`)}
						onUninstallExtension={runUninstall}
					/>
					{/* 目录授权 */}
					<div className="set-section" style={{ marginTop: 24 }}>
						<div className="set-section-title">
							<FiFolder className="set-section-icon" />
							{t("pluginGrantsTitle")}
							<span className="set-count">{chat.pluginGrants.reduce((n, g) => n + g.paths.length, 0)}</span>
						</div>
						<div className="set-note">{t("pluginGrantsHint")}</div>
						{chat.pluginGrants.length === 0 ? (
							<p className="set-empty">{t("pluginGrantsEmpty")}</p>
						) : (
							<div className="set-list">
								{chat.pluginGrants.map((g) => (
									<div key={g.pluginId} className="set-grant-row">
										<div className="set-catalog-title">
											<span>{g.pluginId}</span>
										</div>
										{g.paths.map((p) => (
											<div key={p} className="set-grant-path">
												<span className="set-catalog-source">{p}</span>
												<button
													type="button"
													className="set-uninstall"
													onClick={() => appSend({ type: "plugin_path_revoke", pluginId: g.pluginId, path: p })}
												>
													{t("pluginGrantsRevoke")}
												</button>
											</div>
										))}
									</div>
								))}
							</div>
						)}
					</div>

					{/* 敏感权限授权 */}
					<div className="set-section" style={{ marginTop: 16 }}>
						<div className="set-section-title">
							<FiKey className="set-section-icon" />
							{t("pluginPermsTitle")}
							<span className="set-count">{(chat.pluginPermissions ?? []).length}</span>
						</div>
						<div className="set-note">{t("pluginPermsHint")}</div>
						{(chat.pluginPermissions ?? []).length === 0 ? (
							<p className="set-empty">{t("pluginPermsEmpty")}</p>
						) : (
							<div className="set-list">
								{(chat.pluginPermissions ?? []).map((g, i) => (
									<div key={`${g.pluginId}|${g.family}|${i}`} className="set-grant-row">
										<div className="set-catalog-title">
											<span>{g.pluginId}</span>
											<span className="set-catalog-source">
												{g.family === "net" ? t("pluginPermNet") : t("pluginPermLlm")}
												{g.session ? ` · ${t("pluginPermSession")}` : ""}
											</span>
										</div>
										{(g.hosts ?? []).map((h) => (
											<div key={h} className="set-grant-path">
												<span className="set-catalog-source">{h}</span>
												<button
													type="button"
													className="set-uninstall"
													onClick={() =>
														appSend({
															type: "plugin_permission_revoke",
															pluginId: g.pluginId,
															family: "net",
															host: h,
														})
													}
												>
													{t("pluginGrantsRevoke")}
												</button>
											</div>
										))}
										{(g.models ?? []).map((m) => (
											<div key={m} className="set-grant-path">
												<span className="set-catalog-source">{m}</span>
												<button
													type="button"
													className="set-uninstall"
													onClick={() =>
														appSend({
															type: "plugin_permission_revoke",
															pluginId: g.pluginId,
															family: "llm",
															model: m,
														})
													}
												>
													{t("pluginGrantsRevoke")}
												</button>
											</div>
										))}
										{!(g.hosts ?? []).length && !(g.models ?? []).length && (
											<div className="set-grant-path">
												<span className="set-catalog-source">{g.reason ?? t("pluginPermUnscoped")}</span>
												<button
													type="button"
													className="set-uninstall"
													onClick={() =>
														appSend({
															type: "plugin_permission_revoke",
															pluginId: g.pluginId,
															family: g.family,
														})
													}
												>
													{t("pluginGrantsRevoke")}
												</button>
											</div>
										)}
										{g.reason && ((g.hosts ?? []).length > 0 || (g.models ?? []).length > 0) && (
											<div className="set-note">{g.reason}</div>
										)}
									</div>
								))}
							</div>
						)}
					</div>
				</>
			)}
		</div>
	);
}
