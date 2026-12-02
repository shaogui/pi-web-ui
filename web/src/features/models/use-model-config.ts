import { useEffect, useRef, useState, type MouseEvent } from "react";
import { appSend } from "../../app-globals";
import { useT } from "../../i18n";
import { syncModelDraft } from "../../model-config-sync";
import type {
	ProviderKeyInfo,
	ProviderStatus,
	UiEnrichResult,
	UiModelConfigEntry,
	UiProviderConfig,
} from "../../types";
import {
	emptyDraft,
	emptyModel,
	loadCustomThinkingPresets,
	parseEnrichHints,
	saveCustomThinkingPresets,
	toDraft,
	type CustomThinkingPreset,
	type Draft,
	type DraftModel,
	type QuickProviderPreset,
} from "./model-config-presets";

let lastFetchModelsReqId = 0;

export interface UseModelConfigOptions {
	providers: UiProviderConfig[];
	providerStatus: ProviderStatus[];
	providerKeys: Record<string, ProviderKeyInfo[]>;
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
	onClose: () => void;
}

export function useModelConfig({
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
}: UseModelConfigOptions) {
	const t = useT();

	const [activeNav, setActiveNav] = useState<{ type: "builtin" | "custom"; id: string }>(() => {
		if (providers.length > 0) return { type: "custom", id: providers[0].providerId };
		if (providerStatus.length > 0) return { type: "builtin", id: providerStatus[0].id };
		return { type: "custom", id: "" };
	});

	const [editing, setEditing] = useState<Draft | null>(() => {
		if (providers.length > 0) return toDraft(providers[0]);
		if (providerStatus.length > 0) return null;
		return emptyDraft();
	});

	const previousProviders = useRef(providers);
	useEffect(() => {
		const previous = previousProviders.current;
		previousProviders.current = providers;
		setEditing((draft) => {
			if (!draft) return draft;
			const incoming = providers.find((p) => p.providerId === draft.providerId);
			const old = previous.find((p) => p.providerId === draft.providerId);
			if (!incoming || incoming === old) return draft;
			return {
				...draft,
				hasApiKey: incoming.hasApiKey ?? false,
				models: syncModelDraft(draft.models, old ? toDraft(old).models : [], toDraft(incoming).models),
			};
		});
	}, [providers]);

	const [candidateList, setCandidateList] = useState<UiModelConfigEntry[] | null>(null);

	const [testingConn, setTestingConn] = useState(false);
	const [connReqId, setConnReqId] = useState(0);
	const [connFeedback, setConnFeedback] = useState<{ ok: boolean; latencyMs?: number; error?: string } | null>(null);
	const handledConnReq = useRef(0);

	const [addKeys, setAddKeys] = useState<Record<string, string>>({});
	const [addKeyNames, setAddKeyNames] = useState<Record<string, string>>({});
	const [addKeyBusy, setAddKeyBusy] = useState<string | null>(null);
	const addKeyPrevKeysRef = useRef(providerKeys);
	const addKeyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(() => {
		const busy = addKeyBusy;
		if (busy && providerKeys[busy] !== addKeyPrevKeysRef.current[busy]) {
			setAddKeyBusy(null);
			setAddKeys((k) => ({ ...k, [busy]: "" }));
			setAddKeyNames((n) => ({ ...n, [busy]: "" }));
			if (addKeyTimerRef.current) clearTimeout(addKeyTimerRef.current);
		}
		addKeyPrevKeysRef.current = providerKeys;
	}, [providerKeys, addKeyBusy]);
	useEffect(
		() => () => {
			if (addKeyTimerRef.current) clearTimeout(addKeyTimerRef.current);
		},
		[],
	);

	const [fetching, setFetching] = useState(false);
	const pendingFetchReq = useRef<number | null>(null);
	const [fetchMsg, setFetchMsg] = useState<{ ok: boolean; text: string } | null>(null);

	const [enriching, setEnriching] = useState(false);
	const [enrichCancelling, setEnrichCancelling] = useState(false);
	const [enrichReqId, setEnrichReqId] = useState(0);
	const [enrichMsg, setEnrichMsg] = useState<{ ok: boolean; text: string } | null>(null);
	const [_enrichRest, setEnrichRest] = useState<{ id: string; suggestions: string[]; note?: string }[]>([]);
	const [hintText] = useState("");
	const handledEnrichReq = useRef(0);

	const [expandedThinkingIdx, setExpandedThinkingIdx] = useState<number | null>(null);
	const [userPresets, setUserPresets] = useState<CustomThinkingPreset[]>(loadCustomThinkingPresets);
	const [presetNameInput, setPresetNameInput] = useState("");
	const [savingPresetForIdx, setSavingPresetForIdx] = useState<number | null>(null);

	const handleSaveAsUserPreset = (idx: number) => {
		const name = presetNameInput.trim();
		if (!name || !editing) return;
		const m = editing.models[idx];
		if (!m) return;
		const newPreset: CustomThinkingPreset = {
			id: `preset-${Date.now()}`,
			name,
			thinkingFormat: (m.compat?.thinkingFormat as string) || undefined,
			customExtraBody: m.customExtraBody?.trim() || undefined,
			map: m.thinkingLevelMap ?? {},
		};
		const updated = [...userPresets, newPreset];
		setUserPresets(updated);
		saveCustomThinkingPresets(updated);
		setPresetNameInput("");
		setSavingPresetForIdx(null);
	};

	const handleDeleteUserPreset = (id: string, e: MouseEvent) => {
		e.stopPropagation();
		const updated = userPresets.filter((p) => p.id !== id);
		setUserPresets(updated);
		saveCustomThinkingPresets(updated);
	};

	const [builtinBusy, setBuiltinBusy] = useState(false);
	const [builtinReqId, setBuiltinReqId] = useState(0);
	const [builtinMsg, setBuiltinMsg] = useState<{ ok: boolean; text: string } | null>(null);
	const handledBuiltinReq = useRef(0);

	const [appendingFor, setAppendingFor] = useState<string | null>(null);
	const [appendId, setAppendId] = useState("");
	const [appendName, setAppendName] = useState("");
	const [appendApi, setAppendApi] = useState("");
	const [appendBaseUrl, setAppendBaseUrl] = useState("");
	const [appendBusy, setAppendBusy] = useState(false);
	const [appendReqId, setAppendReqId] = useState(0);
	const [appendMsg, setAppendMsg] = useState<{ ok: boolean; text: string } | null>(null);
	const handledAppendReq = useRef(0);

	const [_batch, setBatch] = useState<Draft[] | null>(null);
	const [_batchKey, setBatchKey] = useState("");
	const [_addKeyDraft, setAddKeyDraft] = useState<Draft | null>(null);

	const [refreshing, setRefreshing] = useState<Record<string, boolean>>({});
	const refreshReqId = useRef(0);
	const handledRefreshReq = useRef(0);
	const [cloning, setCloning] = useState<string | null>(null);
	const cloneReqId = useRef(0);
	const handledCloneReq = useRef(0);

	const refreshProvider = (providerId: string) => {
		if (refreshing[providerId]) return;
		const reqId = ++refreshReqId.current + Date.now();
		setRefreshing((m) => ({ ...m, [providerId]: true }));
		appSend({ type: "refresh_provider_models", providerId, reqId });
	};

	useEffect(() => {
		if (!refreshProviderResult || refreshProviderResult.reqId === handledRefreshReq.current) return;
		handledRefreshReq.current = refreshProviderResult.reqId;
		setRefreshing({});
	}, [refreshProviderResult]);

	const cloneBuiltin = (p: ProviderStatus) => {
		if (cloning) return;
		setCloning(p.id);
		const reqId = ++cloneReqId.current + Date.now();
		const ok = appSend({ type: "clone_provider", provider: p.id, reqId });
		if (!ok) {
			setCloning(null);
		}
	};

	useEffect(() => {
		appSend({ type: "list_models_config" });
		appSend({ type: "list_providers" });
		appSend({ type: "list_provider_keys" });
		appSend({ type: "list_provider_oauth_flows" });
	}, []);

	useEffect(() => {
		if (!testModelConnectionResult || testModelConnectionResult.reqId === handledConnReq.current) return;
		handledConnReq.current = testModelConnectionResult.reqId;
		setTestingConn(false);
		setConnFeedback({
			ok: testModelConnectionResult.ok,
			latencyMs: testModelConnectionResult.latencyMs,
			error: testModelConnectionResult.error,
		});
	}, [testModelConnectionResult]);

	useEffect(() => {
		if (!fetchModelsResult || fetchModelsResult.reqId !== pendingFetchReq.current) return;
		pendingFetchReq.current = null;
		setFetching(false);
		if (fetchModelsResult.ok && fetchModelsResult.models?.length) {
			setCandidateList(fetchModelsResult.models);
			setFetchMsg({ ok: true, text: t("fetchModelsOk", { n: fetchModelsResult.models.length }) });
		} else {
			setFetchMsg({
				ok: false,
				text: fetchModelsResult.error || t("fetchModelsEmpty"),
			});
		}
	}, [fetchModelsResult, t]);

	useEffect(() => {
		if (!enrichModelsResult || enrichModelsResult.reqId === handledEnrichReq.current) return;
		handledEnrichReq.current = enrichModelsResult.reqId;
		setEnriching(false);
		setEnrichCancelling(false);
		if (enrichModelsResult.ok && enrichModelsResult.results?.length) {
			const res = enrichModelsResult.results;
			const byId = new Map(res.map((r) => [r.id.trim(), r]));
			setEditing((prev) => {
				if (!prev) return prev;
				return {
					...prev,
					models: prev.models.map((m) => {
						const match = byId.get(m.id.trim());
						if (!match || match.status !== "matched") return m;
						return {
							...m,
							name: m.name || match.name || "",
							contextWindow: m.contextWindow || (match.contextWindow ? String(match.contextWindow) : ""),
							maxTokens: m.maxTokens || (match.maxTokens ? String(match.maxTokens) : ""),
							input: m.input === "text" && match.input?.includes("image") ? "text-image" : m.input,
							reasoning: m.reasoning || (match.reasoning ?? false),
							thinkingLevelMap: m.thinkingLevelMap || match.thinkingLevelMap,
							src: match.source,
						};
					}),
				};
			});
			const matched = res.filter((r) => r.status === "matched").length;
			const unmatched = res.length - matched;
			setEnrichMsg({ ok: true, text: t("enrichModelsOk", { n: matched, m: unmatched }) });
			const rest = res
				.filter((r) => r.status !== "matched" && (r.suggestions?.length || r.note))
				.map((r) => ({ id: r.id, suggestions: r.suggestions ?? [], note: r.note }));
			setEnrichRest(rest);
		} else {
			setEnrichMsg({ ok: false, text: enrichModelsResult.error || t("enrichModelsErr", { msg: "" }) });
		}
	}, [enrichModelsResult, t]);

	useEffect(() => {
		if (!refreshBuiltinResult || refreshBuiltinResult.reqId === handledBuiltinReq.current) return;
		handledBuiltinReq.current = refreshBuiltinResult.reqId;
		setBuiltinBusy(false);
		if (refreshBuiltinResult.ok) {
			setBuiltinMsg({ ok: true, text: t("refreshBuiltinOk") });
		} else {
			setBuiltinMsg({ ok: false, text: refreshBuiltinResult.error || t("refreshBuiltinFail") });
		}
	}, [refreshBuiltinResult, t]);

	useEffect(() => {
		if (!appendBuiltinResult || appendBuiltinResult.reqId === handledAppendReq.current) return;
		handledAppendReq.current = appendBuiltinResult.reqId;
		setAppendBusy(false);
		if (appendBuiltinResult.ok) {
			setAppendMsg({ ok: true, text: t("appendModelOk") });
			setAppendId("");
			setAppendName("");
			setAppendApi("");
			setAppendBaseUrl("");
			setAppendingFor(null);
			appSend({ type: "list_models_config" });
		} else {
			setAppendMsg({ ok: false, text: appendBuiltinResult.error || t("appendModelFail") });
		}
	}, [appendBuiltinResult, t]);

	useEffect(() => {
		if (!cloneProviderResult || cloneProviderResult.reqId === handledCloneReq.current) return;
		handledCloneReq.current = cloneProviderResult.reqId;
		setCloning(null);
		if (cloneProviderResult.ok) {
			const cs = (cloneProviderResult as { configs?: UiProviderConfig[] }).configs;
			if (cs && cs.length > 1) {
				setBatch(cs.map((c) => toDraft(c)));
				setBatchKey("");
				return;
			}
			if (cloneProviderResult.config) {
				setAddKeyDraft(toDraft(cloneProviderResult.config));
			}
		}
	}, [cloneProviderResult]);

	const runTestConnection = () => {
		if (!editing) return;
		const base = editing.baseUrl.trim();
		if (!base) {
			setConnFeedback({ ok: false, error: t("fetchModelsNeedBaseUrl") });
			return;
		}
		setTestingConn(true);
		setConnFeedback(null);
		const reqId = connReqId + 1;
		setConnReqId(reqId);
		appSend({
			type: "test_model_connection",
			reqId,
			baseUrl: base,
			apiKey: editing.apiKey.trim() || undefined,
			...(editing.apiKey.trim() ? {} : editing.hasApiKey ? { providerId: editing.providerId.trim() } : {}),
			authHeader: editing.authHeader,
			api: editing.api,
		});
	};

	const fetchModels = () => {
		if (!editing) return;
		const base = editing.baseUrl.trim();
		if (!base) {
			setFetchMsg({ ok: false, text: t("fetchModelsNeedBaseUrl") });
			return;
		}
		if (fetching) return;
		setFetching(true);
		setFetchMsg(null);
		const reqId = Math.max(Date.now(), lastFetchModelsReqId + 1);
		lastFetchModelsReqId = reqId;
		pendingFetchReq.current = reqId;
		appSend({
			type: "fetch_models",
			reqId,
			baseUrl: base,
			apiKey: editing.apiKey.trim() || undefined,
			...(editing.apiKey.trim() ? {} : editing.hasApiKey ? { providerId: editing.providerId.trim() } : {}),
			authHeader: editing.authHeader,
			api: editing.api,
		});
	};

	const adoptSelectedModels = (selected: UiModelConfigEntry[]) => {
		if (!editing) return;
		setEditing((prev) => {
			if (!prev) return prev;
			const existing = prev.models.filter((m) => m.id.trim());
			const have = new Set(existing.map((m) => m.id.trim()));
			const adopted: DraftModel[] = selected
				.filter((s) => !have.has(s.id))
				.map((s) => ({
					id: s.id,
					name: s.name ?? "",
					reasoning: s.reasoning ?? false,
					input: s.input?.includes("image") ? "text-image" : "text",
					contextWindow: s.contextWindow ? String(s.contextWindow) : "",
					maxTokens: s.maxTokens ? String(s.maxTokens) : "",
					...(s.thinkingLevelMap ? { thinkingLevelMap: s.thinkingLevelMap } : {}),
				}));
			return {
				...prev,
				models: existing.length === 0 ? adopted : [...existing, ...adopted],
			};
		});
		setCandidateList(null);
	};

	const sendEnrich = () => {
		if (!editing || enriching) return;
		const ids = editing.models.map((m) => m.id.trim()).filter(Boolean);
		if (ids.length === 0) {
			setEnrichMsg({ ok: false, text: t("enrichModelsNeedIds") });
			return;
		}
		setEnriching(true);
		setEnrichCancelling(false);
		setEnrichMsg(null);
		setEnrichRest([]);
		const reqId = enrichReqId + 1;
		setEnrichReqId(reqId);
		appSend({ type: "enrich_models", reqId, ids, hints: parseEnrichHints(hintText) });
	};

	const abortEnrich = () => {
		if (!enriching || enrichCancelling) return;
		setEnrichCancelling(true);
		appSend({ type: "abort_enrich_models", reqId: enrichReqId });
	};

	const applyQuickPreset = (preset: QuickProviderPreset) => {
		setEditing((prev) => {
			const pid = prev?.providerId.trim() || preset.id;
			return {
				providerId: pid,
				name: prev?.name.trim() || preset.name,
				api: preset.api,
				baseUrl: preset.baseUrl,
				apiKey: prev?.apiKey || (prev?.hasApiKey ? "" : preset.apiKey) || "",
				hasApiKey: prev?.hasApiKey ?? false,
				authHeader: preset.authHeader,
				models: prev?.models.length ? prev.models : [emptyModel()],
			};
		});
		setConnFeedback(null);
		setFetchMsg(null);
	};

	const saveCustomProvider = () => {
		if (!editing) return;
		const providerId = editing.providerId.trim();
		if (!providerId) return;
		const models: UiModelConfigEntry[] = editing.models
			.filter((m) => m.id.trim())
			.map((m) => ({
				id: m.id.trim(),
				name: m.name.trim() || undefined,
				reasoning: m.reasoning || undefined,
				input: m.input === "text-image" ? ["text", "image"] : undefined,
				contextWindow: m.contextWindow ? Number(m.contextWindow) : undefined,
				maxTokens: m.maxTokens ? Number(m.maxTokens) : undefined,
				...(m.thinkingLevelMap ? { thinkingLevelMap: m.thinkingLevelMap } : {}),
				...(m.compat ? { compat: m.compat } : {}),
				...(m.customExtraBody?.trim() ? { customExtraBody: m.customExtraBody.trim() } : {}),
			}));
		const config: UiProviderConfig = {
			providerId,
			name: editing.name.trim() || undefined,
			api: editing.api.trim() || undefined,
			baseUrl: editing.baseUrl.trim() || undefined,
			...(editing.apiKey.trim() ? { apiKey: editing.apiKey.trim() } : {}),
			authHeader: editing.authHeader || undefined,
			models,
		};
		appSend({ type: "save_model_config", providerId, config });
		onClose();
	};

	const setModelRow = (i: number, patch: Partial<DraftModel>) => {
		if (!editing) return;
		setEditing({
			...editing,
			models: editing.models.map((m, j) => (j === i ? { ...m, ...patch } : m)),
		});
	};

	const addModelRow = () => {
		if (!editing) return;
		setEditing({
			...editing,
			models: [...editing.models, emptyModel()],
		});
	};

	const removeModelRow = (i: number) => {
		if (!editing) return;
		setEditing({
			...editing,
			models: editing.models.filter((_, j) => j !== i),
		});
	};

	const addKey = (p: ProviderStatus) => {
		const key = (addKeys[p.id] ?? "").trim();
		if (!key || addKeyBusy) return;
		setAddKeyBusy(p.id);
		appSend({
			type: "add_provider_key",
			provider: p.id,
			apiKey: key,
			name: (addKeyNames[p.id] ?? "").trim() || undefined,
		});
		if (addKeyTimerRef.current) clearTimeout(addKeyTimerRef.current);
		addKeyTimerRef.current = setTimeout(() => {
			setAddKeyBusy((cur) => (cur === p.id ? null : cur));
		}, 10000);
	};

	const activateKey = (providerId: string, keyName: string) => {
		appSend({ type: "activate_provider_key", provider: providerId, keyName });
		appSend({ type: "list_provider_keys" });
	};

	const removeKey = (providerId: string, keyName: string) => {
		if (!window.confirm(t("removeKeyConfirm"))) return;
		appSend({ type: "remove_provider_key", provider: providerId, keyName });
		appSend({ type: "list_provider_keys" });
	};

	const clearBuiltinKey = (id: string) => {
		if (window.confirm(t("clearKeyConfirm", { id }))) {
			appSend({ type: "clear_provider_api_key", provider: id });
		}
	};

	const removeProvider = (p: UiProviderConfig) => {
		if (
			window.confirm(
				t("deleteProviderConfirm", {
					id: p.providerId,
					n: p.models.length,
				}),
			)
		) {
			appSend({ type: "delete_model_config", providerId: p.providerId });
			if (activeNav.type === "custom" && activeNav.id === p.providerId) {
				const remaining = providers.filter((x) => x.providerId !== p.providerId);
				if (remaining.length > 0) {
					setActiveNav({ type: "custom", id: remaining[0].providerId });
					setEditing(toDraft(remaining[0]));
				} else {
					setActiveNav({ type: "custom", id: "" });
					setEditing(emptyDraft());
				}
			}
		}
	};

	const closeProviderDetail = () => {
		setActiveNav({ type: "custom", id: "" });
		setEditing(null);
		setConnFeedback(null);
		setFetchMsg(null);
		setEnrichMsg(null);
		setAppendingFor(null);
	};

	const submitAppend = (providerId: string) => {
		const id = appendId.trim();
		if (!id || appendBusy) return;
		setAppendBusy(true);
		setAppendMsg(null);
		const reqId = appendReqId + 1;
		setAppendReqId(reqId);
		appSend({
			type: "append_builtin_model",
			providerId,
			model: {
				id,
				...(appendName.trim() ? { name: appendName.trim() } : {}),
				...(appendApi ? { api: appendApi } : {}),
				...(appendBaseUrl.trim() ? { baseUrl: appendBaseUrl.trim() } : {}),
			},
			reqId,
		});
	};

	const refreshBuiltin = () => {
		if (builtinBusy) return;
		setBuiltinBusy(true);
		setBuiltinMsg(null);
		const reqId = builtinReqId + 1;
		setBuiltinReqId(reqId);
		appSend({ type: "refresh_builtin_models", reqId });
	};

	return {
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
		setEnrichMsg,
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
		appendApi,
		setAppendApi,
		appendBaseUrl,
		setAppendBaseUrl,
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
	};
}
