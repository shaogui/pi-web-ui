import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	FiActivity,
	FiCheck,
	FiCopy,
	FiEdit3,
	FiPlay,
	FiPlus,
	FiRefreshCw,
	FiTrash2,
	FiX,
	FiZap,
} from "react-icons/fi";
import type {
	CanvasNode,
	CanvasTriggerDraft,
	CanvasTriggerKind,
	CanvasTriggerProbe,
	CanvasTriggerView,
	ServerMessage,
} from "../types";
import { useLocale, useT } from "../i18n";
import { useCopyFeedback } from "../use-copy-feedback";
import { useEscapeKey } from "../shortcut-stack";
import { useOverlayZIndex } from "../overlay-stack";
import { appUrl } from "../base-url";
import { randomUuid } from "../uuid";
import type { CanvasTriggerRequest } from "./canvas/canvas-client";

export interface TriggerDraftForm {
	id?: string;
	name: string;
	kind: CanvasTriggerKind;
	enabled: boolean;
	cwd: string;
	checkEverySec: string;
	minGapMs: string;
	coalesce: "queue" | "drop" | "latest";
	hookMethod: "GET" | "POST";
	maxBodyBytes: string;
	watchDir: string;
	pattern: string;
	recursive: boolean;
	stableMs: string;
	contentHash: boolean;
	probe: CanvasTriggerProbe;
	url: string;
	path: string;
	expect: string;
	retry?: CanvasTriggerDraft["retry"];
}

export function blankTriggerDraft(graphId: string, cwd: string, kind: CanvasTriggerKind = "webhook"): TriggerDraftForm {
	return {
		name: "",
		kind,
		enabled: true,
		cwd,
		checkEverySec: "60",
		minGapMs: "0",
		coalesce: "queue",
		hookMethod: "POST",
		maxBodyBytes: "65536",
		watchDir: cwd,
		pattern: "*",
		recursive: true,
		stableMs: "1000",
		contentHash: true,
		probe: "http-status",
		url: "",
		path: "",
		expect: "",
	};
}

export function triggerDraftFromView(trigger: CanvasTriggerView): TriggerDraftForm {
	return {
		id: trigger.id,
		name: trigger.name,
		kind: trigger.kind,
		enabled: trigger.enabled,
		cwd: trigger.cwd,
		checkEverySec: String(trigger.checkEverySec),
		minGapMs: String(trigger.minGapMs),
		coalesce: trigger.coalesce,
		hookMethod: trigger.hook?.method ?? "POST",
		maxBodyBytes: String(trigger.hook?.maxBodyBytes ?? 65536),
		watchDir: trigger.watch?.dir ?? trigger.cwd,
		pattern: trigger.watch?.pattern ?? "*",
		recursive: trigger.watch?.recursive ?? true,
		stableMs: String(trigger.watch?.stableMs ?? 1000),
		contentHash: trigger.watch?.contentHash ?? false,
		probe: trigger.poll?.probe ?? "http-status",
		url: trigger.poll?.url ?? "",
		path: trigger.poll?.path ?? "",
		expect: trigger.poll?.expect ?? "",
		retry: trigger.retry,
	};
}

export function isAbsoluteLocalPath(value: string): boolean {
	return /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(value.trim());
}

export function canSaveTriggerDraft(draft: TriggerDraftForm): boolean {
	if (!draft.name.trim() || !isAbsoluteLocalPath(draft.cwd)) return false;
	const seconds = Number(draft.checkEverySec);
	const gap = Number(draft.minGapMs);
	if (!Number.isInteger(seconds) || seconds < 60 || seconds > 86400) return false;
	if (!Number.isFinite(gap) || gap < 0 || gap > 3_600_000) return false;
	if (draft.kind === "webhook") {
		const bytes = Number(draft.maxBodyBytes);
		return Number.isInteger(bytes) && bytes >= 1024 && bytes <= 65536;
	}
	if (draft.kind === "watch") {
		const stable = Number(draft.stableMs);
		return (
			isAbsoluteLocalPath(draft.watchDir) &&
			Boolean(draft.pattern.trim()) &&
			!draft.pattern.includes("/") &&
			!draft.pattern.includes("\\") &&
			Number.isFinite(stable) &&
			stable >= 0 &&
			stable <= 60000
		);
	}
	if (draft.probe.startsWith("http-")) {
		try {
			const url = new URL(draft.url);
			if (url.protocol !== "http:" && url.protocol !== "https:") return false;
		} catch {
			return false;
		}
	} else if (!isAbsoluteLocalPath(draft.path)) return false;
	return !["http-json", "file-size-gte"].includes(draft.probe) || Boolean(draft.expect.trim());
}

