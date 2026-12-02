import { updateApprovalQueue } from "../../../pending-queue";
import type { Action, ChatState } from "../types";
import { updateGlobalPending } from "./helpers";

export function reduceInteractions(state: ChatState, action: Action): ChatState | undefined {
	switch (action.type) {
		case "tool_approval":
			return {
				...state,
				approval: action.approval,
				approvals: updateApprovalQueue(state.approvals, action.approval, action.resolvedId),
			};
		case "widgets":
			return { ...state, widgets: action.widgets };
		case "statuses":
			return { ...state, statuses: action.statuses };
		case "dialog":
			return { ...state, dialog: action.dialog };
		case "tui_overlay":
			return { ...state, tuiOverlay: action.overlay };
		case "global_interactions":
			return { ...state, globalQuestions: action.questions, globalApprovals: action.approvals };
		case "global_question":
			return {
				...state,
				globalQuestions: updateGlobalPending(state.globalQuestions, action.id, action.owner, action.question),
			};
		case "global_approval":
			return {
				...state,
				globalApprovals: updateGlobalPending(state.globalApprovals, action.id, action.owner, action.approval),
			};
		case "question":
			return { ...state, question: action.question };
		case "remote_question":
			return { ...state, remoteQuestion: state.questionQueue === null ? action.question : null };
		case "question_queue":
			return { ...state, questionQueue: action.questions, remoteQuestion: null };
		case "question_queue_answered":
			return {
				...state,
				questionQueue: state.questionQueue?.filter((q) => q.id !== action.id) ?? null,
			};
		default:
			return undefined;
	}
}
