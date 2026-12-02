import { useCallback, useRef, type Dispatch, type MouseEvent, type SetStateAction } from "react";
import { composeToComposer } from "../../../composer-bridge";
import { contextMenuItems, openContextMenu, type ContextMenuRequest } from "../../../context-menu-state";
import { useT } from "../../../i18n";
import { openQuickAsk, type QuickAskReferenceSource } from "../../../quick-ask";
import { buildSessionDeepLink, extractSessionIdFromPath } from "../../../session-url";
import type { ConversationSummary, ElsewhereRunning, SessionSummary } from "../../../types";
import type { UiSlotEntry } from "../../../ui-slots";
import { isEditableTarget, type SessionMenuTarget } from "../model";

/** 管理左栏会话/历史/跨端行的右键菜单、二次确认强制关闭、置顶/持久化/重命名与内嵌 UI 插槽条目渲染。 */
export function useSessionMenu({
	uiContextSession,
	quickAskReferenceMenus,
	conversations,
	sessions,
	elsewhere,
	finishedSubagentCount,
	conversationRefCapability,
	panelSend,
	setConfirmDel,
	setRenameDraft,
	setRenaming,
	onUiAction,
}: {
	uiContextSession?: UiSlotEntry[];
	quickAskReferenceMenus: boolean;
	conversations: ConversationSummary[];
	sessions: SessionSummary[];
	elsewhere: ElsewhereRunning[];
	finishedSubagentCount: (list: ConversationSummary[], scopeId?: string) => number;
	conversationRefCapability: boolean;
	panelSend: (
		msg:
			| { type: "take_over_conversation"; owner: string; id: string }
			| { type: "dismiss_finished_subagents"; parentId?: string }
			| { type: "dismiss_conversation"; id: string; withFinishedSubagents?: boolean; force?: boolean; owner?: string }
			| { type: "persist_conversation"; id: string }
			| { type: "pin_session"; path: string; pinned: boolean }
			| { type: "pin_conversation"; id: string; pinned: boolean },
	) => boolean;
	setConfirmDel: Dispatch<SetStateAction<string | null>>;
	setRenameDraft: Dispatch<SetStateAction<string>>;
	setRenaming: Dispatch<SetStateAction<string | null>>;
	onUiAction?: (item: UiSlotEntry, value?: string, target?: { id: string; kind?: string; label?: string }) => void;
}) {
	const t = useT();
	const sessionMenuRef = useRef<{ x: number; y: number; target: SessionMenuTarget } | null>(null);
	const forceArmedRef = useRef<string | null>(null);
	const hostActionRef = useRef<(entry: UiSlotEntry, target: ContextMenuRequest["target"]) => void | boolean>(() => {});

	const sessionMenuAvailable =
		contextMenuItems(
			(uiContextSession ?? []).filter((entry) => quickAskReferenceMenus || entry.id !== "host:conv-quick-ask"),
		).length > 0;

	const showSessionMenu = useCallback(
		(x: number, y: number, target: SessionMenuTarget) => {
			sessionMenuRef.current = { x, y, target };
			const scopeId = target.kind === "running" ? target.id : undefined;
			const isElsewhere = target.kind === "elsewhere";
			const takeId = scopeId ?? (isElsewhere ? target.id || undefined : undefined);
			const reference: QuickAskReferenceSource | undefined = scopeId
				? { kind: "conversation", conversationId: scopeId }
				: target.kind === "history" && target.id
					? { kind: "conversation", sessionFile: target.id }
					: isElsewhere &&
						  takeId &&
						  target.owner &&
						  elsewhere.some((w) => w.owner === target.owner && w.convId === takeId)
						? { kind: "conversation", conversationId: takeId, owner: target.owner }
						: undefined;
			const armedTarget = scopeId ?? (isElsewhere ? takeId : undefined);
			const nFinished = finishedSubagentCount(conversations, scopeId);
			const label =
				nFinished === 0
					? t("noFinishedSubagents")
					: scopeId
						? t("dismissFinishedSubagentsScoped", { n: nFinished })
						: t("dismissFinishedSubagents", { n: nFinished });
			const armed = Boolean(armedTarget) && forceArmedRef.current === armedTarget;
			const entries = (uiContextSession ?? []).map((entry) => {
				if (entry.source !== "host") return entry;
				if (entry.id === "host:conv-quick-ask")
					return quickAskReferenceMenus && reference ? entry : { ...entry, hidden: true };
				if (entry.id === "host:conv-rename")
					return target.kind === "running" || target.kind === "history" ? entry : { ...entry, hidden: true };
				if (entry.id === "host:conv-takeover") {
					const isScheduler = Boolean(target.pseudo && target.owner?.startsWith("scheduler:"));
					const isShared = elsewhere.some(
						(w) => w.owner === target.owner && w.convId === takeId && w.independent === false,
					);
					return isElsewhere && takeId && target.owner && !isScheduler && !isShared
						? entry
						: { ...entry, hidden: true };
				}
				if (isElsewhere && entry.id === "host:conv-dismiss-subagents") return { ...entry, hidden: true };
				if (entry.id === "host:conv-dismiss-subagents")
					return { ...entry, label, ...(nFinished === 0 ? { when: [...(entry.when ?? []), "disabled"] } : {}) };
				if (entry.id === "host:conv-force-dismiss")
					return armedTarget
						? { ...entry, ...(armed ? { label: t("forceDismissConfirm") } : {}) }
						: { ...entry, hidden: true };
				if (entry.id === "host:conv-pin") {
					if (target.kind === "history") {
						const isPinned = target.pinned ?? sessions.find((s) => s.path === target.id)?.pinned;
						return isPinned ? { ...entry, label: t("unpinConversation") } : entry;
					}
					if (!scopeId) return { ...entry, hidden: true };
					const pinTarget = conversations.find((c) => c.id === scopeId);
					if (!pinTarget || pinTarget.isSubagent) return { ...entry, hidden: true };
					return pinTarget.pinned ? { ...entry, label: t("unpinConversation") } : entry;
				}
				if (entry.id === "host:conv-persist") {
					if (!scopeId) return { ...entry, hidden: true };
					const targetConv = conversations.find((c) => c.id === scopeId);
					const canPersist = Boolean(targetConv && (targetConv.isSubagent || !targetConv.sessionFile));
					if (!canPersist) return { ...entry, hidden: true };
					return targetConv?.isEphemeral ? { ...entry, label: t("saveEphemeral") } : entry;
				}
				if (entry.id === "host:conv-copy-id") return takeId ? entry : { ...entry, hidden: true };
				if (entry.id === "host:conv-copy-path") {
					if (target.kind === "history") return entry;
					if (!scopeId) return { ...entry, hidden: true };
					const hasFile = conversations.some((c) => c.id === scopeId && c.sessionFile);
					return hasFile ? entry : { ...entry, when: [...(entry.when ?? []), "disabled"] };
				}
				if (entry.id === "host:conv-copy-link") {
					if (target.kind === "history") {
						const sess = sessions.find((s) => s.path === target.id);
						const sid = sess?.sessionId || extractSessionIdFromPath(target.id);
						return sid ? entry : { ...entry, hidden: true };
					}
					if (!scopeId) return { ...entry, hidden: true };
					const conv = conversations.find((c) => c.id === scopeId);
					const sid = conv?.sessionId || extractSessionIdFromPath(conv?.sessionFile);
					return sid ? entry : { ...entry, when: [...(entry.when ?? []), "disabled"] };
				}
				if (entry.id === "host:conv-quote")
					return conversationRefCapability && (takeId || target.kind === "history")
						? entry
						: { ...entry, hidden: true };
				return entry;
			});
			if (contextMenuItems(entries).length === 0) return false;
			openContextMenu({
				x,
				y,
				slot: "contextmenu.session",
				target,
				entries,
				onHostAction: (entry, tgt) => {
					if (entry.id === "host:conv-quick-ask") {
						if (reference) openQuickAsk({ reference });
						return;
					}
					return hostActionRef.current(entry, tgt);
				},
			});
			return true;
		},
		[
			uiContextSession,
			quickAskReferenceMenus,
			conversations,
			sessions,
			elsewhere,
			finishedSubagentCount,
			t,
			conversationRefCapability,
		],
	);

	const dispatchHostSessionEntry = useCallback(
		(entry: UiSlotEntry, target: ContextMenuRequest["target"]): void | boolean => {
			const scopeId = target.kind === "running" ? target.id : undefined;
			const takeId = scopeId ?? (target.kind === "elsewhere" ? target.id || undefined : undefined);
			if (entry.id === "host:conv-takeover") {
				if (target.kind === "elsewhere" && takeId && target.owner) {
					panelSend({ type: "take_over_conversation", owner: target.owner, id: takeId });
				}
				return;
			}
			if (entry.id === "host:conv-dismiss-subagents") {
				if (scopeId) panelSend({ type: "dismiss_finished_subagents", parentId: scopeId });
				else panelSend({ type: "dismiss_finished_subagents" });
				return;
			}
			if (entry.id === "host:conv-force-dismiss") {
				const last = sessionMenuRef.current;
				const targetId = scopeId ?? (target.kind === "elsewhere" ? takeId : undefined);
				if (!targetId || !last) return;
				if (forceArmedRef.current !== targetId) {
					forceArmedRef.current = targetId;
					showSessionMenu(last.x, last.y, last.target);
					return true;
				}
				forceArmedRef.current = null;
				panelSend({
					type: "dismiss_conversation",
					id: targetId,
					force: true,
					...(target.kind === "elsewhere" && target.owner ? { owner: target.owner } : {}),
				});
				return;
			}
			if (entry.id === "host:conv-persist") {
				if (scopeId) panelSend({ type: "persist_conversation", id: scopeId });
				return;
			}
			if (entry.id === "host:conv-pin") {
				if (target.kind === "history") {
					const pinned = sessionMenuRef.current?.target.pinned ?? sessions.find((s) => s.path === target.id)?.pinned;
					panelSend({ type: "pin_session", path: target.id, pinned: !pinned });
					return;
				}
				if (scopeId) {
					const cur = conversations.find((c) => c.id === scopeId);
					panelSend({ type: "pin_conversation", id: scopeId, pinned: !cur?.pinned });
				}
				return;
			}
			if (entry.id === "host:conv-copy-id" && takeId) {
				void navigator.clipboard?.writeText(takeId).catch(() => {});
				return;
			}
			if (entry.id === "host:conv-copy-path") {
				const text =
					target.kind === "history"
						? target.id
						: (scopeId && conversations.find((c) => c.id === scopeId)?.sessionFile) || undefined;
				if (text) void navigator.clipboard?.writeText(text).catch(() => {});
				return;
			}
			if (entry.id === "host:conv-copy-link") {
				const sid =
					target.kind === "history"
						? sessions.find((s) => s.path === target.id)?.sessionId || extractSessionIdFromPath(target.id)
						: scopeId
							? conversations.find((c) => c.id === scopeId)?.sessionId ||
								extractSessionIdFromPath(conversations.find((c) => c.id === scopeId)?.sessionFile)
							: null;
				if (sid) {
					const url = buildSessionDeepLink(window.location.href, { sessionId: sid });
					void navigator.clipboard?.writeText(url).catch(() => {});
				}
				return;
			}
			if (entry.id === "host:conv-quote") {
				if (target.kind === "history" && target.id) {
					composeToComposer({
						attachments: [
							{
								path: "",
								key: `conv||${target.id}`,
								name: target.label || target.id,
								mode: "conversation",
								sessionPath: target.id,
							},
						],
					});
				} else if (takeId) {
					composeToComposer({
						attachments: [
							{
								path: "",
								key: `conv|${takeId}|`,
								name: target.label || takeId,
								mode: "conversation",
								conversationId: takeId,
							},
						],
					});
				}
				return;
			}
			if (entry.id === "host:conv-rename") {
				setConfirmDel(null);
				if (scopeId) {
					const conv = conversations.find((c) => c.id === scopeId);
					setRenameDraft(conv?.title ?? target.label ?? "");
					setRenaming(`conv:${scopeId}`);
				} else if (target.kind === "history" && target.id) {
					const sess = sessions.find((s) => s.path === target.id);
					setRenameDraft(sess?.name ?? target.label ?? "");
					setRenaming(target.id);
				}
				return;
			}
		},
		[panelSend, showSessionMenu, conversations, sessions, setConfirmDel, setRenameDraft, setRenaming],
	);
	hostActionRef.current = dispatchHostSessionEntry;

	const renderInlineEntries = (
		rows: UiSlotEntry[] | undefined,
		wrapClass: string,
		target?: { id: string; kind?: string; label?: string },
	) => {
		if (!rows || rows.length === 0) return null;
		return (
			<span className={wrapClass}>
				{rows.map((entry, i) => {
					const key = `${entry.id}#${i}`;
					const label = entry.label || entry.id;
					const tip = entry.hint || label;
					if (entry.kind === "divider") return <span key={key} className="lp-slot-divider" aria-hidden="true" />;
					if (entry.kind === "badge")
						return (
							<span key={key} className="lp-slot-badge" title={tip}>
								{entry.badge ?? label}
							</span>
						);
					if (entry.kind === "select" && entry.options?.length)
						return (
							<select
								key={key}
								className="lp-slot-select"
								title={tip}
								aria-label={label}
								value={
									entry.options.some((o) => o.value === entry.value) ? (entry.value as string) : entry.options[0]!.value
								}
								onClick={(e) => e.stopPropagation()}
								onChange={(e) => {
									e.stopPropagation();
									onUiAction?.(entry, e.target.value);
								}}
							>
								{entry.options.map((o) => (
									<option key={o.value} value={o.value}>
										{o.label}
									</option>
								))}
							</select>
						);
					return (
						<button
							key={key}
							type="button"
							className="lp-slot-btn"
							title={tip}
							aria-label={label}
							onClick={(e) => {
								e.stopPropagation();
								if (target) onUiAction?.(entry, undefined, target);
								else onUiAction?.(entry);
							}}
						>
							{entry.icon ? <span aria-hidden>{entry.icon}</span> : <span>{label}</span>}
						</button>
					);
				})}
			</span>
		);
	};

	const openSessionMenu = useCallback(
		(e: MouseEvent, target: SessionMenuTarget) => {
			if (isEditableTarget(e.target)) return;
			if (!sessionMenuAvailable) return;
			forceArmedRef.current = null;
			if (!showSessionMenu(e.clientX, e.clientY, target)) return;
			e.preventDefault();
			e.stopPropagation();
		},
		[sessionMenuAvailable, showSessionMenu],
	);

	return {
		forceArmedRef,
		sessionMenuAvailable,
		showSessionMenu,
		renderInlineEntries,
		openSessionMenu,
	};
}
