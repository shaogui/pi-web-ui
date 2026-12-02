import { Fragment, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
	FiCheckCircle,
	FiChevronDown,
	FiCode,
	FiCopy,
	FiEdit3,
	FiFileText,
	FiImage,
	FiRefreshCw,
	FiSquare,
	FiVolume2,
} from "react-icons/fi";
import { appSend } from "../../app-globals";
import { MessageActionButton } from "../../components/MessageActionTooltip";
import { contextMenuItems, openContextMenu } from "../../context-menu-state";
import { messageMarkdown, messagePlainText } from "../../copy-text";
import { openExportImage } from "../../export-image-state";
import { useT } from "../../i18n";
import { buildSessionDeepLink, parseSessionHash } from "../../session-url";
import {
	isSpeaking,
	isTtsAvailable,
	loadTtsSettings,
	onSpeakingChange,
	speak,
	speakingSourceId,
	stopSpeaking,
	stripMarkdownForSpeech,
} from "../../tts";
import type { UiMessage } from "../../types";
import { BUILTIN_UI_ITEMS, type UiSlotEntry } from "../../ui-slots";
import { copyTextToClipboard } from "../../use-copy-feedback";
import { useFloatingPanel } from "../../use-floating-panel";
import { roleLabel, slotIcon, truncateText } from "./message-helpers";

export interface UseMessageActionsOptions {
	message: UiMessage;
	streaming: boolean;
	readOnly: boolean;
	editing: boolean;
	canEdit: boolean;
	canDelete: boolean;
	canRollback: boolean;
	directReask: () => void;
	startEdit: () => void;
	rollbackEdit: () => void;
	deleteMessage: () => void;
	uiMessageActions?: UiSlotEntry[];
	uiContextMessage?: UiSlotEntry[];
	onUiAction?: (item: UiSlotEntry, value?: string) => void;
}

