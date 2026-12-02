// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { MessageList } from "../../web/src/components/MessageList";

vi.mock("../../web/src/components/PromptTemplates", () => ({
	EmptyTemplateCards: () => createElement("div", { className: "empty-templates-stub" }),
}));
import { LanguageProvider } from "../../web/src/i18n";
import { createOptimisticQueueTracker } from "../../web/src/optimistic-queue";
import { reducer } from "../../web/src/state/chat/reducer";
import type { ChatState } from "../../web/src/state/chat/types";
import type { UiState } from "../../web/src/types";

function makeUiState(overrides: Partial<UiState> = {}): UiState {
	return {
		conversationId: "conv-1",
		sessionId: "sess-1",
		sessionFile: "/tmp/sess-1.jsonl",
		cwd: "/tmp",
		isStreaming: false,
		streamingMessage: null,
		messages: [],
		queue: { steering: [], followUp: [] },
		model: null,
		thinkingLevel: "off",
		pendingApproval: null,
		pendingQuestion: null,
		compaction: null,
		retry: null,
		rev: 1,
		...overrides,
	} as UiState;
}

function makeChatState(overrides: Partial<ChatState> = {}): ChatState {
	return {
		status: "open",
		ready: true,
		state: makeUiState(),
		activeConversationId: "conv-1",
		reaskConversationId: null,
		notices: [],
		liveOutputs: new Map(),
		toolStatuses: new Map(),
		sessions: [],
		conversations: [],
		transition: null,
		optimisticQueue: createOptimisticQueueTracker(),
		...overrides,
	} as unknown as ChatState;
}

function renderMessageList(props: { state: UiState; reasking?: boolean }): string {
	const host = document.createElement("div");
	document.body.appendChild(host);
	const root = createRoot(host);
	try {
		act(() => {
			root.render(
				createElement(
					LanguageProvider,
					null,
					createElement(MessageList, {
						state: props.state,
						liveOutputs: new Map(),
						toolStatuses: new Map(),
						reasking: props.reasking,
					}),
				),
			);
		});
		return host.innerHTML;
	} finally {
		act(() => {
			root.unmount();
		});
		host.remove();
	}
}

describe("reask avoids welcome page flash", () => {
	it("retains reaskConversationId across intermediate empty-idle snapshot and clears on stream/messages/error/switch", () => {
		const initial = makeChatState({
			state: makeUiState({
				messages: [{ id: "m1", role: "user", content: [{ type: "text", text: "hi" }], timestamp: 1 } as any],
			}),
		});

		const started = reducer(initial, { type: "reask_start", conversationId: "conv-1" });
		expect(started.reaskConversationId).toBe("conv-1");

		// Intermediate truncated empty-idle snapshot must keep reaskConversationId
		const afterEmpty = reducer(started, {
			type: "snapshot",
			state: makeUiState({ messages: [], isStreaming: false, streamingMessage: null, rev: 2 }),
		});
		expect(afterEmpty.reaskConversationId).toBe("conv-1");

		// Streaming starts -> clears reaskConversationId (isStreaming takes over)
		const afterStreaming = reducer(afterEmpty, {
			type: "snapshot",
			state: makeUiState({ messages: [], isStreaming: true, rev: 3 }),
		});
		expect(afterStreaming.reaskConversationId).toBeNull();

		// Notice error clears reaskConversationId
		const afterError = reducer(afterEmpty, {
			type: "notice",
			notice: { id: 1, level: "error", text: "fail" },
		});
		expect(afterError.reaskConversationId).toBeNull();

		// Switching conversation clears reaskConversationId
		const afterSwitch = reducer(afterEmpty, {
			type: "snapshot",
			state: makeUiState({ conversationId: "conv-2", messages: [], rev: 4 }),
		});
		expect(afterSwitch.reaskConversationId).toBeNull();
	});

	it("MessageList suppresses empty-state welcome cards while reasking or streaming", () => {
		const emptyState = makeUiState({ messages: [], isStreaming: false, streamingMessage: null });

		const idleHtml = renderMessageList({ state: emptyState });
		expect(idleHtml).toContain("empty-state");

		const reaskingHtml = renderMessageList({ state: emptyState, reasking: true });
		expect(reaskingHtml).not.toContain("empty-state");
		expect(reaskingHtml).toContain("streaming-wait");

		const streamingHtml = renderMessageList({
			state: makeUiState({ messages: [], isStreaming: true, streamingMessage: null }),
		});
		expect(streamingHtml).not.toContain("empty-state");
		expect(streamingHtml).toContain("streaming-wait");
	});
});
