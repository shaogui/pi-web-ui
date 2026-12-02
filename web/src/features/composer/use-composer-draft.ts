import { useEffect, useRef, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import { appSend } from "../../app-globals";
import { getLastSessionSwitchTime } from "../../composer-bridge";
import { selectDraftToRestore, shouldPreserveDraftOnSwitch } from "../../composer-draft";

const DRAFT_TEXT_CAP = 20000;
const DRAFT_SAVE_DEBOUNCE_MS = 2000;

function readLocalDraft(key: string): { text: string; ts: number } | null {
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return null;
		const o = JSON.parse(raw) as { text?: unknown; ts?: unknown };
		if (typeof o.text !== "string" || !o.text || typeof o.ts !== "number") return null;
		return { text: o.text.slice(0, DRAFT_TEXT_CAP), ts: o.ts };
	} catch {
		return null;
	}
}

export interface UseComposerDraftOptions {
	sessionId?: string;
	conversationId?: string | null;
	sessionDraft?: { text: string; ts: number } | null;
	connected: boolean;
	ready: boolean;
	isTouch: boolean;
	messagesLength: number;
	hasGroupDevices: boolean;
	preserveDraftAcrossConversations: boolean;
	taRef: RefObject<HTMLTextAreaElement | null>;
	historyIndexRef: MutableRefObject<number>;
	setText: Dispatch<SetStateAction<string>>;
	clearMenu: () => void;
	refreshMenus: (value: string, cursor: number | null) => void;
	onGroupTextEdit?: (value: string) => void;
}

