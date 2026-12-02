import type { Dispatch, MutableRefObject } from "react";
import type { AppSendContext } from "../../../app-globals";
import { notifySessionSwitch } from "../../../composer-bridge";
import { recordUserPrompt } from "../../../conversation-order";
import type { QuestionSource } from "../../../pending-question";
import { attachIntentCwd, noteSent, type PendingCwd } from "../../../pending-workspace";
import type { ClientMessage } from "../../../types";
import { clearCachedProject, markProjectRemoved, unmarkProjectRemoved } from "../project-removal";
import type { Action, ChatState } from "../types";

const WS_OPEN = typeof WebSocket !== "undefined" && WebSocket.OPEN !== undefined ? WebSocket.OPEN : 1;
export const isWsOpen = (ws?: WebSocket | null): ws is WebSocket => Boolean(ws && ws.readyState === WS_OPEN);

export interface SendMessageDeps {
	wsRef: MutableRefObject<WebSocket | null>;
	chatApi: MutableRefObject<{ chat: ChatState }>;
	pendingCwdRef: MutableRefObject<PendingCwd>;
	pendingNewChatPromoteRef: MutableRefObject<{ prevConvId?: string } | null>;
	answeredQuestionsRef: MutableRefObject<Set<string>>;
	questionSourceRef: MutableRefObject<QuestionSource>;
	dispatch: Dispatch<Action>;
}

