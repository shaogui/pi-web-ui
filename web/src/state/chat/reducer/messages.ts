import { applyMessageDelta } from "../../../message-delta";
import { enqueueNotice } from "../../../notice-policy";
import {
	markOptimisticPromptEchoQueued,
	recordOptimisticPromptEcho,
	recordOptimisticQueueAdd,
	recordOptimisticQueueRemove,
	rollbackUnconfirmedOptimisticAdds,
} from "../../../optimistic-queue";
import type { Action, ChatState } from "../types";
import { LIVE_OMIT_MARK, MAX_LIVE_OUTPUT } from "./helpers";

export function reduceMessages(state: ChatState, action: Action): ChatState | undefined {
	switch (action.type) {
		case "optimistic_queue_add": {
			const goalReviewing =
				state.goal.reviewing &&
				Boolean(state.state?.conversationId && state.goal.conversationId === state.state.conversationId);
			const res = recordOptimisticQueueAdd(state.optimisticQueue, state.state, {
				text: action.text,
				attachments: action.attachments,
				queue: action.queue,
				engine: state.engine,
				goalReviewing,
			});
			if (res.tracker === state.optimisticQueue && res.state === state.state) return state;
			return {
				...state,
				optimisticQueue: res.tracker,
				state: res.state,
			};
		}
		case "optimistic_queue_remove": {
			const res = recordOptimisticQueueRemove(state.optimisticQueue, state.state, {
				kind: action.kind,
				text: action.text,
				index: action.index,
			});
			if (res.tracker === state.optimisticQueue && res.state === state.state) return state;
			return {
				...state,
				optimisticQueue: res.tracker,
				state: res.state,
			};
		}
		case "optimistic_prompt_echo": {
			const res = recordOptimisticPromptEcho(state.optimisticQueue, state.state, {
				text: action.text,
				attachments: action.attachments,
			});
			if (res.tracker === state.optimisticQueue && res.state === state.state) return state;
			return {
				...state,
				optimisticQueue: res.tracker,
				state: res.state,
			};
		}
		case "prompt_queued": {
			// 服务端确认这条消息已进队列（压缩期间）：回显气泡不再按 TTL 回收。
			const tracker = markOptimisticPromptEchoQueued(state.optimisticQueue, action.conversationId, action.text);
			if (tracker === state.optimisticQueue) return state;
			return { ...state, optimisticQueue: tracker };
		}
		case "tool_delta": {
			const prev = state.liveOutputs.get(action.toolCallId);
			const prevText = prev?.text ?? "";
			let text: string;
			if (action.mode === "replace") {
				text = action.delta;
			} else if (prevText.length > 0 && action.delta.startsWith(prevText)) {
				text = action.delta;
			} else {
				text = prevText + action.delta;
			}

			const capped =
				text.length > MAX_LIVE_OUTPUT
					? `…[${LIVE_OMIT_MARK}:${text.length - MAX_LIVE_OUTPUT}]…\n` + text.slice(text.length - MAX_LIVE_OUTPUT)
					: text;
			const liveOutputs = new Map(state.liveOutputs);
			liveOutputs.set(action.toolCallId, {
				toolName: action.toolName,
				text: capped,
			});
			return { ...state, liveOutputs };
		}
		case "message_delta": {
			const ui = state.state;
			if (!ui || ui.conversationId !== action.msg.conversationId) return state;
			return { ...state, state: applyMessageDelta(ui, action.msg) };
		}
		case "tool_status":
			return {
				...state,
				toolStatuses: new Map(state.toolStatuses).set(action.status.toolCallId, action.status),
			};
		case "reask_start":
			return { ...state, reaskConversationId: action.conversationId };
		case "notice": {
			const nextNotices = enqueueNotice(state.notices, action.notice);
			const isErrorOrWarning = action.notice.level === "error" || action.notice.level === "warning";
			const shouldRollback =
				isErrorOrWarning && (state.optimisticQueue.adds.length > 0 || state.optimisticQueue.echoes.length > 0);
			const rolled = shouldRollback
				? rollbackUnconfirmedOptimisticAdds(state.optimisticQueue, state.state)
				: { tracker: state.optimisticQueue, state: state.state };
			const nextReaskConvId = isErrorOrWarning ? null : state.reaskConversationId;
			if (
				nextNotices === state.notices &&
				rolled.tracker === state.optimisticQueue &&
				nextReaskConvId === state.reaskConversationId
			) {
				return state;
			}
			return {
				...state,
				notices: nextNotices,
				reaskConversationId: nextReaskConvId,
				optimisticQueue: rolled.tracker,
				state: rolled.state,
			};
		}
		case "dismiss_notice":
			return {
				...state,
				notices: state.notices.filter((n) => n.id !== action.id),
			};
		default:
			return undefined;
	}
}
