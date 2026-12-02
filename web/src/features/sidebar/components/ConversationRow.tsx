import type { CSSProperties, Dispatch, MouseEvent, MutableRefObject, ReactNode, SetStateAction } from "react";
import { FiCheck, FiEdit2, FiMoreVertical, FiX } from "react-icons/fi";
import type { ConvRowItem } from "../../../conv-groups";
import { useT } from "../../../i18n";
import { nativeCliRowState } from "../../../native-cli";
import type { ConversationSummary, EngineId, SessionSummary } from "../../../types";
import type { UiSlotEntry } from "../../../ui-slots";
import { clearConversationUnread } from "../../../unread-conversations";
import { normalizeSessionPathKey } from "../../../use-chat";
import { categorizeTitle, formatModified, type SessionMenuTarget } from "../model";
import type { RowConv } from "../project-tree";
import { ConversationRowIndicator, EngineGlyph, RowMain, SubagentTreeBadge, subagentVerdictBadge } from "./RowWidgets";

export interface ConversationRowProps {
	item: ConvRowItem;
	projectPath?: string;
	currentCwd: string;
	sessions: SessionSummary[];
	projectSessions?: Record<string, SessionSummary[]>;
	conversations: ConversationSummary[];
	sharedConversationOwner?: string;
	activeConversationId: string;
	checkUnread: (keys: { id?: string; sessionId?: string; sessionFile?: string; path?: string }) => boolean;
	confirmTakeover: string | null;
	setConfirmTakeover: Dispatch<SetStateAction<string | null>>;
	confirmDel: string | null;
	setConfirmDel: Dispatch<SetStateAction<string | null>>;
	openSessionMenu: (e: MouseEvent, target: SessionMenuTarget) => void;
	showSessionMenu: (x: number, y: number, target: SessionMenuTarget) => void;
	sessionMenuAvailable: boolean;
	forceArmedRef: MutableRefObject<string | null>;
	panelSend: (
		msg:
			| { type: "switch_conversation"; id: string; engine?: EngineId }
			| { type: "open_shared_conversation"; owner: string; id: string; readOnly?: boolean }
			| { type: "take_over_conversation"; owner: string; id: string }
			| { type: "peek_elsewhere_question"; owner: string; id: string }
			| { type: "dismiss_conversation"; id: string; withFinishedSubagents?: boolean; force?: boolean; owner?: string },
	) => boolean;
	toggleSubagents: (id: string) => void;
	presetNames?: Record<string, string>;
	delButton: (
		key: string,
		title: string,
		confirmTitle: string,
		onConfirm: () => void,
		icon?: ReactNode,
		skipConfirm?: boolean,
	) => ReactNode;
	renameOverrides: Record<string, string>;
	renaming: string | null;
	setRenaming: Dispatch<SetStateAction<string | null>>;
	renameDraft: string;
	setRenameDraft: Dispatch<SetStateAction<string>>;
	commitRename: (key: string, msg: { type: "rename_conversation"; id: string }, id: string, prevTitle: string) => void;
	cancelRename: () => void;
	finishedSubagentCount: (list: ConversationSummary[], parentId: string) => number;
	countRunningSubagentDescendants: (list: ConversationSummary[], scopeId?: string) => number;
	countScopeSubagents: (list: ConversationSummary[], scopeId?: string) => number;
	renderInlineEntries: (entries: UiSlotEntry[] | undefined, cls: string) => ReactNode;
	runningRowEntries: UiSlotEntry[];
}