export function useComposerDraft({
	sessionId,
	conversationId,
	sessionDraft,
	connected,
	ready,
	isTouch,
	messagesLength,
	hasGroupDevices,
	preserveDraftAcrossConversations,
	taRef,
	historyIndexRef,
	setText,
	clearMenu,
	refreshMenus,
	onGroupTextEdit,
}: UseComposerDraftOptions) {
	const draftSessionKey = sessionId ? `${conversationId ?? ""}${sessionId}` : null;
	const draftLocalKey = draftSessionKey && sessionId ? `pi-web-ui:composer-draft:${sessionId}` : null;
	const textMirrorRef = useRef("");
	const lastEditTsRef = useRef(0);
	const touchedRef = useRef(false);
	const appliedDraftTsRef = useRef(0);
	const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const draftScopeRef = useRef<string | null>(null);
	const pendingCarryOverRef = useRef<{ text: string; userEditedAfterSwitch: boolean } | null>(null);
	const preserveAcrossRef = useRef(preserveDraftAcrossConversations);
	preserveAcrossRef.current = preserveDraftAcrossConversations;

	const persistComposerDraft = (sid: string, localKey: string, text: string, ts: number) => {
		const capped = text.slice(0, DRAFT_TEXT_CAP);
		try {
			if (capped.trim()) localStorage.setItem(localKey, JSON.stringify({ text: capped, ts }));
			else localStorage.removeItem(localKey);
		} catch {}
		if (!hasGroupDevices) appSend({ type: "draft_update", sessionId: sid, text: capped, ts });
	};

	const flushComposerDraft = () => {
		if (draftTimerRef.current) {
			clearTimeout(draftTimerRef.current);
			draftTimerRef.current = null;
		}
		if (!touchedRef.current || !draftSessionKey || !draftLocalKey || !sessionId || !connected) return;
		persistComposerDraft(sessionId, draftLocalKey, textMirrorRef.current, lastEditTsRef.current);
	};

	const noteComposerEdit = (value: string) => {
		onGroupTextEdit?.(value);
		textMirrorRef.current = value;
		touchedRef.current = true;
		lastEditTsRef.current = Date.now();
		if (draftLocalKey) {
			const capped = value.slice(0, DRAFT_TEXT_CAP);
			try {
				if (capped.trim())
					localStorage.setItem(draftLocalKey, JSON.stringify({ text: capped, ts: lastEditTsRef.current }));
				else localStorage.removeItem(draftLocalKey);
			} catch {}
		}
		if (draftSessionKey && sessionId && connected) {
			if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
			const sid = sessionId;
			const localKey = draftLocalKey;
			const ts = lastEditTsRef.current;
			const scope = draftSessionKey;
			draftTimerRef.current = setTimeout(() => {
				draftTimerRef.current = null;
				if (scope !== draftScopeRef.current || !localKey) return;
				persistComposerDraft(sid, localKey, textMirrorRef.current, ts);
			}, DRAFT_SAVE_DEBOUNCE_MS);
		}
	};

	const clearDraftAfterConsume = () => {
		if (draftLocalKey) {
			try {
				localStorage.removeItem(draftLocalKey);
			} catch {}
		}
		if (draftTimerRef.current) {
			clearTimeout(draftTimerRef.current);
			draftTimerRef.current = null;
		}
		touchedRef.current = false;
		appliedDraftTsRef.current = Date.now();
		textMirrorRef.current = "";
		lastEditTsRef.current = 0;
	};

	useEffect(() => {
		const scope = draftSessionKey;
		const sid = sessionId;
		const localKey = draftLocalKey;
		return () => {
			if (draftTimerRef.current) {
				clearTimeout(draftTimerRef.current);
				draftTimerRef.current = null;
			}
			const curText = textMirrorRef.current;
			if (touchedRef.current && curText.trim()) {
				if (scope && sid && localKey) {
					persistComposerDraft(sid, localKey, curText, lastEditTsRef.current);
				}
				const switchTime = getLastSessionSwitchTime();
				const userEditedAfterSwitch = scope === null || Boolean(switchTime > 0 && lastEditTsRef.current > switchTime);
				pendingCarryOverRef.current = { text: curText, userEditedAfterSwitch };
			} else {
				pendingCarryOverRef.current = null;
			}
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [draftSessionKey]);

	useEffect(() => {
		draftScopeRef.current = draftSessionKey;
		const carryInfo = pendingCarryOverRef.current;
		pendingCarryOverRef.current = null;
		const carryText = carryInfo?.text ?? null;
		const userEditedAfterSwitch = carryInfo?.userEditedAfterSwitch ?? false;

		const existingLocal = draftLocalKey ? readLocalDraft(draftLocalKey) : null;
		const hasExistingDraft = Boolean(
			(sessionDraft && sessionDraft.text?.trim() && sessionDraft.ts > 0) ||
			(existingLocal && existingLocal.text?.trim()),
		);

		const shouldPreserve = shouldPreserveDraftOnSwitch(
			carryText,
			userEditedAfterSwitch,
			messagesLength,
			hasExistingDraft,
			preserveAcrossRef.current,
		);

		if (shouldPreserve && carryText !== null && draftLocalKey && sessionId) {
			touchedRef.current = true;
			appliedDraftTsRef.current = Date.now();
			textMirrorRef.current = carryText;
			lastEditTsRef.current = appliedDraftTsRef.current;
			setText(carryText);
			if (!hasExistingDraft) {
				persistComposerDraft(sessionId, draftLocalKey, carryText, lastEditTsRef.current);
			}
		} else {
			touchedRef.current = false;
			appliedDraftTsRef.current = 0;
			textMirrorRef.current = "";
			lastEditTsRef.current = 0;
			setText("");
		}
		clearMenu();
		historyIndexRef.current = -1;
	}, [draftSessionKey]);

	const prevSessionKeyRef = useRef<string | null>(null);
	useEffect(() => {
		const isNewChat = messagesLength === 0;
		const sessionChanged = prevSessionKeyRef.current !== null && prevSessionKeyRef.current !== draftSessionKey;
		const isInitialNewChat = prevSessionKeyRef.current === null && isNewChat;
		prevSessionKeyRef.current = draftSessionKey;
		if (ready && !isTouch && (sessionChanged || isInitialNewChat)) {
			requestAnimationFrame(() => {
				taRef.current?.focus();
			});
		}
	}, [draftSessionKey, messagesLength, ready]);

	useEffect(() => {
		if (!draftSessionKey || !draftLocalKey) return;
		if (touchedRef.current) return;
		if (textMirrorRef.current !== "") return;
		const cappedServer =
			sessionDraft && sessionDraft.text
				? { text: sessionDraft.text.slice(0, DRAFT_TEXT_CAP), ts: sessionDraft.ts }
				: null;
		const best = selectDraftToRestore(cappedServer, readLocalDraft(draftLocalKey), appliedDraftTsRef.current);
		if (!best) return;
		appliedDraftTsRef.current = best.ts;
		textMirrorRef.current = best.text;
		lastEditTsRef.current = best.ts;
		setText(best.text);
		refreshMenus(best.text, null);
	});

	return {
		textMirrorRef,
		lastEditTsRef,
		touchedRef,
		flushComposerDraft,
		noteComposerEdit,
		clearDraftAfterConsume,
	};
}
