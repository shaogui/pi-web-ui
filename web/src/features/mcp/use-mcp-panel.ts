import { useEffect, useMemo, useState } from "react";
import { appSend } from "../../app-globals";
import { createMcpDraft, serializeMcpDraft, type McpDraft } from "../../mcp-server-draft";
import type { McpScope, ServerMessage, UiMcpServer, UiSettingsState } from "../../types";
import { randomUuid } from "../../uuid";
import {
	exposureChoice,
	filterMcpMarkets,
	MCP_PRESETS,
	type McpDeleteConfirmState,
	type McpExposureChoice,
	type McpMarketCategoryFilter,
	type McpOAuthLoginState,
} from "./mcp-presets";

export interface McpServersPanelProps {
	settings: UiSettingsState;
	chat?: {
		mcpOAuthResult?: Extract<ServerMessage, { type: "mcp_oauth_result" }> | null;
		mcpMarketResult?: {
			ok: boolean;
			servers?: unknown[];
			total?: number;
			source?: string;
			error?: string;
		} | null;
	};
}

export function useMcpPanel({ settings, chat }: McpServersPanelProps) {
	const [login, setLogin] = useState<McpOAuthLoginState | null>(null);
	const [redirectUrl, setRedirectUrl] = useState("");
	const [finishing, setFinishing] = useState(false);
	const oauthResult = chat?.mcpOAuthResult?.reqId === login?.reqId ? chat?.mcpOAuthResult : null;

	useEffect(() => {
		if (!login) return;
		return () => {
			appSend({ type: "mcp_oauth_cancel", reqId: login.reqId });
		};
	}, [login]);

	useEffect(() => {
		if (!login || !oauthResult?.id || oauthResult.status !== "pending") return;
		const id = oauthResult.id;
		const timer = window.setInterval(() => appSend({ type: "mcp_oauth_status", reqId: login.reqId, id }), 1500);
		return () => window.clearInterval(timer);
	}, [login, oauthResult?.id, oauthResult?.status]);

	useEffect(() => {
		if (oauthResult?.status === "complete" || oauthResult?.status === "error" || oauthResult?.error) {
			setFinishing(false);
			setRedirectUrl("");
		}
	}, [oauthResult]);

	const closeLogin = () => {
		setLogin(null);
		setRedirectUrl("");
		setFinishing(false);
	};

	const startLogin = (server: UiMcpServer) => {
		const reqId = randomUuid();
		setLogin({ reqId, name: server.name });
		setRedirectUrl("");
		setFinishing(false);
		appSend({ type: "mcp_oauth_start", reqId, name: server.name, scope: server.scope });
	};

	const finishLogin = () => {
		if (!login || !oauthResult?.id) return;
		setFinishing(true);
		appSend({
			type: "mcp_oauth_finish",
			reqId: login.reqId,
			id: oauthResult.id,
			redirectUrl: redirectUrl.trim(),
		});
		setRedirectUrl("");
	};

	const [viewMode, setViewMode] = useState<"configured" | "market">("configured");
	const [scopeFilter, setScopeFilter] = useState<"all" | McpScope>("all");
	const [marketCategory, setMarketCategory] = useState<McpMarketCategoryFilter>("all");
	const [marketSearch, setMarketSearch] = useState<string>("");
	const [copiedMarketId, setCopiedMarketId] = useState<string | null>(null);
	const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
	const [reloading, setReloading] = useState(false);
	const [draft, setDraft] = useState<McpDraft | null>(null);
	const [draftExposure, setDraftExposure] = useState<McpExposureChoice>("");
	const [deleteConfirm, setDeleteConfirm] = useState<McpDeleteConfirmState | null>(null);
	const [selectedPresetId, setSelectedPresetId] = useState<string>("custom");

	const servers: UiMcpServer[] = settings.mcpServers ?? [];
	const globalPath = settings.mcpGlobalConfigPath || "";
	const projectPath = settings.mcpProjectConfigPath || "";

	const filteredServers = useMemo(() => {
		if (scopeFilter === "all") return servers;
		return servers.filter((s) => s.scope === scopeFilter);
	}, [servers, scopeFilter]);

	const filteredMcpMarkets = useMemo(
		() => filterMcpMarkets(marketCategory, marketSearch),
		[marketCategory, marketSearch],
	);
	const globalCount = useMemo(() => servers.filter((s) => s.scope === "global").length, [servers]);
	const projectCount = useMemo(() => servers.filter((s) => s.scope === "project").length, [servers]);

	const handleCopyMarketUrl = (id: string, url: string) => {
		navigator.clipboard.writeText(url).then(
			() => {
				setCopiedMarketId(id);
				setTimeout(() => setCopiedMarketId(null), 1500);
			},
			() => {},
		);
	};

	const handleReload = () => {
		setReloading(true);
		appSend({ type: "reload_mcp" });
		setTimeout(() => setReloading(false), 800);
	};

	const handleToggle = (s: UiMcpServer) => {
		appSend({
			type: "toggle_mcp_server",
			name: s.name,
			scope: s.scope,
			enabled: !s.enabled,
		});
	};

	const handleDelete = (name: string, scope: McpScope) => {
		appSend({
			type: "delete_mcp_server",
			name,
			scope,
		});
		setDeleteConfirm(null);
	};

	const toggleToolsExpand = (key: string) => {
		setExpandedTools((prev) => ({ ...prev, [key]: !prev[key] }));
	};

	const openNewServerModal = (scope: McpScope = "global", presetId = "custom") => {
		const preset = MCP_PRESETS.find((p) => p.id === presetId) || MCP_PRESETS[0];
		setSelectedPresetId(preset.id);
		setDraftExposure("");
		setDraft({
			name: preset.id === "custom" ? "" : preset.id,
			scope,
			transport: preset.transport,
			command: preset.command ?? "",
			args: [...(preset.args ?? [])],
			cwd: "",
			env: preset.env ? [...preset.env] : [],
			url: preset.url ?? "",
			headers: [],
			timeout: "",
			description: "",
			enabled: true,
			isNew: true,
		});
	};

	const openEditServerModal = (s: UiMcpServer) => {
		setSelectedPresetId("custom");
		setDraftExposure(exposureChoice(s));
		setDraft(createMcpDraft(s));
	};

	const handleApplyPreset = (presetId: string) => {
		setSelectedPresetId(presetId);
		const preset = MCP_PRESETS.find((p) => p.id === presetId);
		if (!preset || !draft || presetId === "custom") return;
		setDraft((d) => {
			if (!d) return null;
			return {
				...d,
				name: d.name ? d.name : preset.id,
				transport: preset.transport,
				command: preset.command ?? d.command,
				args: preset.args ? [...preset.args] : d.args,
				env: preset.env ? [...preset.env] : d.env,
				url: preset.url ?? d.url,
			};
		});
	};

	const handleSaveDraft = () => {
		if (!draft) return;
		const name = draft.name.trim();
		if (!name) return;

		// Pass exposure explicitly: empty string lets the server delete the field (reverting to pi's codemode default).
		const server = { ...serializeMcpDraft(draft), exposure: draftExposure || null };

		appSend({
			type: "save_mcp_server",
			server,
			prevName: draft.isNew ? undefined : draft.prevName,
			prevScope: draft.isNew ? undefined : draft.prevScope,
		});

		setDraft(null);
	};

	return {
		login,
		redirectUrl,
		setRedirectUrl,
		finishing,
		oauthResult,
		closeLogin,
		startLogin,
		finishLogin,
		viewMode,
		setViewMode,
		scopeFilter,
		setScopeFilter,
		marketCategory,
		setMarketCategory,
		marketSearch,
		setMarketSearch,
		copiedMarketId,
		expandedTools,
		reloading,
		draft,
		setDraft,
		draftExposure,
		setDraftExposure,
		deleteConfirm,
		setDeleteConfirm,
		selectedPresetId,
		servers,
		globalPath,
		projectPath,
		filteredServers,
		filteredMcpMarkets,
		globalCount,
		projectCount,
		handleCopyMarketUrl,
		handleReload,
		handleToggle,
		handleDelete,
		toggleToolsExpand,
		openNewServerModal,
		openEditServerModal,
		handleApplyPreset,
		handleSaveDraft,
	};
}