/** 发送客户端消息到服务端，并同步执行乐观更新、过渡态启动与群组导航退出。 */
export function sendClientMessage(deps: SendMessageDeps, msg: ClientMessage, context?: AppSendContext): boolean {
	const { wsRef, chatApi, pendingCwdRef, pendingNewChatPromoteRef, answeredQuestionsRef, questionSourceRef, dispatch } =
		deps;
	const ws = wsRef.current;
	if (!isWsOpen(ws)) {
		return false;
	}
	const currentChat = chatApi.current.chat;
	if (
		(msg.type === "terminal_input" ||
			msg.type === "terminal_resize" ||
			msg.type === "terminal_kill" ||
			msg.type === "rename_terminal" ||
			msg.type === "terminal_attach") &&
		!msg.ownerKind
	) {
		msg = { ...msg, ownerKind: "client" };
	}
	const curState = currentChat.state;
	pendingCwdRef.current = noteSent(pendingCwdRef.current, msg);
	msg = attachIntentCwd(msg, pendingCwdRef.current, curState?.cwd);
	if (
		msg.type === "load_earlier_messages" &&
		curState &&
		(!msg.conversationId || msg.conversationId === curState.conversationId)
	) {
		msg = {
			...msg,
			conversationId: curState.conversationId,
			historyGeneration: msg.historyGeneration ?? curState.historyGeneration,
			beforeId: msg.beforeId ?? curState.messages[0]?.id,
			before: msg.before ?? curState.historyStart,
		};
	}
	// 会换掉「当前这条对话」的命令一律算导航：群组视图（activeGroupId）必须跟着退出，
	// 否则点左栏某个智能体只是服务端切了会话，用户还停在群里，看起来「点不开」私聊。
	if (
		msg.type === "new_chat" ||
		msg.type === "new_cli_chat" ||
		(msg.type === "open_bot_chat" && msg.botId) ||
		(msg.type === "switch_session" && (msg.path || msg.sessionId)) ||
		((msg.type === "switch_conversation" ||
			msg.type === "open_shared_conversation" ||
			msg.type === "take_over_conversation") &&
			msg.id) ||
		msg.type === "open_scheduled_conversation"
	) {
		notifySessionSwitch();
	}
	if (msg.type === "delete_session" && msg.path) {
		dispatch({ type: "optimistic_delete_session", path: msg.path });
	}
	if (msg.type === "delete_project_sessions" && msg.path) {
		dispatch({ type: "optimistic_delete_project_sessions", cwd: msg.path });
	}
	if (msg.type === "remove_project" || msg.type === "destroy_sandbox") {
		if ("path" in msg && typeof msg.path === "string" && msg.path) {
			markProjectRemoved(msg.path);
			clearCachedProject(msg.path);
		}
	} else if (msg.type === "set_cwd" && msg.path) {
		unmarkProjectRemoved(msg.path);
		const cur = (curState?.cwd ?? "")
			.trim()
			.replace(/[\\/]+$/, "")
			.toLowerCase();
		const tgt = msg.path
			.trim()
			.replace(/[\\/]+$/, "")
			.toLowerCase();
		if (tgt && tgt !== cur) {
			dispatch({
				type: "transition_start",
				kind: "cwd",
				target: msg.path,
				progress: 14,
				textKey: "transitionSwitchWorkspace",
				textVars: { path: msg.path },
			});
		}
	} else if (msg.type === "switch_session" && (msg.path || msg.sessionId)) {
		const norm = (s?: string) => (s ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
		const cur = norm(curState?.sessionFile);
		const curSid = norm(curState?.sessionId);
		const curCid = norm(curState?.conversationId);
		const tgt = norm(msg.path || msg.sessionId);
		const matchesCurrent =
			tgt === cur ||
			tgt === curSid ||
			tgt === curCid ||
			(curSid && (curSid.includes(tgt) || tgt.includes(curSid))) ||
			(cur && (cur.includes(tgt) || tgt.includes(cur)));
		if (tgt && !matchesCurrent) {
			dispatch({
				type: "transition_start",
				kind: "session",
				target: msg.path || msg.sessionId || "",
				progress: 14,
				textKey: "transitionStreamingSession",
			});
		}
	} else if (msg.type === "new_chat" || msg.type === "new_cli_chat") {
		if (msg.cwd) unmarkProjectRemoved(msg.cwd);
		pendingNewChatPromoteRef.current = { prevConvId: curState?.conversationId };
		if (
			curState &&
			(msg.type === "new_cli_chat" || curState.nativeCli || curState.messages.length > 0 || curState.isStreaming)
		) {
			dispatch({
				type: "transition_start",
				kind: "new_chat",
				target: curState.cwd,
				progress: 22,
				textKey: "transitionNewChat",
			});
		}
	} else if (msg.type === "switch_conversation" && msg.id) {
		if (curState && msg.id !== curState.conversationId) {
			dispatch({
				type: "transition_start",
				kind: "conversation",
				target: msg.id,
				progress: 35,
				textKey: "transitionSwitchConversation",
			});
		}
	} else if (msg.type === "make_dir" && msg.setAsCwd && msg.path) {
		unmarkProjectRemoved(msg.path);
	}
	if (isWsOpen(ws)) {
		if (msg.type === "check_updates_all" && msg.force === true) {
			dispatch({ type: "updates_check_started" });
		}
		if (msg.type === "check_plugin_updates") {
			dispatch({ type: "plugin_updates_check_started" });
		}
		if (msg.type === "edit_message" && curState?.conversationId) {
			dispatch({ type: "reask_start", conversationId: curState.conversationId });
		}
		ws.send(JSON.stringify(msg));
		if (msg.type === "prompt") {
			if (context?.userInitiated && (msg.text.trim() || msg.attachments?.length)) {
				const targetId = msg.targetConversationId || curState?.conversationId;
				const target = targetId
					? currentChat.conversations.find((c) => c.id === targetId || c.sessionId === targetId)
					: null;
				if (target) {
					recordUserPrompt(
						{ ...target, engine: currentChat.engine, conversationId: target.id },
						currentChat.conversations,
					);
				} else if (curState && targetId === curState.conversationId) {
					recordUserPrompt({ ...curState, engine: currentChat.engine }, currentChat.conversations);
				}
			}
			dispatch({
				type: "optimistic_queue_add",
				text: msg.text,
				attachments: msg.attachments,
				queue: msg.queue,
			});
			dispatch({ type: "optimistic_prompt_echo", text: msg.text, attachments: msg.attachments });
		} else if (msg.type === "terminal_cli_paste") {
			if (msg.data?.trim() || msg.attachments?.length) {
				const targetId = msg.conversationId || curState?.conversationId;
				const target = targetId
					? currentChat.conversations.find((c) => c.id === targetId || c.sessionId === targetId)
					: null;
				if (target) {
					recordUserPrompt(
						{ ...target, engine: currentChat.engine, conversationId: target.id },
						currentChat.conversations,
					);
				} else if (curState && targetId === curState.conversationId) {
					recordUserPrompt({ ...curState, engine: currentChat.engine }, currentChat.conversations);
				}
			}
		} else if (msg.type === "queue_remove") {
			dispatch({
				type: "optimistic_queue_remove",
				kind: msg.kind,
				text: msg.text,
				index: msg.index,
			});
		}
		if (msg.type === "question_answer" && msg.global) {
			dispatch({ type: "global_question", id: msg.id, owner: msg.owner });
		} else if (msg.type === "question_answer") {
			dispatch({ type: "question_queue_answered", id: msg.id, owner: msg.owner });
			answeredQuestionsRef.current.add(msg.id);
			if (answeredQuestionsRef.current.size > 64) {
				const oldest = answeredQuestionsRef.current.values().next().value;
				if (oldest !== undefined) answeredQuestionsRef.current.delete(oldest);
			}
			if (msg.owner) {
				if (chatApi.current.chat.question?.id === msg.id) {
					dispatch({ type: "question", question: null });
				}
				const cur = chatApi.current.chat.remoteQuestion;
				if (cur && cur.id === msg.id && cur.owner === msg.owner) dispatch({ type: "remote_question", question: null });
			} else {
				questionSourceRef.current = "live";
				dispatch({ type: "question", question: null });
			}
		}
		return true;
	}
	return false;
}