export function triggerInputFromDraft(graphId: string, draft: TriggerDraftForm): CanvasTriggerDraft {
	return {
		...(draft.id ? { id: draft.id } : {}),
		graphId,
		name: draft.name.trim(),
		kind: draft.kind,
		enabled: draft.enabled,
		cwd: draft.cwd.trim(),
		checkEverySec: Number(draft.checkEverySec),
		minGapMs: Number(draft.minGapMs),
		coalesce: draft.coalesce,
		retry: draft.retry ?? { attempts: 2, backoffSec: [30, 120] },
		...(draft.kind === "webhook"
			? { hook: { method: draft.hookMethod, maxBodyBytes: Number(draft.maxBodyBytes) } }
			: {}),
		...(draft.kind === "watch"
			? {
					watch: {
						dir: draft.watchDir.trim(),
						pattern: draft.pattern.trim(),
						recursive: draft.recursive,
						stableMs: Number(draft.stableMs),
						contentHash: draft.contentHash,
					},
				}
			: {}),
		...(draft.kind === "poll"
			? {
					poll: {
						probe: draft.probe,
						url: draft.url.trim() || undefined,
						path: draft.path.trim() || undefined,
						expect: draft.expect.trim() || undefined,
					},
				}
			: {}),
	};
}

type TriggerResult = Extract<ServerMessage, { type: "canvas_trigger_result" }>;
type ActiveRequest = { requestId: string; action: "save" | "regenerate" | "toggle" | "delete" | "run"; id?: string };

interface TriggersPanelProps {
	graphId: string;
	cwd: string;
	nodes: CanvasNode[];
	triggers: CanvasTriggerView[];
	pendingCount: number;
	error: string;
	result: TriggerResult | null;
	focusTriggerId?: string;
	createKind?: CanvasTriggerKind;
	bindNodeId?: string;
	onRequest: (message: CanvasTriggerRequest) => void;
	onBind: (triggerId: string, nodeId: string) => void;
	onClose: () => void;
}

function formatTime(value: number | undefined, locale: string): string {
	return value ? new Date(value).toLocaleString(locale) : "—";
}

