import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppSendContext } from "../app-globals";
import type { ViewName } from "../components/BarItem";
import { PluginPage } from "../components/PluginPage";
import { contextMenuItems, openContextMenu } from "../context-menu-state";
import { canOpenInEditor } from "../editor-open-guard";
import { isExtractableArchive } from "../file-transfer";
import { setFooterStatus as setFooterStatusStore } from "../footer-status";
import { useI18n, useT } from "../i18n";
import { registerImageOcrInstaller, setImageOcrInstallState } from "../image-ocr-install";
import { listImageOcrProviders, subscribeImageOcrProviders } from "../image-ocr-providers";
import { setFenceSend, syncFenceRenderers, syncMessageWidgets } from "../plugin-fence";
import { syncFileHandlers } from "../plugin-file-handlers";
import { createPluginHostApi, installPluginHostApi, triggerPluginUiAction } from "../plugin-host";
import {
	ensurePluginViewLoaded,
	subscribeLoadedPluginViews,
	subscribePluginLoadFailed,
	syncPluginViews,
	type LoadedPluginView,
} from "../plugin-loader";
import { openQuickAsk, type QuickAskReferenceSource } from "../quick-ask";
import { openRollbackDialog } from "../rollback-state";
import type { ClientMessage, UiPluginInfo } from "../types";
import type { buildUiSlots, UiSlotEntry } from "../ui-slots";
import type { ChatState, Notice } from "../use-chat";
import { randomUuid } from "../uuid";
import { addPluginPathGrant, readPluginPathGrants } from "./panel-utils";