export function useMessageActions({
	message,
	streaming,
	readOnly,
	editing,
	canEdit,
	canDelete,
	canRollback,
	directReask,
	startEdit,
	rollbackEdit,
	deleteMessage,
	uiMessageActions,
	uiContextMessage,
	onUiAction,
}: UseMessageActionsOptions) {
	const t = useT();
	const [copyState, setCopyState] = useState<{ id: string; ok: boolean } | null>(null);
	const copyTimer = useRef(0);
	const wholeMarkdown = messageMarkdown(message.content);
	const canCopyWhole = (message.role === "assistant" || message.role === "user") && wholeMarkdown.length > 0;

	const doWholeCopy = async (id: string) => {
		try {
			let ok = false;
			if (id === "host:msg-copy-text") ok = await copyTextToClipboard(messagePlainText(message.content));
			else if (id === "host:msg-copy-markdown") ok = await copyTextToClipboard(wholeMarkdown);
			else {
				openExportImage(message.id);
				return;
			}
			window.clearTimeout(copyTimer.current);
			setCopyState({ id, ok });
			copyTimer.current = window.setTimeout(() => setCopyState(null), 1600);
		} catch {
			window.clearTimeout(copyTimer.current);
			setCopyState({ id, ok: false });
			copyTimer.current = window.setTimeout(() => setCopyState(null), 1600);
		}
	};

	const ctxLabel = truncateText(messagePlainText(message.content), 40) || roleLabel(message.role, t);

	const [_ttsSpeaking, setTtsSpeaking] = useState(isSpeaking());
	useEffect(() => onSpeakingChange(setTtsSpeaking), []);
	const canSpeak =
		message.role === "assistant" &&
		messagePlainText(message.content).trim().length > 0 &&
		!streaming &&
		isTtsAvailable();
	const speakActive = canSpeak && speakingSourceId() === message.id;
	const toggleSpeak = () => {
		if (speakActive) {
			stopSpeaking();
			return;
		}
		speak(
			stripMarkdownForSpeech(messagePlainText(message.content), 5000),
			{ ...loadTtsSettings(), enabled: true },
			message.id,
		);
	};

	const [copyDropdownOpen, setCopyDropdownOpen] = useState(false);
	const copyGroupRef = useRef<HTMLDivElement>(null);

	const copyPanel = useFloatingPanel({
		open: copyDropdownOpen,
		anchor: copyGroupRef,
		onClose: () => setCopyDropdownOpen(false),
	});

	const speakNode = (key: string): ReactNode =>
		canSpeak ? (
			<MessageActionButton
				key={key}
				type="button"
				className={`msg-action${speakActive ? " msg-action-speaking" : ""}`}
				title={speakActive ? t("stopSpeakingMsg") : t("speakMsg")}
				aria-label={speakActive ? t("stopSpeakingMsg") : t("speakMsg")}
				onClick={toggleSpeak}
			>
				{speakActive ? <FiSquare /> : <FiVolume2 />}{" "}
				<span className="msg-action-label">{speakActive ? t("stopSpeakingMsg") : t("speakMsg")}</span>
			</MessageActionButton>
		) : null;

	const msgCtxFallback = (): UiSlotEntry[] =>
		BUILTIN_UI_ITEMS.filter((b) => b.slot === "contextmenu.message").map((b) => ({
			id: b.id,
			slot: b.slot,
			source: "host" as const,
			label: t(b.labelKey as Parameters<typeof t>[0]),
			labelKey: b.labelKey,
			icon: b.icon,
			kind: b.kind,
			group: b.group,
			order: b.order ?? 100,
			align: b.align ?? "start",
			hidden: b.hidden ?? false,
			userOverrides: [],
			arrangedBy: [],
		}));

	const onMsgContextMenu = (e: MouseEvent<HTMLDivElement>) => {
		const el = e.target;
		if (el instanceof Element && el.closest("a, input, textarea, [contenteditable='true']")) return;
		const sel = window.getSelection?.();
		if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

		const rawEntries: UiSlotEntry[] =
			uiContextMessage && uiContextMessage.length > 0 ? uiContextMessage : msgCtxFallback();

		const entries = rawEntries.map((entry) => {
			if (entry.source !== "host") return readOnly ? { ...entry, hidden: true } : entry;
			switch (entry.id) {
				case "host:msg-ctx-copy-markdown":
				case "host:msg-ctx-copy-text":
					return canCopyWhole ? entry : { ...entry, hidden: true };
				case "host:msg-ctx-copy-image":
					return canCopyWhole ? entry : { ...entry, hidden: true };
				case "host:msg-ctx-copy-link": {
					const sid = parseSessionHash(window.location.hash)?.sessionId;
					return !readOnly && !streaming && Boolean(sid && message.id) ? entry : { ...entry, hidden: true };
				}
				case "host:msg-ctx-reask":
				case "host:msg-ctx-edit-reask":
					return canEdit ? entry : { ...entry, hidden: true };
				case "host:msg-ctx-rollback":
					return canRollback ? entry : { ...entry, hidden: true };
				case "host:msg-ctx-fork":
					return !readOnly && !streaming && !editing ? entry : { ...entry, hidden: true };
				case "host:msg-ctx-delete":
					return canDelete ? entry : { ...entry, hidden: true };
				case "host:msg-ctx-speak":
					if (!canSpeak) return { ...entry, hidden: true };
					return speakActive ? { ...entry, label: t("stopSpeakingMsg"), icon: "square" } : entry;
				default:
					return entry;
			}
		});

		if (contextMenuItems(entries).length === 0) return;

		e.preventDefault();
		openContextMenu({
			x: e.clientX,
			y: e.clientY,
			slot: "contextmenu.message",
			target: { id: message.id, kind: "message", label: ctxLabel },
			entries,
			onHostAction: (entry) => {
				switch (entry.id) {
					case "host:msg-ctx-copy-markdown":
						void doWholeCopy("host:msg-copy-markdown");
						return undefined;
					case "host:msg-ctx-copy-text":
						void doWholeCopy("host:msg-copy-text");
						return undefined;
					case "host:msg-ctx-copy-image":
						void doWholeCopy("host:msg-copy-image");
						return undefined;
					case "host:msg-ctx-copy-link": {
						const sid = parseSessionHash(window.location.hash)?.sessionId;
						if (sid && message.id) {
							const url = buildSessionDeepLink(window.location.href, {
								sessionId: sid,
								messageId: message.id,
							});
							void copyTextToClipboard(url);
						}
						return undefined;
					}
					case "host:msg-ctx-reask":
						directReask();
						return undefined;
					case "host:msg-ctx-edit-reask":
						startEdit();
						return undefined;
					case "host:msg-ctx-fork":
						appSend({ type: "fork_session", messageId: message.id, position: "at" });
						return undefined;
					case "host:msg-ctx-rollback":
						rollbackEdit();
						return undefined;
					case "host:msg-ctx-delete":
						deleteMessage();
						return undefined;
					case "host:msg-ctx-speak":
						toggleSpeak();
						return undefined;
					default:
						onUiAction?.(entry);
						return undefined;
				}
			},
		});
	};

	const renderCopyDropdown = (key: string, availableEntries?: UiSlotEntry[]): ReactNode => {
		if (!canCopyWhole) return null;
		const defs = [
			{ id: "host:msg-copy-markdown", label: t("copyMarkdown"), icon: <FiCode /> },
			{ id: "host:msg-copy-text", label: t("copyText"), icon: <FiFileText /> },
			{ id: "host:msg-copy-image", label: t("copyImage"), icon: <FiImage /> },
		] as const;
		const activeItems = defs.filter((d) => {
			if (!availableEntries) return true;
			const entry = availableEntries.find((e) => e.id === d.id);
			return !entry || entry.hidden !== true;
		});
		if (activeItems.length === 0) return null;

		const active = copyState !== null;
		const ok = copyState?.ok;
		const isFailed = active && !ok;

		return (
			<div key={key} ref={copyGroupRef} className={`msg-copy-group${copyDropdownOpen ? " has-open-dropdown" : ""}`}>
				<MessageActionButton
					type="button"
					className={`msg-action msg-copy-main-btn${ok ? " msg-copy-success" : ""}`}
					title={ok ? t("copied") : isFailed ? t("copyFailed") : t("copyMarkdown")}
					aria-label={t("copyMarkdown")}
					onClick={() => void doWholeCopy("host:msg-copy-markdown")}
				>
					{ok ? <FiCheckCircle /> : <FiCopy />}
					<span className="msg-action-label">{ok ? t("copied") : t("copy")}</span>
				</MessageActionButton>
				<MessageActionButton
					type="button"
					className={`msg-action msg-copy-caret-btn${copyDropdownOpen ? " active" : ""}`}
					title={t("moreCopyOptions")}
					aria-label={t("moreCopyOptions")}
					aria-expanded={copyDropdownOpen}
					onClick={(e) => {
						e.stopPropagation();
						setCopyDropdownOpen((prev) => !prev);
					}}
				>
					<FiChevronDown className={`msg-copy-caret-icon${copyDropdownOpen ? " open" : ""}`} />
				</MessageActionButton>
				{copyDropdownOpen &&
					createPortal(
						<div ref={copyPanel.panelRef} style={copyPanel.style} className="msg-copy-dropdown" role="menu">
							{activeItems.map((item) => (
								<MessageActionButton
									key={item.id}
									type="button"
									className="msg-copy-menu-item"
									title={item.label}
									role="menuitem"
									onClick={() => {
										setCopyDropdownOpen(false);
										void doWholeCopy(item.id);
									}}
								>
									{item.icon}
									<span>{item.label}</span>
								</MessageActionButton>
							))}
						</div>,
						document.body,
					)}
			</div>
		);
	};

	const renderActionsChildren = (): ReactNode[] | null => {
		if (!uiMessageActions) {
			const fallbackCopy = renderCopyDropdown("fb-copy");
			const speakFallback = speakNode("fb-speak");
			if (!canEdit && !fallbackCopy && !speakFallback) return null;
			const children: ReactNode[] = [];
			if (canEdit) {
				children.push(
					<Fragment key="fb-reask">
						<MessageActionButton
							type="button"
							className="msg-action"
							title={t("reaskDirectlyTip")}
							aria-label={t("reaskDirectly")}
							onClick={directReask}
						>
							<FiRefreshCw /> <span className="msg-action-label">{t("reaskDirectly")}</span>
						</MessageActionButton>
						<MessageActionButton
							type="button"
							className="msg-action"
							title={t("editReaskTip")}
							aria-label={t("editReask")}
							onClick={startEdit}
						>
							<FiEdit3 /> <span className="msg-action-label">{t("editReask")}</span>
						</MessageActionButton>
					</Fragment>,
				);
			}
			if (fallbackCopy) children.push(fallbackCopy);
			if (speakFallback) children.push(speakFallback);
			return children;
		}
		const nodes: ReactNode[] = [];
		let copyDropdownRendered = false;
		uiMessageActions.forEach((entry, i) => {
			if (!entry || entry.hidden === true) return;
			if (entry.id === "host:msg-copy") return;
			const key = `${entry.id}#${i}`;
			const label = entry.label || entry.id;
			if (
				entry.id === "host:msg-copy-text" ||
				entry.id === "host:msg-copy-markdown" ||
				entry.id === "host:msg-copy-image"
			) {
				if (!copyDropdownRendered) {
					copyDropdownRendered = true;
					const node = renderCopyDropdown("copy-dropdown", uiMessageActions);
					if (node) nodes.push(node);
				}
				return;
			}
			if (entry.id === "host:msg-speak") {
				const node = speakNode(key);
				if (node) nodes.push(node);
				return;
			}
			if (entry.id === "host:msg-delete") {
				if (!canDelete) return;
				nodes.push(
					<MessageActionButton
						key={key}
						type="button"
						className="msg-action"
						title={label}
						aria-label={label}
						onClick={deleteMessage}
					>
						{slotIcon(entry.icon)} <span className="msg-action-label">{label}</span>
					</MessageActionButton>,
				);
				return;
			}
			if (entry.id === "host:msg-reask") {
				if (!canEdit) return;
				nodes.push(
					<MessageActionButton
						key={key}
						type="button"
						className="msg-action"
						title={t("reaskDirectlyTip")}
						aria-label={label}
						onClick={directReask}
					>
						{slotIcon(entry.icon)} <span className="msg-action-label">{label}</span>
					</MessageActionButton>,
				);
				return;
			}
			if (entry.id === "host:msg-edit-reask") {
				if (!canEdit) return;
				nodes.push(
					<MessageActionButton
						key={key}
						type="button"
						className="msg-action"
						title={t("editReaskTip")}
						onClick={startEdit}
					>
						{slotIcon(entry.icon)} <span className="msg-action-label">{label}</span>
					</MessageActionButton>,
				);
				return;
			}
			if (entry.id === "host:msg-fork") {
				if (readOnly || streaming || editing) return;
				nodes.push(
					<MessageActionButton
						key={key}
						type="button"
						className="msg-action"
						title={t("forkSessionTip")}
						aria-label={label}
						onClick={() => appSend({ type: "fork_session", messageId: message.id, position: "at" })}
					>
						{slotIcon(entry.icon)} <span className="msg-action-label">{label}</span>
					</MessageActionButton>,
				);
				return;
			}
			if (entry.id === "host:msg-rollback") {
				if (!canRollback) return;
				nodes.push(
					<MessageActionButton
						key={key}
						type="button"
						className="msg-action"
						title={t("rollbackSessionTip")}
						aria-label={label}
						onClick={() => {
							rollbackEdit();
						}}
					>
						{slotIcon(entry.icon)} <span className="msg-action-label">{label}</span>
					</MessageActionButton>,
				);
				return;
			}
			if (readOnly) return;
			if (entry.kind === "divider") {
				nodes.push(<span key={key} className="msg-action-divider" aria-hidden="true" />);
				return;
			}
			if (entry.kind === "badge") {
				nodes.push(
					<span key={key} className="msg-action-badge" title={label}>
						{entry.badge ?? label}
					</span>,
				);
				return;
			}
			if (entry.kind === "select" && entry.options?.length) {
				nodes.push(
					<select
						key={key}
						className="msg-action msg-action-select"
						title={label}
						aria-label={label}
						value={
							entry.options.some((o) => o.value === entry.value) ? (entry.value as string) : entry.options[0]!.value
						}
						onChange={(e) => onUiAction?.(entry, e.target.value)}
					>
						{entry.options.map((o) => (
							<option key={o.value} value={o.value}>
								{o.label}
							</option>
						))}
					</select>,
				);
				return;
			}
			nodes.push(
				<MessageActionButton
					key={key}
					type="button"
					className="msg-action"
					title={label}
					aria-label={label}
					onClick={() => onUiAction?.(entry)}
				>
					{slotIcon(entry.icon)} <span className="msg-action-label">{label}</span>
					{entry.badge ? <span className="msg-action-count">{entry.badge}</span> : null}
				</MessageActionButton>,
			);
		});
		if (nodes.length === 0) return null;
		return nodes;
	};

	const renderMessageActions = () => {
		const children = renderActionsChildren();
		if (!children) return null;
		return <div className={`msg-actions${copyDropdownOpen ? " has-open-dropdown" : ""}`}>{children}</div>;
	};

	return {
		canCopyWhole,
		onMsgContextMenu,
		renderMessageActions,
	};
}