export function TriggersPanel({
	graphId,
	cwd,
	nodes,
	triggers,
	pendingCount,
	error,
	result,
	focusTriggerId,
	createKind,
	bindNodeId,
	onRequest,
	onBind,
	onClose,
}: TriggersPanelProps) {
	const t = useT();
	const locale = useLocale();
	const zIndex = useOverlayZIndex();
	const [draft, setDraft] = useState<TriggerDraftForm | null>(() =>
		createKind ? blankTriggerDraft(graphId, cwd, createKind) : null,
	);
	const [activeRequest, setActiveRequest] = useState<ActiveRequest | null>(null);
	const [token, setToken] = useState<{ id: string; value: string } | null>(null);
	const [bindingNodes, setBindingNodes] = useState<Record<string, string>>({});
	const [notice, setNotice] = useState("");
	const rowRefs = useRef(new Map<string, HTMLElement>());
	const { copied, copy } = useCopyFeedback();
	const bindableNodes = useMemo(
		() => nodes.filter((node) => node.role === "cron" || node.role === "webhook" || node.role === "trigger"),
		[nodes],
	);

	useEscapeKey(() => {
		if (draft) setDraft(null);
		else onClose();
	}, true);

	useEffect(() => {
		if (!focusTriggerId) return;
		const row = rowRefs.current.get(focusTriggerId);
		row?.scrollIntoView({ block: "nearest" });
		row?.focus({ preventScroll: true });
	}, [focusTriggerId, triggers]);

	useEffect(() => {
		if (!result || !activeRequest || result.requestId !== activeRequest.requestId) return;
		setActiveRequest(null);
		if (!result.ok) return;
		if ((activeRequest.action === "save" || activeRequest.action === "regenerate") && result.token && result.trigger) {
			setToken({ id: result.trigger.id, value: result.token });
			setNotice(t("canvas.triggers.tokenReady"));
		}
		if (activeRequest.action === "save") {
			setDraft(null);
			setNotice(t("canvas.triggers.saved"));
			if (bindNodeId && result.trigger) onBind(result.trigger.id, bindNodeId);
		} else if (activeRequest.action === "regenerate") setNotice(t("canvas.triggers.tokenRegenerated"));
		else if (activeRequest.action === "delete") setNotice(t("canvas.triggers.deleted"));
		else if (activeRequest.action === "toggle") setNotice(t("canvas.triggers.updated"));
		else if (activeRequest.action === "run") {
			setNotice(
				result.duplicate
					? t("canvas.triggers.runDuplicate")
					: result.queued
						? t("canvas.triggers.runQueued")
						: t("canvas.triggers.runStarted"),
			);
		}
	}, [result, activeRequest, bindNodeId, onBind, t]);

	const request = (message: CanvasTriggerRequest, action: ActiveRequest["action"], id?: string) => {
		setNotice("");
		setActiveRequest({ requestId: message.requestId, action, id });
		onRequest(message);
	};
	const newDraft = (kind: CanvasTriggerKind) => {
		setToken(null);
		setDraft(blankTriggerDraft(graphId, cwd, kind));
	};
	const save = () => {
		if (!draft || !canSaveTriggerDraft(draft) || pendingCount) return;
		request(
			{ type: "canvas_trigger_save", requestId: randomUuid(), trigger: triggerInputFromDraft(graphId, draft) },
			"save",
			draft.id,
		);
	};
	const kindLabel = (kind: CanvasTriggerKind) =>
		kind === "webhook"
			? t("canvas.triggers.kind.webhook")
			: kind === "watch"
				? t("canvas.triggers.kind.watch")
				: t("canvas.triggers.kind.poll");

	return createPortal(
		<div
			className="modal-backdrop scheduler-modal-backdrop"
			role="dialog"
			aria-modal="true"
			aria-label={t("canvas.triggers.title")}
			style={{ zIndex }}
			onPointerDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<section
				className="modal scheduler-modal canvas-trigger-panel"
				style={{ width: "min(1180px, calc(100vw - 32px))", height: "min(860px, calc(100dvh - 40px))" }}
				onPointerDown={(event) => event.stopPropagation()}
			>
				<header className="modal-head">
					<div className="scheduler-head-titles">
						<div>
							<h2>
								<FiZap /> {t("canvas.triggers.title")}
							</h2>
							<p>{t("canvas.triggers.description", { graphId })}</p>
						</div>
					</div>
					<button
						type="button"
						className="modal-close scheduler-modal-close"
						onClick={onClose}
						aria-label={t("canvas.common.close")}
					>
						<FiX />
					</button>
				</header>

				<div className="scheduler-card" style={{ flexDirection: "row", flexWrap: "wrap", borderRadius: 0 }}>
					<button
						type="button"
						className="canvas-btn"
						onClick={() => newDraft("webhook")}
						disabled={Boolean(pendingCount)}
					>
						<FiPlus /> {t("canvas.triggers.new")}
					</button>
					<button
						type="button"
						className="canvas-btn"
						onClick={() => onRequest({ type: "canvas_trigger_list", requestId: randomUuid(), graphId })}
						disabled={Boolean(pendingCount)}
					>
						<FiRefreshCw /> {t("canvas.triggers.refresh")}
					</button>
				</div>

				{(error || notice) && (
					<p className={`set-hint ${error ? "canvas-trigger-error" : ""}`} role={error ? "alert" : "status"}>
						{error || notice}
					</p>
				)}

				<div
					className="canvas-trigger-content"
					style={{
						display: "grid",
						gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 340px), 1fr))",
						flex: 1,
						minHeight: 0,
					}}
				>
					<div
						className="canvas-trigger-list"
						style={{ minWidth: 0, maxWidth: "100%", minHeight: 0, overflow: "auto", overscrollBehavior: "contain" }}
					>
						{triggers.length === 0 ? (
							<div className="set-hint canvas-trigger-empty">
								<FiActivity />
								<p>{t("canvas.triggers.empty")}</p>
							</div>
						) : (
							triggers.map((trigger) => {
								const boundNode = bindableNodes.find((node) => String(node.config?.triggerId ?? "") === trigger.id);
								const selectedNode = bindingNodes[trigger.id] ?? boundNode?.id ?? "";
								return (
									<article
										key={trigger.id}
										ref={(element) => {
											if (element) rowRefs.current.set(trigger.id, element);
											else rowRefs.current.delete(trigger.id);
										}}
										className={`scheduler-item canvas-trigger-card ${focusTriggerId === trigger.id ? "is-focused" : ""}`}
										style={
											focusTriggerId === trigger.id
												? { borderColor: "var(--accent)", boxShadow: "0 0 0 2px var(--accent-soft)" }
												: undefined
										}
										tabIndex={-1}
									>
										<div className="scheduler-line1">
											<div
												className="scheduler-name"
												style={{
													display: "flex",
													alignItems: "center",
													gap: 6,
													whiteSpace: "normal",
													overflow: "visible",
												}}
											>
												<strong>{trigger.name}</strong>
												<span className="scheduler-badge">{kindLabel(trigger.kind)}</span>
												<span className={`scheduler-badge ${trigger.enabled ? "on" : ""}`}>
													{trigger.enabled ? t("schedulerEnabled") : t("schedulerDisabled")}
												</span>
											</div>
											<button
												type="button"
												className={`set-switch ${trigger.enabled ? "on" : ""}`}
												aria-label={trigger.enabled ? t("schedulerDisable") : t("schedulerEnable")}
												disabled={Boolean(pendingCount)}
												onClick={() =>
													request(
														{
															type: "canvas_trigger_toggle",
															requestId: randomUuid(),
															id: trigger.id,
															enabled: !trigger.enabled,
														},
														"toggle",
														trigger.id,
													)
												}
											>
												<span className="set-switch-knob" />
											</button>
										</div>
										<div className="scheduler-line2 canvas-trigger-path canvas-trigger-wrap" title={trigger.cwd}>
											{trigger.cwd}
										</div>
										{trigger.kind === "webhook" && trigger.hook?.configured && (
											<div className="scheduler-line2 canvas-trigger-endpoint canvas-trigger-wrap">
												<code>
													{trigger.hook.method} {appUrl(`/api/canvas/hooks/${encodeURIComponent(trigger.id)}`)}
												</code>
												<button
													type="button"
													className="canvas-btn small"
													disabled={Boolean(pendingCount)}
													onClick={() =>
														request(
															{ type: "canvas_trigger_regenerate_token", requestId: randomUuid(), id: trigger.id },
															"regenerate",
															trigger.id,
														)
													}
												>
													<FiRefreshCw /> {t("canvas.triggers.regenerate")}
												</button>
											</div>
										)}
										<div className="scheduler-line2 canvas-trigger-runtime canvas-trigger-wrap">
											<span>{t("canvas.triggers.fired", { count: trigger.runtime.fired })}</span>
											<span>{t("canvas.triggers.skipped", { count: trigger.runtime.skipped })}</span>
											<span>
												{t("canvas.triggers.lastCheck")}: {formatTime(trigger.runtime.lastCheckAt, locale)}
											</span>
											<span>
												{t("canvas.triggers.lastFire")}: {formatTime(trigger.runtime.lastFireAt, locale)}
											</span>
										</div>
										{trigger.runtime.lastError && (
											<p className="canvas-trigger-error canvas-trigger-wrap">{trigger.runtime.lastError}</p>
										)}
										<div className="scheduler-line2 canvas-trigger-bind">
											<label htmlFor={`trigger-bind-${trigger.id}`}>{t("canvas.triggers.boundNode")}</label>
											<select
												className="set-select"
												id={`trigger-bind-${trigger.id}`}
												style={{ flex: 1, minWidth: 0 }}
												value={selectedNode}
												onChange={(event) => setBindingNodes((prev) => ({ ...prev, [trigger.id]: event.target.value }))}
											>
												<option value="">{t("canvas.triggers.notBound")}</option>
												{bindableNodes.map((node) => (
													<option key={node.id} value={node.id}>
														{node.title}
													</option>
												))}
											</select>
											<button
												type="button"
												className="canvas-btn small"
												disabled={!selectedNode || Boolean(pendingCount)}
												onClick={() => onBind(trigger.id, selectedNode)}
											>
												<FiCheck /> {t("canvas.triggers.bind")}
											</button>
										</div>
										{trigger.runtime.history.length > 0 && (
											<details className="scheduler-history canvas-trigger-history">
												<summary>{t("canvas.triggers.history", { count: trigger.runtime.history.length })}</summary>
												<ul>
													{trigger.runtime.history.map((run, index) => (
														<li key={`${run.at}-${index}`} className="canvas-trigger-wrap">
															<span>{formatTime(run.at, locale)}</span>
															<span className={run.ok ? "is-on" : "is-off"}>
																{run.ok ? t("schedulerRunOk") : t("schedulerRunFail")}
															</span>
															<span>{Math.round(run.durationMs / 1000)}s</span>
															{run.runId && <span>{run.runId}</span>}
															{run.error && (
																<span className="canvas-trigger-error canvas-trigger-wrap">{run.error}</span>
															)}
														</li>
													))}
												</ul>
											</details>
										)}
										<div className="scheduler-actions canvas-trigger-actions">
											<button
												type="button"
												className="canvas-btn"
												disabled={Boolean(pendingCount)}
												onClick={() =>
													request(
														{ type: "canvas_trigger_run", requestId: randomUuid(), id: trigger.id },
														"run",
														trigger.id,
													)
												}
											>
												<FiPlay /> {t("schedulerRunNow")}
											</button>
											<button
												type="button"
												className="canvas-btn"
												disabled={Boolean(pendingCount)}
												onClick={() => setDraft(triggerDraftFromView(trigger))}
											>
												<FiEdit3 /> {t("edit")}
											</button>
											<button
												type="button"
												className="canvas-btn danger"
												disabled={Boolean(pendingCount)}
												onClick={() => {
													if (window.confirm(t("canvas.triggers.deleteConfirm", { name: trigger.name })))
														request(
															{ type: "canvas_trigger_delete", requestId: randomUuid(), id: trigger.id },
															"delete",
															trigger.id,
														);
												}}
											>
												<FiTrash2 /> {t("delete")}
											</button>
										</div>
									</article>
								);
							})
						)}
					</div>

					{draft && (
						<form
							className="scheduler-card canvas-trigger-editor"
							style={{
								borderLeft: "1px solid var(--border)",
								minWidth: 0,
								maxWidth: "100%",
								minHeight: 0,
								overflow: "auto",
								overscrollBehavior: "contain",
							}}
							onSubmit={(event) => {
								event.preventDefault();
								save();
							}}
						>
							<div className="scheduler-card-head canvas-trigger-editor-head">
								<h3>{draft.id ? `${t("edit")} · ${draft.name}` : t("schedulerNew")}</h3>
								<button
									type="button"
									className="canvas-toolbar-btn"
									onClick={() => setDraft(null)}
									aria-label={t("cancel")}
								>
									<FiX />
								</button>
							</div>
							<label className="scheduler-field">
								{t("canvas.triggers.kindLabel")}
								<select
									className="set-select"
									value={draft.kind}
									disabled={Boolean(draft.id)}
									onChange={(event) => setDraft({ ...draft, kind: event.target.value as CanvasTriggerKind })}
								>
									<option value="webhook">{kindLabel("webhook")}</option>
									<option value="watch">{kindLabel("watch")}</option>
									<option value="poll">{kindLabel("poll")}</option>
								</select>
							</label>
							<label className="scheduler-field">
								{t("name")}
								<input
									className="set-input"
									required
									maxLength={120}
									value={draft.name}
									onChange={(event) => setDraft({ ...draft, name: event.target.value })}
								/>
							</label>
							<label className="scheduler-field">
								{t("canvas.triggers.cwd")}
								<input
									className="set-input"
									required
									value={draft.cwd}
									onChange={(event) => setDraft({ ...draft, cwd: event.target.value })}
								/>
							</label>
							<p className="set-hint canvas-trigger-hint canvas-trigger-wrap">
								{t("canvas.triggers.absolutePathHint")}
							</p>
							<div className="canvas-trigger-form-grid">
								<label className="scheduler-field">
									{t("canvas.triggers.checkEverySec")}
									<input
										className="set-input"
										type="number"
										min={60}
										max={86400}
										required
										value={draft.checkEverySec}
										onChange={(event) => setDraft({ ...draft, checkEverySec: event.target.value })}
									/>
								</label>
								<label className="scheduler-field">
									{t("canvas.triggers.minGapMs")}
									<input
										className="set-input"
										type="number"
										min={0}
										max={3600000}
										required
										value={draft.minGapMs}
										onChange={(event) => setDraft({ ...draft, minGapMs: event.target.value })}
									/>
								</label>
							</div>
							<label className="scheduler-field">
								{t("canvas.triggers.coalesce")}
								<select
									className="set-select"
									value={draft.coalesce}
									onChange={(event) =>
										setDraft({ ...draft, coalesce: event.target.value as TriggerDraftForm["coalesce"] })
									}
								>
									<option value="queue">{t("canvas.triggers.coalesceQueue")}</option>
									<option value="drop">{t("canvas.triggers.coalesceDrop")}</option>
									<option value="latest">{t("canvas.triggers.coalesceLatest")}</option>
								</select>
							</label>
							<label
								className="scheduler-field canvas-trigger-check"
								style={{ flexDirection: "row", alignItems: "center" }}
							>
								<input
									className="set-input"
									type="checkbox"
									checked={draft.enabled}
									onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
								/>
								{t("schedulerEnabled")}
							</label>

							{draft.kind === "webhook" && (
								<>
									<div className="canvas-trigger-form-grid">
										<label className="scheduler-field">
											{t("canvas.triggers.method")}
											<select
												className="set-select"
												value={draft.hookMethod}
												onChange={(event) => setDraft({ ...draft, hookMethod: event.target.value as "GET" | "POST" })}
											>
												<option>POST</option>
												<option>GET</option>
											</select>
										</label>
										<label className="scheduler-field">
											{t("canvas.triggers.maxBodyBytes")}
											<input
												className="set-input"
												type="number"
												min={1024}
												max={65536}
												required
												value={draft.maxBodyBytes}
												onChange={(event) => setDraft({ ...draft, maxBodyBytes: event.target.value })}
											/>
										</label>
									</div>
									<p className="set-hint canvas-trigger-hint canvas-trigger-wrap">{t("canvas.triggers.webhookHint")}</p>
								</>
							)}
							{draft.kind === "watch" && (
								<>
									<label className="scheduler-field">
										{t("canvas.triggers.watchDir")}
										<input
											className="set-input"
											required
											value={draft.watchDir}
											onChange={(event) => setDraft({ ...draft, watchDir: event.target.value })}
										/>
									</label>
									<label className="scheduler-field">
										{t("canvas.triggers.pattern")}
										<input
											className="set-input"
											required
											value={draft.pattern}
											onChange={(event) => setDraft({ ...draft, pattern: event.target.value })}
										/>
									</label>
									<div className="canvas-trigger-form-grid">
										<label className="scheduler-field">
											{t("canvas.triggers.stableMs")}
											<input
												className="set-input"
												type="number"
												min={0}
												max={60000}
												required
												value={draft.stableMs}
												onChange={(event) => setDraft({ ...draft, stableMs: event.target.value })}
											/>
										</label>
										<label
											className="scheduler-field canvas-trigger-check"
											style={{ flexDirection: "row", alignItems: "center" }}
										>
											<input
												className="set-input"
												type="checkbox"
												checked={draft.recursive}
												onChange={(event) => setDraft({ ...draft, recursive: event.target.checked })}
											/>
											{t("canvas.triggers.recursive")}
										</label>
									</div>
									<label
										className="scheduler-field canvas-trigger-check"
										style={{ flexDirection: "row", alignItems: "center" }}
									>
										<input
											className="set-input"
											type="checkbox"
											checked={draft.contentHash}
											onChange={(event) => setDraft({ ...draft, contentHash: event.target.checked })}
										/>
										{t("canvas.triggers.contentHash")}
									</label>
									<p className="set-hint canvas-trigger-hint canvas-trigger-wrap">{t("canvas.triggers.watchHint")}</p>
								</>
							)}
							{draft.kind === "poll" && (
								<>
									<label className="scheduler-field">
										{t("canvas.triggers.probe")}
										<select
											className="set-select"
											value={draft.probe}
											onChange={(event) => setDraft({ ...draft, probe: event.target.value as CanvasTriggerProbe })}
										>
											<option value="http-status">{t("canvas.triggers.probeHttpStatus")}</option>
											<option value="http-json">{t("canvas.triggers.probeHttpJson")}</option>
											<option value="file-exists">{t("canvas.triggers.probeFileExists")}</option>
											<option value="file-size-gte">{t("canvas.triggers.probeFileSize")}</option>
										</select>
									</label>
									{draft.probe.startsWith("http-") ? (
										<label className="scheduler-field">
											{t("canvas.triggers.url")}
											<input
												className="set-input"
												type="url"
												required
												value={draft.url}
												onChange={(event) => setDraft({ ...draft, url: event.target.value })}
											/>
										</label>
									) : (
										<label className="scheduler-field">
											{t("canvas.triggers.filePath")}
											<input
												className="set-input"
												required
												value={draft.path}
												onChange={(event) => setDraft({ ...draft, path: event.target.value })}
											/>
										</label>
									)}
									{["http-json", "file-size-gte"].includes(draft.probe) && (
										<label className="scheduler-field">
											{t("canvas.triggers.expect")}
											<input
												className="set-input"
												required
												value={draft.expect}
												onChange={(event) => setDraft({ ...draft, expect: event.target.value })}
											/>
										</label>
									)}
									<p className="set-hint canvas-trigger-hint canvas-trigger-wrap">{t("canvas.triggers.pollHint")}</p>
								</>
							)}
							<div className="scheduler-foot-btns canvas-trigger-editor-actions">
								<button type="button" className="canvas-btn" onClick={() => setDraft(null)}>
									{t("cancel")}
								</button>
								<button
									type="submit"
									className="canvas-btn primary"
									disabled={!canSaveTriggerDraft(draft) || Boolean(pendingCount)}
								>
									<FiCheck /> {t("save")}
								</button>
							</div>
						</form>
					)}
				</div>

				{token && (
					<div
						className="scheduler-card canvas-trigger-token"
						style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap" }}
						role="status"
					>
						<div>
							<strong>{t("canvas.triggers.tokenTitle")}</strong>
							<p>{t("canvas.triggers.tokenOnce")}</p>
						</div>
						<code className="canvas-trigger-wrap">{token.value}</code>
						<button type="button" className="canvas-btn" onClick={() => void copy(token.value)}>
							<FiCopy /> {copied ? t("copied") : t("copy")}
						</button>
						<button type="button" className="canvas-toolbar-btn" onClick={() => setToken(null)} aria-label={t("close")}>
							<FiX />
						</button>
					</div>
				)}
			</section>
		</div>,
		document.body,
	);
}