export function ConversationRow({
	item: { c, depth, hasKids, isCollapsed, descendantCount, hasStreaming, hasError, hasQuestion },
	projectPath,
	currentCwd,
	sessions,
	projectSessions,
	conversations,
	sharedConversationOwner,
	activeConversationId,
	checkUnread,
	confirmTakeover,
	setConfirmTakeover,
	confirmDel,
	setConfirmDel,
	openSessionMenu,
	showSessionMenu,
	sessionMenuAvailable,
	forceArmedRef,
	panelSend,
	toggleSubagents,
	presetNames,
	delButton,
	renameOverrides,
	renaming,
	setRenaming,
	renameDraft,
	setRenameDraft,
	commitRename,
	cancelRename,
	finishedSubagentCount,
	countRunningSubagentDescendants,
	countScopeSubagents,
	renderInlineEntries,
	runningRowEntries,
}: ConversationRowProps) {
	const t = useT();
	const convSessionKey = normalizeSessionPathKey(c.sessionFile || c.sessionId || c.id);
	const matchSess = projectPath
		? (
				projectSessions?.[normalizeSessionPathKey(projectPath)] ??
				(normalizeSessionPathKey(projectPath) === normalizeSessionPathKey(currentCwd) ? sessions : undefined)
			)?.find((s) => {
				if (c.sessionFile && normalizeSessionPathKey(s.path) === normalizeSessionPathKey(c.sessionFile)) return true;
				if (c.sessionId && s.sessionId && s.sessionId.trim().toLowerCase() === c.sessionId.trim().toLowerCase())
					return true;
				return false;
			})
		: undefined;
	const cliActivity = c.nativeCli?.status?.lastActivityAt ?? c.nativeCli?.status?.updatedAt;
	const convTime = Math.max(c.modified ?? 0, matchSess?.modified ?? 0, cliActivity ?? 0) || undefined;

	if ((c as RowConv).elsewhere) {
		const elseOwner = (c as RowConv).owner;
		const elseConvId = (c as RowConv).convId;
		const isPseudo = Boolean((c as RowConv).pseudo);
		const isOffline = Boolean((c as RowConv).ownerOffline) && !isPseudo;
		const isScheduler = Boolean(typeof elseOwner === "string" && elseOwner.startsWith("scheduler:"));
		const isShared = (c as RowConv).independent === false;
		const isSubagentRow = Boolean(c.isSubagent);
		const canOpenDirectly = Boolean(elseOwner && elseConvId) && (isShared || isScheduler || isSubagentRow);
		const canTakeover = Boolean(elseOwner && elseConvId) && !isScheduler && !isShared && !isSubagentRow;
		const canClick = canOpenDirectly || canTakeover;
		const active = sharedConversationOwner === elseOwner && activeConversationId === elseConvId;
		const isActuallyRunning = Boolean(c.isStreaming || hasStreaming || c.completionPending);
		const isUnread =
			!active &&
			!isActuallyRunning &&
			checkUnread({
				id: c.id,
				sessionId: c.sessionId,
				sessionFile: c.sessionFile,
			});
		const confirming = !isShared && !isScheduler && !isSubagentRow && confirmTakeover === c.id;
		const tooltip = isSubagentRow
			? `${t("subagentBadge")}\n${c.cwd}`
			: isShared
				? c.cwd
				: isScheduler
					? `${t("schedulerViewTip")}\n${c.cwd}`
					: confirming
						? t("takeoverConfirm")
						: isPseudo
							? `${t("lpOpenOnDesktopTip")}\n${c.cwd}`
							: `${t(isOffline ? "elsewhereOfflineTip" : "elsewhereTip")}\n${c.cwd}`;

		const { cleanTitle, categoryTag } = categorizeTitle(
			c.title,
			{ fork: Boolean(c.forkFrom || c.forked), scheduler: isScheduler },
			t,
		);

		return (
			<div
				className={`lp-row${depth > 0 ? " lp-sub" : ""}${hasKids ? " lp-has-kids" : ""}`}
				data-session-key={convSessionKey}
				style={depth > 0 ? ({ "--depth": Math.min(depth, 4) } as CSSProperties) : undefined}
				onMouseLeave={() => {
					setConfirmTakeover((k) => (k === c.id ? null : k));
					setConfirmDel((k) => (k === `else:${c.id}` ? null : k));
				}}
				onContextMenu={(e) =>
					openSessionMenu(e, {
						id: elseConvId ?? c.id,
						kind: "elsewhere",
						label: c.title,
						...(elseOwner ? { owner: elseOwner } : {}),
						...(isPseudo ? { pseudo: true } : {}),
					})
				}
			>
				<button
					type="button"
					className={`session-item lp-tree-session-item elsewhere-item${active ? " active" : ""}${canClick ? "" : " elsewhere-static"}${confirming ? " confirm" : ""}${isActuallyRunning ? " is-running" : ""}${isUnread ? " is-unread" : ""}`}
					title={tooltip}
					tabIndex={canClick ? 0 : -1}
					onClick={
						canClick
							? () => {
									if (canOpenDirectly) {
										panelSend({
											type: "open_shared_conversation",
											owner: elseOwner as string,
											id: elseConvId as string,
											...(isSubagentRow ? { readOnly: true } : {}),
										});
										return;
									}
									if (isPseudo) {
										panelSend({
											type: "take_over_conversation",
											owner: elseOwner as string,
											id: elseConvId as string,
										});
										return;
									}
									if (!confirming) {
										setConfirmTakeover(c.id);
										return;
									}
									setConfirmTakeover(null);
									panelSend({
										type: "take_over_conversation",
										owner: elseOwner as string,
										id: elseConvId as string,
									});
								}
							: undefined
					}
				>
					{active && <span className="conv-current-badge">{t("current")}</span>}
					<span className="conv-title-text" title={c.title}>
						{confirming ? t("takeoverConfirm") : cleanTitle}
					</span>

					<span className="conv-meta-zone">
						{hasKids && (
							<SubagentTreeBadge
								count={descendantCount}
								isCollapsed={isCollapsed}
								hasStreaming={hasStreaming}
								hasQuestion={hasQuestion}
								hasError={hasError}
								onToggle={() => toggleSubagents(c.id)}
							/>
						)}
						{c.pinned && (
							<span className="pin-badge" title={t("pinnedConversation")}>
								📌
							</span>
						)}
						{c.isEphemeral && (
							<span className="ephemeral-badge" title={t("newChatEphemeralTip")}>
								{t("newChatEphemeral")}
							</span>
						)}
						{categoryTag && <span className={`category-badge-pill ${categoryTag.key}`}>{categoryTag.label}</span>}
						{c.engine && c.engine !== "pi" && (
							<span className="category-badge-pill engine">{c.engine.toUpperCase()}</span>
						)}

						{isScheduler ? (
							<span className="category-badge-pill scheduler">{t("scheduledTaskBadge")}</span>
						) : !isShared ? (
							<span className="category-badge-pill elsewhere">
								{isPseudo ? t("elsewherePseudoBadge") : t("elsewhereBadge")}
							</span>
						) : null}

						{isOffline && (
							<span className="category-badge-pill elsewhere offline" title={t("elsewhereOfflineTip")}>
								{t("elsewhereOfflineBadge")}
							</span>
						)}

						{isSubagentRow && (
							<span className="category-badge-pill subagent" title={c.title}>
								{t("subagentBadge")}
							</span>
						)}

						{c.agentPreset && c.agentPreset !== "standard" && (
							<span className="category-badge-pill subagent" title={c.agentPreset}>
								{presetNames?.[c.agentPreset] ?? c.agentPreset}
							</span>
						)}

						{subagentVerdictBadge(c, t)}

						<ConversationRowIndicator time={convTime ? formatModified(convTime) : undefined}>
							{c.hasQuestion ? (
								<span
									className={`status-question-right${elseOwner && elseConvId && !isPseudo ? " clickable" : ""}`}
									style={elseOwner && elseConvId && !isPseudo ? { cursor: "pointer" } : undefined}
									title={t("takeoverHasQuestion")}
									onClick={
										elseOwner && elseConvId && !isPseudo
											? (e) => {
													e.stopPropagation();
													panelSend({
														type: "peek_elsewhere_question",
														owner: elseOwner as string,
														id: elseConvId as string,
													});
												}
											: undefined
									}
								>
									?
								</span>
							) : isActuallyRunning ? (
								<div className="status-spinner-right" title={t("streaming")} />
							) : c.error ? (
								<span className="status-error-right" title={c.error}>
									!
								</span>
							) : isUnread ? (
								<span className="status-unread-right" title={t("completedUnreadTooltip")}>
									<FiCheck size={13} strokeWidth={3} aria-hidden="true" />
								</span>
							) : null}
						</ConversationRowIndicator>
					</span>
				</button>
				{sessionMenuAvailable && confirmDel !== `else:${c.id}` && (
					<button
						type="button"
						className="lp-del lp-elsewhere-act"
						style={{ right: 32 }}
						title={t("elsewhereActions")}
						onClick={(e) => {
							e.stopPropagation();
							forceArmedRef.current = null;
							const r = e.currentTarget.getBoundingClientRect();
							showSessionMenu(r.left, r.bottom + 4, {
								id: elseConvId ?? c.id,
								kind: "elsewhere",
								label: c.title,
								...(elseOwner ? { owner: elseOwner } : {}),
								...(isPseudo ? { pseudo: true } : {}),
							});
						}}
					>
						<FiMoreVertical />
					</button>
				)}
				{delButton(
					`else:${c.id}`,
					t("dismissConversation"),
					t("dismissConversationConfirm"),
					() =>
						panelSend({
							type: "dismiss_conversation",
							id: (elseConvId ?? c.id) as string,
							force: true,
							...(elseOwner ? { owner: elseOwner } : {}),
						}),
					<FiX />,
				)}
			</div>
		);
	}

	const active = !sharedConversationOwner && activeConversationId === c.id;
	const isCli = Boolean(c.nativeCli);
	const cliPhase = c.nativeCli?.status?.phase;
	const cliState = isCli ? nativeCliRowState(c.nativeCli, c.error) : undefined;
	const isCliRunning = cliState === "busy";
	const isCliWaiting = cliState === "waiting";
	const isCliExited = cliState === "ended";
	const isActuallyRunning = Boolean(c.isStreaming || hasStreaming || c.completionPending || isCliRunning);
	const isUnread =
		!active &&
		!isActuallyRunning &&
		checkUnread({
			id: c.id,
			sessionId: c.sessionId,
			sessionFile: c.sessionFile,
		});
	const convKey = `conv:${c.id}`;
	const isArmed = confirmDel === convKey;

	const { cleanTitle, categoryTag } = categorizeTitle(
		renameOverrides[c.id] ?? c.title,
		{
			fork: Boolean(c.forkFrom || c.forked || matchSess?.parentSessionPath),
			scheduler: Boolean((c as RowConv).elsewhere && (c as RowConv).owner?.startsWith("scheduler:")),
		},
		t,
	);

	return (
		<div
			className={`lp-row${depth > 0 ? " lp-sub" : ""}${hasKids ? " lp-has-kids" : ""}`}
			data-session-key={convSessionKey}
			style={depth > 0 ? ({ "--depth": Math.min(depth, 4) } as CSSProperties) : undefined}
			onMouseLeave={() => setConfirmDel((k) => (k === convKey ? null : k))}
			onContextMenu={(e) => openSessionMenu(e, { id: c.id, kind: "running", label: c.title })}
		>
			<RowMain
				editing={renaming === `conv:${c.id}`}
				className={`session-item lp-tree-session-item ${active ? "active" : ""}${isActuallyRunning ? " is-running" : ""}${isUnread ? " is-unread" : ""}`}
				title={`${c.title}${projectPath ? "" : ` — ${c.cwd}`}`}
				aria-current={active ? "true" : undefined}
				data-lp-nav=""
				onClick={() => {
					clearConversationUnread(c.id);
					if (c.sessionId) clearConversationUnread(c.sessionId);
					if (c.sessionFile) clearConversationUnread(c.sessionFile);
					if (!active)
						panelSend({
							type: "switch_conversation",
							id: c.id,
							...(c.engine ? { engine: c.engine } : {}),
						});
				}}
			>
				<div className="conv-main-col">
					<div className="conv-title-row">
						{c.nativeCli ? (
							<EngineGlyph
								engine={c.nativeCli.config?.preset ?? c.engine}
								className={`native-cli-conversation-icon${isCliRunning ? " is-running" : isCliWaiting ? " is-waiting" : isCliExited ? " is-exited" : ""}`}
								title={
									cliPhase
										? `${t("nativeCli")} (${t(`nativeCliSession.${cliPhase === "waiting_input" ? "waitingInput" : cliPhase === "waiting_approval" ? "waitingApproval" : cliPhase}`) || cliPhase})`
										: t("nativeCli")
								}
								ariaLabel={t("nativeCli")}
							/>
						) : (
							<EngineGlyph engine={c.engine} />
						)}
						{active && <span className="conv-current-badge">{t("current")}</span>}
						{renaming === `conv:${c.id}` ? (
							<input
								autoFocus
								className="session-rename-input"
								value={renameDraft}
								placeholder={t("renameSessionPlaceholder")}
								onClick={(e) => e.stopPropagation()}
								onChange={(e) => setRenameDraft(e.target.value)}
								onKeyDown={(e) => {
									e.stopPropagation();
									if (e.key === "Enter" && !e.nativeEvent.isComposing) {
										commitRename(`conv:${c.id}`, { type: "rename_conversation", id: c.id }, c.id, c.title);
									} else if (e.key === "Escape") {
										cancelRename();
									}
								}}
								onBlur={() => commitRename(`conv:${c.id}`, { type: "rename_conversation", id: c.id }, c.id, c.title)}
							/>
						) : (
							<span className="conv-title-text" title={c.title}>
								{cleanTitle}
							</span>
						)}
						{c.nativeCli && <span className="lp-cli-badge">CLI</span>}

						<span className="conv-meta-zone">
							{hasKids && (
								<SubagentTreeBadge
									count={descendantCount}
									isCollapsed={isCollapsed}
									hasStreaming={hasStreaming}
									hasQuestion={hasQuestion}
									hasError={hasError}
									onToggle={() => toggleSubagents(c.id)}
								/>
							)}
							<ConversationRowIndicator time={convTime ? formatModified(convTime) : undefined}>
								{hasQuestion || c.hasQuestion || isCliWaiting ? (
									<span
										className="status-question-right"
										title={
											cliPhase === "waiting_approval"
												? t("nativeCliSession.waitingApproval")
												: t("nativeCliSession.waitingInput") || t("waitingQuestionBadge")
										}
									>
										?
									</span>
								) : isActuallyRunning ? (
									<div className="status-spinner-right" title={t("streaming")} />
								) : c.error || cliPhase === "error" ? (
									<span
										className="status-error-right"
										title={c.error || c.nativeCli?.status?.error || t("nativeCliSession.error")}
									>
										!
									</span>
								) : isUnread ? (
									<span className="status-unread-right" title={t("completedUnreadTooltip")}>
										<FiCheck size={13} strokeWidth={3} aria-hidden="true" />
									</span>
								) : null}
							</ConversationRowIndicator>
						</span>
					</div>
					{(() => {
						const verdict = subagentVerdictBadge(c, t);
						const hasTags =
							c.pinned ||
							c.isEphemeral ||
							categoryTag ||
							(c.agentPreset && c.agentPreset !== "standard") ||
							Boolean(verdict);
						if (!hasTags) return null;
						return (
							<div className="conv-tags-row">
								{c.pinned && (
									<span className="pin-badge" title={t("pinnedConversation")}>
										📌
									</span>
								)}
								{c.isEphemeral && (
									<span className="ephemeral-badge" title={t("newChatEphemeralTip")}>
										{t("newChatEphemeral")}
									</span>
								)}
								{categoryTag && <span className={`category-badge-pill ${categoryTag.key}`}>{categoryTag.label}</span>}
								{c.agentPreset && c.agentPreset !== "standard" && (
									<span className="category-badge-pill subagent" title={c.agentPreset}>
										{presetNames?.[c.agentPreset] ?? c.agentPreset}
									</span>
								)}
								{verdict}
							</div>
						);
					})()}
				</div>
			</RowMain>
			{!isArmed && (
				<button
					type="button"
					className="lp-del lp-rename"
					title={t("renameSession")}
					onClick={(e) => {
						e.stopPropagation();
						setConfirmDel(null);
						setRenameDraft(c.title);
						setRenaming(convKey);
					}}
				>
					<FiEdit2 />
				</button>
			)}
			{(() => {
				const key = convKey;
				const armed = isArmed;
				const nFinished = finishedSubagentCount(conversations, c.id);
				const nRunning = countRunningSubagentDescendants(conversations, c.id);
				const nAll = countScopeSubagents(conversations, c.id);
				if (nAll === 0 && !c.isStreaming) {
					if (c.hasUserTerminals) {
						return delButton(
							key,
							t("dismissConversation"),
							t("dismissTerminalsConfirm"),
							() => panelSend({ type: "dismiss_conversation", id: c.id, force: true }),
							<FiX />,
						);
					}
					return delButton(
						key,
						t("dismissConversation"),
						t("dismissConversationConfirm"),
						() => panelSend({ type: "dismiss_conversation", id: c.id }),
						<FiX />,
						!c.nativeCli,
					);
				}
				if (nAll === 0) {
					return delButton(
						key,
						t("dismissConversation"),
						t("dismissStreamingConfirm"),
						() => panelSend({ type: "dismiss_conversation", id: c.id, force: true }),
						<FiX />,
					);
				}
				if (!armed) {
					return (
						<button
							type="button"
							className="lp-del"
							title={t("dismissConversation")}
							onClick={(e) => {
								e.stopPropagation();
								setConfirmDel(key);
							}}
						>
							<FiX />
						</button>
					);
				}
				return (
					<span className="lp-del-group">
						<button
							type="button"
							className="lp-del-opt danger"
							title={t("forceDismissTitle", { n: nAll, m: nRunning })}
							onClick={(e) => {
								e.stopPropagation();
								setConfirmDel(null);
								panelSend({ type: "dismiss_conversation", id: c.id, force: true });
							}}
						>
							{t("dismissForceAll")}
						</button>
						<button
							type="button"
							className="lp-del confirm"
							title={
								nRunning > 0
									? nFinished > 0
										? t("dismissFinishedSubagentsScoped", { n: nFinished })
										: t("dismissConversationConfirm")
									: t("dismissConversationConfirm")
							}
							onClick={(e) => {
								e.stopPropagation();
								setConfirmDel(null);
								panelSend({ type: "dismiss_conversation", id: c.id, withFinishedSubagents: true });
							}}
						>
							<FiCheck />
						</button>
					</span>
				);
			})()}
			{renderInlineEntries(runningRowEntries, "lp-slot-sessions")}
		</div>
	);
}