/** 桥接插件宿主 API、UI Slot 动作、目录/模型选择器、插件弹窗与 OCR 安装器。 */
export function usePluginHostBridge({
	chat,
	enabledPlugins,
	uiSlots,
	send,
	pushNotice,
	setView,
	openInVscodeEditor,
}: {
	chat: ChatState;
	enabledPlugins: UiPluginInfo[];
	uiSlots: ReturnType<typeof buildUiSlots>;
	send: (msg: ClientMessage, context?: AppSendContext) => boolean;
	pushNotice: (level: Notice["level"], text: string) => void;
	setView: (v: ViewName) => void;
	openInVscodeEditor: (path: string) => void;
}) {
	const t = useT();
	const { locale } = useI18n();

	const chatRefForPlugins = useRef(chat);
	chatRefForPlugins.current = chat;
	const ocrInstallJobRef = useRef<string | null>(null);
	const setViewRefForPlugins = useRef(setView);
	setViewRefForPlugins.current = setView;
	const localeRefForPlugins = useRef(locale);
	localeRefForPlugins.current = locale;
	const uiSlotsRef = useRef(uiSlots);
	uiSlotsRef.current = uiSlots;

	const [pluginViews, setPluginViews] = useState<LoadedPluginView[]>([]);
	useEffect(() => subscribeLoadedPluginViews(setPluginViews), []);
	const [failedPluginViews, setFailedPluginViews] = useState<string[]>([]);
	useEffect(() => subscribePluginLoadFailed(setFailedPluginViews), []);
	const [openModalId, setOpenModalId] = useState<string | null>(null);
	const [pluginDirPicker, setPluginDirPicker] = useState<{
		initialPath?: string;
		resolve: (res: { ok: boolean; path?: string; canceled?: boolean }) => void;
	} | null>(null);
	const [pluginModelPicker, setPluginModelPicker] = useState<{
		currentModelId?: string | null;
		resolve: (res: { ok: boolean; modelId?: string; name?: string; provider?: string; canceled?: boolean }) => void;
	} | null>(null);
	const [pluginPathConfirm, setPluginPathConfirm] = useState<{ path: string; resolve: (ok: boolean) => void } | null>(
		null,
	);
	const pluginPathConfirmRef = useRef<typeof pluginPathConfirm>(null);
	const [pluginDialog, setPluginDialog] = useState<{
		kind: "select" | "confirm" | "input";
		title: string;
		options?: { label: string; description?: string }[];
		multi?: boolean;
		placeholder?: string;
		initial?: string;
		resolve: (v: any) => void;
	} | null>(null);
	const pluginDialogRef = useRef<typeof pluginDialog>(null);
	const [pluginDialogSel, setPluginDialogSel] = useState<number[]>([]);
	const [pluginDialogInput, setPluginDialogInput] = useState("");
	const [pluginNotify, setPluginNotify] = useState<{
		text: string;
		actions: { id: string; label: string }[];
		resolve: (v: string | null) => void;
	} | null>(null);
	const pluginNotifyRef = useRef<typeof pluginNotify>(null);

	const openModalEntry = openModalId
		? uiSlots["modal.dialog"].find((e) => e.id === openModalId && !e.hidden)
		: undefined;
	const openModalPluginId = useMemo(() => {
		if (!openModalEntry || openModalEntry.kind !== "view") return "";
		const view = openModalEntry.view ?? "";
		if (view.startsWith("plugin:")) return view.slice("plugin:".length);
		if (openModalEntry.source.startsWith("plugin:")) return openModalEntry.source.slice("plugin:".length);
		return "";
	}, [openModalEntry]);

	useEffect(() => {
		if (!openModalEntry || !openModalPluginId) return;
		if (pluginViews.some((v) => v.info.id === openModalPluginId)) return;
		const info = chatRefForPlugins.current.plugins.find((x) => x.id === openModalPluginId);
		if (!info) return;
		void ensurePluginViewLoaded(info, chatRefForPlugins.current.pluginsEpoch);
	}, [openModalEntry, openModalPluginId, pluginViews, chat.pluginsEpoch]);

	useEffect(() => {
		setFenceSend(send);
		syncFenceRenderers(enabledPlugins, chat.pluginsEpoch);
		syncMessageWidgets(enabledPlugins, chat.pluginsEpoch);
		syncFileHandlers(enabledPlugins, chat.pluginsEpoch);
		void syncPluginViews(enabledPlugins, chat.pluginsEpoch);
	}, [enabledPlugins, chat.pluginsEpoch, send]);

	useEffect(() => {
		registerImageOcrInstaller(() => {
			const c = chatRefForPlugins.current;
			if (!c.ready) throw new Error(t("imageOcrInstallFailed"));
			const installed = c.plugins.find((plugin) => plugin.id === "image-ocr");
			if (installed?.error) throw new Error(installed.error);
			ocrInstallJobRef.current = null;
			const disabledPlugins = c.settings?.disabledPlugins ?? [];
			const disabled = disabledPlugins.includes("image-ocr");
			if (disabled) {
				send({ type: "set_settings", disabledPlugins: disabledPlugins.filter((id) => id !== "image-ocr") });
			}
			if (installed) {
				if (!disabled) send({ type: "plugins_reload" });
			} else {
				const running = Object.values(c.pluginJobs).find((job) => job.pluginId === "image-ocr" && job.phase !== "done");
				const jobId = running?.jobId ?? randomUuid();
				ocrInstallJobRef.current = jobId;
				if (!running)
					send({
						type: "plugin_job",
						jobId,
						action: "install",
						id: "image-ocr",
						source: "xing-shuyin/keel/plugins/image-ocr",
					});
			}
		});
		const unsubscribe = subscribeImageOcrProviders(() => {
			if (listImageOcrProviders().length) setImageOcrInstallState(false);
		});
		const unsubscribeFailures = subscribePluginLoadFailed((ids) => {
			if (ids.includes("image-ocr")) setImageOcrInstallState(false, t("imageOcrInstallFailed"));
		});
		return () => {
			registerImageOcrInstaller(null);
			unsubscribe();
			unsubscribeFailures();
		};
	}, [send, t]);

	useEffect(() => {
		if (!chat.ready) {
			setImageOcrInstallState(false);
			return;
		}
		const job = ocrInstallJobRef.current ? chat.pluginJobs[ocrInstallJobRef.current] : undefined;
		if (job)
			setImageOcrInstallState(
				job.phase !== "done",
				job.phase === "done" && !job.ok ? job.error || t("imageOcrInstallFailed") : "",
			);
	}, [chat.pluginJobs, chat.ready, t]);

	useEffect(() => {
		if (!pluginDialog) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			const cur = pluginDialogRef.current;
			pluginDialogRef.current = null;
			setPluginDialog(null);
			try {
				if (!cur) return;
				if (cur.kind === "confirm") cur.resolve(false);
				else cur.resolve({ ok: false });
			} catch {}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [pluginDialog]);

	useEffect(() => {
		if (!pluginNotify) return;
		const timer = setTimeout(() => {
			const cur = pluginNotifyRef.current;
			pluginNotifyRef.current = null;
			setPluginNotify(null);
			try {
				cur?.resolve(null);
			} catch {}
		}, 8000);
		return () => clearTimeout(timer);
	}, [pluginNotify]);

	const onUiAction = useCallback(
		(item: UiSlotEntry, value?: string, target?: { id: string; kind?: string; label?: string }) => {
			if (item.id === "host:msg-fork") {
				if (target?.id) {
					send({ type: "fork_session", messageId: target.id, position: "before" });
				}
				return;
			}
			if (item.id === "host:msg-rollback") {
				if (target?.id) {
					openRollbackDialog({ messageId: target.id });
				}
				return;
			}
			const action = (item.action ?? "").trim();
			if (item.kind === "view" || ((!action || action === "view") && item.source !== "host")) {
				setView((item.view ?? `plugin:${item.source.startsWith("plugin:") ? item.source.slice(7) : ""}`) as ViewName);
				return;
			}
			if (!action) return;
			const pluginId = item.source.startsWith("plugin:") ? item.source.slice(7) : "";
			void triggerPluginUiAction(pluginId, action, item.id, {
				...(value !== undefined ? { value } : {}),
				...(target !== undefined ? { target } : {}),
				loadBundle: async (pid) => {
					const info = chatRefForPlugins.current.plugins.find((x) => x.id === pid);
					if (!info) return false;
					return ensurePluginViewLoaded(info, chatRefForPlugins.current.pluginsEpoch);
				},
			}).then((handled) => {
				if (!handled) pushNotice("info", t("pluginUiNoHandler"));
			});
		},
		[t, pushNotice, send, setView],
	);

	const renderLeftPluginSectionBody = useCallback(
		(entry: UiSlotEntry) => {
			const plugin = chat.plugins.find((p) => p.id === entry.source.slice("plugin:".length));
			if (!plugin) return null;
			return <PluginPage plugin={plugin} epoch={chat.pluginsEpoch} send={send} className="lp-plugin-page" />;
		},
		[chat.plugins, chat.pluginsEpoch, send],
	);

	const onPluginRunningAction = useCallback(
		(group: { pluginId: string }, item: { id: string; title: string; action?: string }) => {
			if (!item.action) return;
			void triggerPluginUiAction(group.pluginId, item.action, item.id, {
				target: { id: item.id, kind: "plugin-running", label: item.title },
				loadBundle: async (pid) => {
					const info = chatRefForPlugins.current.plugins.find((x) => x.id === pid);
					if (!info) return false;
					return ensurePluginViewLoaded(info, chatRefForPlugins.current.pluginsEpoch);
				},
			}).then((handled) => {
				if (!handled) pushNotice("info", t("pluginUiNoHandler"));
			});
		},
		[t, pushNotice],
	);

	useEffect(() => {
		installPluginHostApi(
			createPluginHostApi({
				send,
				isReady: () => Boolean(chatRefForPlugins.current.state),
				setView: (v) => setViewRefForPlugins.current(v as ViewName),
				getCwd: () => chatRefForPlugins.current.state?.cwd ?? "",
				getWorkspaceRoots: () => chatRefForPlugins.current.state?.workspaceRoots ?? [],
				listSessions: () => {
					const c = chatRefForPlugins.current;
					const cwd = c.state?.cwd ?? "";
					return [
						...c.conversations.map((x) => ({
							id: x.id,
							title: x.title,
							cwd: x.cwd || cwd,
							kind: "running" as const,
							isStreaming: x.isStreaming,
						})),
						...(c.elsewhere ?? [])
							.filter((w) => Boolean(w.convId && w.owner))
							.map((w) => ({
								id: JSON.stringify([w.owner, w.convId]),
								conversationId: w.convId!,
								title: w.title,
								cwd: w.cwd || cwd,
								kind: "elsewhere" as const,
								owner: w.owner,
								independent: w.independent,
								isStreaming: w.isStreaming,
							})),
						...c.sessions.map((s) => ({
							id: s.path,
							title: s.displayName || s.name || s.firstMessage?.trim() || s.path,
							cwd,
							kind: "history" as const,
						})),
					];
				},
				getConversationId: () => chatRefForPlugins.current.state?.conversationId ?? null,
				getLocale: () => localeRefForPlugins.current,
				getConversationOwner: () => chatRefForPlugins.current.state?.sharedConversation?.owner ?? null,
				isConversationBlank: () => (chatRefForPlugins.current.state?.messages.length ?? 0) === 0,
				listModels: () =>
					chatRefForPlugins.current.models.map((m) => ({
						id: m.id,
						provider: m.provider,
						name: m.name,
						vision: m.vision,
						reasoning: m.reasoning,
					})),
				getCurrentModelId: () => {
					const m = chatRefForPlugins.current.state?.model;
					return m ? `${m.provider}/${m.id}` : null;
				},
				listProjects: () => chatRefForPlugins.current.projects.map((p) => p.path),
				grantedPaths: readPluginPathGrants,
				grantPath: addPluginPathGrant,
				confirm: (opts) =>
					new Promise<boolean>((resolve) => {
						if (pluginPathConfirmRef.current) {
							resolve(false);
							return;
						}
						const req = { path: opts.path, resolve };
						pluginPathConfirmRef.current = req;
						setPluginPathConfirm(req);
					}),
				openModal: (id) => {
					const target = String(id ?? "").trim();
					if (!target) return false;
					const entry = uiSlotsRef.current["modal.dialog"].find((e) => e.id === target);
					if (!entry || entry.hidden) return false;
					setOpenModalId(target);
					return true;
				},
				closeModal: () => setOpenModalId(null),
				setFooterStatus: (key, value) => setFooterStatusStore(key, value ? { ...value } : null),
				pickDirectory: (opts) =>
					new Promise((resolve) => {
						setPluginDirPicker({ initialPath: opts?.initialPath, resolve });
					}),
				pickModel: (opts) =>
					new Promise((resolve) => {
						setPluginModelPicker({ currentModelId: opts?.currentModelId, resolve });
					}),
				dialogConfirm: (opts) =>
					new Promise<boolean>((resolve) => {
						if (pluginDialogRef.current) {
							resolve(false);
							return;
						}
						const d = { kind: "confirm" as const, title: opts.title, resolve: resolve as (v: any) => void };
						pluginDialogRef.current = d;
						setPluginDialog(d);
					}),
				select: (opts) =>
					new Promise<{ ok: boolean; selected?: string[]; error?: string }>((resolve) => {
						if (pluginDialogRef.current) {
							resolve({ ok: false, error: "busy" });
							return;
						}
						const d = {
							kind: "select" as const,
							title: opts.title,
							options: opts.options,
							...(opts.multi ? { multi: true as const } : {}),
							resolve: resolve as (v: any) => void,
						};
						pluginDialogRef.current = d;
						setPluginDialogSel([]);
						setPluginDialog(d);
					}),
				input: (opts) =>
					new Promise<{ ok: boolean; value?: string; error?: string }>((resolve) => {
						if (pluginDialogRef.current) {
							resolve({ ok: false, error: "busy" });
							return;
						}
						const d = {
							kind: "input" as const,
							title: opts.title,
							...(typeof opts.placeholder === "string" ? { placeholder: opts.placeholder } : {}),
							...(typeof opts.initial === "string" ? { initial: opts.initial } : {}),
							resolve: resolve as (v: any) => void,
						};
						pluginDialogRef.current = d;
						setPluginDialogInput(opts.initial ?? "");
						setPluginDialog(d);
					}),
				notifyAction: (opts) =>
					new Promise<string | null>((resolve) => {
						try {
							const prev = pluginNotifyRef.current;
							pluginNotifyRef.current = null;
							setPluginNotify(null);
							try {
								prev?.resolve(null);
							} catch {}
							const row = { text: opts.text, actions: opts.actions, resolve };
							pluginNotifyRef.current = row;
							setPluginNotify(row);
						} catch {
							resolve(null);
						}
					}),
				loadPluginBundle: (pluginId) => {
					const info = chatRefForPlugins.current.plugins.find((x) => x.id === pluginId);
					if (!info) return Promise.resolve(false);
					return ensurePluginViewLoaded(info, chatRefForPlugins.current.pluginsEpoch);
				},
				openFileContextMenu: (opts) => {
					const cleanPath = String(opts.path ?? "")
						.replace(/\\/g, "/")
						.replace(/^\/+|\/+$/g, "");
					const isRoot = !cleanPath;
					const kind = opts.kind ?? (opts.path.endsWith("/") || isRoot ? "dir" : "file");
					const label = opts.label ?? (cleanPath ? (cleanPath.split("/").pop() ?? cleanPath) : "workspace");
					const target = { id: cleanPath, kind, label };

					const isFile = kind === "file";
					const isDir = kind === "dir" || isRoot;
					const isList = kind === "list";
					const referenceCwd = chatRefForPlugins.current.state?.cwd ?? "";
					const sourcePath = String(opts.path ?? "").replace(/\\/g, "/");
					const referencePath = /^[A-Za-z]:$/.test(sourcePath)
						? `${sourcePath}/`
						: sourcePath.startsWith("/") || /^[A-Za-z]:\//.test(sourcePath) || !referenceCwd
							? sourcePath
							: `${referenceCwd.replace(/\\/g, "/").replace(/\/+$/, "")}/${sourcePath}`;
					const reference: QuickAskReferenceSource | undefined =
						!isList &&
						referencePath &&
						(referenceCwd || referencePath.startsWith("/") || /^[A-Za-z]:\//.test(referencePath))
							? { kind: isDir ? "directory" : "file", path: referencePath, cwd: referenceCwd || undefined }
							: undefined;

					const entries = (uiSlotsRef.current["contextmenu.file"] ?? []).map((entry) => {
						if (entry.source !== "host") {
							if (isDir && entry.when?.includes("file.isFile")) return { ...entry, hidden: true };
							if (isFile && entry.when?.includes("file.isDir")) return { ...entry, hidden: true };
							return entry;
						}
						switch (entry.id) {
							case "host:file-quick-ask":
								return chatRefForPlugins.current.settings?.quickAskReferenceMenus !== false && reference
									? entry
									: { ...entry, hidden: true };
							case "host:file-compress":
							case "host:file-compress-download":
								return !isList ? entry : { ...entry, hidden: true };
							case "host:file-extract":
								return isFile && isExtractableArchive(label) ? entry : { ...entry, hidden: true };
							case "host:file-upload":
								return isDir || isList ? { ...entry, label: t("uploadToFolder") } : { ...entry, hidden: true };
							case "host:file-upload-folder":
								return isDir || isList ? entry : { ...entry, hidden: true };
							case "host:file-open":
							case "host:file-download":
							case "host:file-open-default":
								return isFile ? entry : { ...entry, hidden: true };
							case "host:file-open-in-editor":
								return isFile && canOpenInEditor(target.id) && enabledPlugins.some((p) => p.id === "vscode-editor")
									? entry
									: { ...entry, hidden: true };
							case "host:file-attach-ref":
								return isFile ? entry : { ...entry, hidden: true };
							case "host:file-attach-folder":
								return isDir ? entry : { ...entry, hidden: true };
							case "host:file-reveal":
								return !isList ? entry : { ...entry, hidden: true };
							case "host:file-enter":
							case "host:file-open-project":
							case "host:file-add-root":
								return { ...entry, hidden: true };
							case "host:file-new-file":
							case "host:file-new-dir":
							case "host:file-paste":
								return isDir || isList ? entry : { ...entry, hidden: true };
							case "host:file-rename":
							case "host:file-duplicate":
							case "host:file-cut":
							case "host:file-copy":
							case "host:file-delete":
								return !isList && !isRoot ? entry : { ...entry, hidden: true };
							case "host:file-copy-name":
							case "host:file-copy-path":
							case "host:file-copy-rel":
								return !isList ? entry : { ...entry, hidden: true };
							case "host:file-refresh":
								return isList ? entry : { ...entry, hidden: true };
							default:
								return entry;
						}
					});
					if (contextMenuItems(entries).length === 0) return;

					openContextMenu({
						x: opts.x,
						y: opts.y,
						slot: "contextmenu.file",
						target,
						entries,
						onHostAction: (entry, tg) => {
							if (entry.id === "host:file-quick-ask") {
								if (reference) openQuickAsk({ reference });
								return;
							}
							if (opts.onHostAction) {
								const res = opts.onHostAction(entry.id, tg);
								if (res !== undefined) return res;
							}
							switch (entry.id) {
								case "host:file-reveal":
									send({ type: "file_reveal", path: tg.id });
									break;
								case "host:file-open-default":
									if (tg.kind === "file") send({ type: "file_open_default", path: tg.id });
									break;
								case "host:file-open-in-editor":
									if (tg.kind === "file") openInVscodeEditor(tg.id);
									break;
								case "host:file-copy-name":
									void navigator.clipboard?.writeText(tg.label ?? tg.id);
									pushNotice("info", t("copied"));
									break;
								case "host:file-copy-rel":
									void navigator.clipboard?.writeText(tg.id);
									pushNotice("info", t("copied"));
									break;
								case "host:file-copy-path": {
									const cwd = chatRefForPlugins.current.state?.cwd ?? "";
									const full = cwd ? `${cwd.replace(/\\/g, "/").replace(/\/+$/, "")}/${tg.id}` : tg.id;
									void navigator.clipboard?.writeText(full);
									pushNotice("info", t("copied"));
									break;
								}
							}
						},
					});
				},
			}),
		);
		return () => installPluginHostApi(null);
	}, [send, enabledPlugins, openInVscodeEditor, pushNotice, t]);

	useEffect(() => {
		if (!pluginDialog) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			const cur = pluginDialogRef.current;
			pluginDialogRef.current = null;
			setPluginDialog(null);
			try {
				if (!cur) return;
				if (cur.kind === "confirm") cur.resolve(false);
				else cur.resolve({ ok: false });
			} catch {}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [pluginDialog]);

	useEffect(() => {
		if (!pluginNotify) return;
		const timer = setTimeout(() => {
			const cur = pluginNotifyRef.current;
			pluginNotifyRef.current = null;
			setPluginNotify(null);
			try {
				cur?.resolve(null);
			} catch {}
		}, 8000);
		return () => clearTimeout(timer);
	}, [pluginNotify]);

	return {
		pluginViews,
		failedPluginViews,
		openModalId,
		setOpenModalId,
		openModalEntry,
		openModalPluginId,
		pluginDirPicker,
		setPluginDirPicker,
		pluginModelPicker,
		setPluginModelPicker,
		pluginPathConfirm,
		setPluginPathConfirm,
		pluginPathConfirmRef,
		pluginDialog,
		setPluginDialog,
		pluginDialogRef,
		pluginDialogSel,
		setPluginDialogSel,
		pluginDialogInput,
		setPluginDialogInput,
		pluginNotify,
		setPluginNotify,
		pluginNotifyRef,
		onUiAction,
		renderLeftPluginSectionBody,
		onPluginRunningAction,
	};
}
