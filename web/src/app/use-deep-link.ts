import { useEffect, useRef, useState } from "react";
import type { ViewName } from "../components/BarItem";
import {
	consumeMobileNotificationTarget,
	hasPendingMobileNotificationTarget,
	isMobileRuntime,
	MOBILE_NOTIFICATION_OPEN,
	mobileNotificationRequest,
	type MobileNotificationTarget,
} from "../mobile-runtime";
import { subscribeNotificationClicks } from "../notify";
import { formatSessionHash, parseSessionHash } from "../session-url";
import type { ClientMessage } from "../types";
import { getClientId, type Notice } from "../use-chat";

/** 管理 URL hash 深链、通知点击跳转与移动端原生通知跳转。 */
export function useDeepLink({
	ready,
	activeSessionId,
	notices,
	send,
	pushNotice,
	setView,
	setActiveGroupId,
}: {
	ready: boolean;
	activeSessionId: string;
	notices: Notice[];
	send: (msg: ClientMessage) => boolean;
	pushNotice: (level: Notice["level"], text: string) => void;
	setView: (v: ViewName) => void;
	setActiveGroupId: (id: string | null) => void;
}) {
	const [urlJump, setUrlJump] = useState<{ sessionId: string; messageId: string } | null>(null);
	const pendingHashSessionRef = useRef<string | null>(null);
	const awaitingHashSessionRef = useRef<string | null>(null);
	const activeSessionIdRef = useRef(activeSessionId);
	activeSessionIdRef.current = activeSessionId;
	const readyRef = useRef(ready);
	readyRef.current = ready;

	useEffect(() => {
		const applyFromLocation = () => {
			if (hasPendingMobileNotificationTarget()) return;
			const parsed = parseSessionHash(window.location.hash);
			if (!parsed) return;
			if (parsed.messageId) {
				setUrlJump({ sessionId: parsed.sessionId, messageId: parsed.messageId });
			} else {
				setUrlJump(null);
			}
			if (!readyRef.current || !activeSessionIdRef.current) {
				pendingHashSessionRef.current = parsed.sessionId;
				return;
			}
			const isAlreadyActive =
				activeSessionIdRef.current === parsed.sessionId ||
				(activeSessionIdRef.current &&
					parsed.sessionId &&
					(activeSessionIdRef.current.includes(parsed.sessionId) ||
						parsed.sessionId.includes(activeSessionIdRef.current)));
			if (!isAlreadyActive) {
				awaitingHashSessionRef.current = parsed.sessionId;
				setView("chat");
				send({ type: "switch_session", path: "", sessionId: parsed.sessionId });
			}
		};
		applyFromLocation();
		window.addEventListener("hashchange", applyFromLocation);
		window.addEventListener("popstate", applyFromLocation);
		const unsubscribeNotifications = subscribeNotificationClicks((url) => {
			window.history.replaceState(null, "", url);
			setActiveGroupId(null);
			setView("chat");
			applyFromLocation();
		});
		return () => {
			window.removeEventListener("hashchange", applyFromLocation);
			window.removeEventListener("popstate", applyFromLocation);
			unsubscribeNotifications();
		};
	}, [send, setActiveGroupId, setView]);

	const lastMobileNotificationRef = useRef<string | null>(null);
	useEffect(() => {
		if (!isMobileRuntime() || !ready) return;
		const open = (event?: Event) => {
			const target =
				consumeMobileNotificationTarget() ??
				((event as CustomEvent | undefined)?.detail as MobileNotificationTarget | undefined);
			if (!target || (target.eventId && target.eventId === lastMobileNotificationRef.current)) return;
			const request = mobileNotificationRequest(target, getClientId());
			if (!request) {
				pushNotice("warning", "The notification no longer identifies an open conversation.");
				return;
			}
			lastMobileNotificationRef.current = target.eventId;
			pendingHashSessionRef.current = null;
			awaitingHashSessionRef.current = null;
			setUrlJump(null);
			setActiveGroupId(null);
			setView("chat");
			const localUrl = new URL(window.location.href);
			localUrl.searchParams.delete("token");
			localUrl.searchParams.delete("view");
			localUrl.hash = "";
			window.history.replaceState(null, "", localUrl.href);
			send(request);
		};
		window.addEventListener(MOBILE_NOTIFICATION_OPEN, open);
		open();
		return () => window.removeEventListener(MOBILE_NOTIFICATION_OPEN, open);
	}, [ready, pushNotice, send, setActiveGroupId, setView]);

	useEffect(() => {
		const awaiting = awaitingHashSessionRef.current;
		if (!awaiting) return;
		const notFound = notices.some(
			(n) => n.text.includes(awaiting) && (n.text.includes("未找到会话") || n.text.includes("Session not found")),
		);
		if (notFound) {
			awaitingHashSessionRef.current = null;
			setUrlJump(null);
			if (activeSessionId) {
				const nextHash = formatSessionHash({ sessionId: activeSessionId });
				if (window.location.hash !== nextHash) {
					window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${nextHash}`);
				}
			}
		}
	}, [notices, activeSessionId]);

	useEffect(() => {
		if (!ready || !activeSessionId) return;
		if (pendingHashSessionRef.current) {
			const wantSid = pendingHashSessionRef.current;
			pendingHashSessionRef.current = null;
			const isAlreadyActive =
				wantSid === activeSessionId ||
				(wantSid && activeSessionId && (wantSid.includes(activeSessionId) || activeSessionId.includes(wantSid)));
			setActiveGroupId(null);
			setView("chat");
			if (!isAlreadyActive) {
				awaitingHashSessionRef.current = wantSid;
				send({ type: "switch_session", path: "", sessionId: wantSid });
				return;
			}
		}
		if (awaitingHashSessionRef.current) {
			const matchesAwaiting =
				activeSessionId === awaitingHashSessionRef.current ||
				(activeSessionId &&
					awaitingHashSessionRef.current &&
					(activeSessionId.includes(awaitingHashSessionRef.current) ||
						awaitingHashSessionRef.current.includes(activeSessionId)));
			if (matchesAwaiting) {
				awaitingHashSessionRef.current = null;
			} else {
				return;
			}
		}
		const currentParsed = parseSessionHash(window.location.hash);
		const keepMsgId = currentParsed?.sessionId === activeSessionId ? currentParsed.messageId : undefined;
		const nextHash = formatSessionHash({
			sessionId: activeSessionId,
			...(keepMsgId ? { messageId: keepMsgId } : {}),
		});
		if (window.location.hash !== nextHash) {
			window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${nextHash}`);
		}
	}, [ready, activeSessionId, send, setActiveGroupId, setView]);

	return { urlJump, setUrlJump };
}
