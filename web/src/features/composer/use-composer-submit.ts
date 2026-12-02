import { useRef, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import { appSend } from "../../app-globals";
import { buildBotDraftPrompt, startBotDraftChat } from "../../bot-create";
import { goalMaterialsOf, sendBlockedReason } from "../../composer-gate";
import { groupMessageTargets } from "../../device-group-messages";
import { setGoalCompose, setGoalPlan } from "../../goal-compose";
import {
	groupReferenceDestination,
	serializeGroupMemberReferences,
	type GroupMemberReference,
} from "../../group-member-reference";
import { useT } from "../../i18n";
import { recordModelUsage } from "../../model-usage";
import { pushPromptHistory } from "../../prompt-history";
import { hasActiveQuestionSubmit, submitActiveQuestionFromComposer } from "../../question-composer-bridge";
import { expandTemplateCommand } from "../../template-commands";
import type { GoalStatus } from "../../types";
import type { ComposerAttachmentItem } from "./ComposerAttachmentChips";

export interface UseComposerSubmitOptions {
	text: string;
	setText: Dispatch<SetStateAction<string>>;
	attachments: ComposerAttachmentItem[];
	connected: boolean;
	sessionReady: boolean;
	isTouch: boolean;
	goalMode: boolean;
	goalRefine: boolean;
	goalPlan: boolean;
	goal?: GoalStatus | null;
	capabilities: { conversationRef?: boolean };
	groupDevices?: readonly GroupMemberReference["member"][];
	groupPlanOnly: boolean;
	onGroupSend?: (
		text: string,
		targets: string[],
		conversationId?: string,
		options?: { planOnly?: boolean },
	) => Promise<boolean>;
	selectedGroupDevices: MutableRefObject<Set<string>>;
	groupReferences: MutableRefObject<GroupMemberReference[]>;
	groupReferenceText: MutableRefObject<string>;
	textMirrorRef: MutableRefObject<string>;
	historyIndexRef: MutableRefObject<number>;
	draftRef: MutableRefObject<string>;
	taRef: RefObject<HTMLTextAreaElement | null>;
	clearDraftAfterConsume: () => void;
	flushComposerDraft: () => void;
	onNotice: (level: "info" | "warning" | "error", text: string) => void;
	onSent: () => void;
	setHelpWidth: Dispatch<SetStateAction<number | undefined>>;
	setShowHelp: Dispatch<SetStateAction<boolean>>;
	copyLastAssistant: () => Promise<void>;
	botDraftMode: boolean;
	setBotDraftMode: Dispatch<SetStateAction<boolean>>;
	activeBotId?: string | null;
	botDraftPrompt?: string;
	botDraftDefaultPrompt?: string;
	cwd: string;
	conversationId?: string;
	commandTemplates: Parameters<typeof expandTemplateCommand>[1];
	model?: { provider: string; id: string } | null;
}

export function useComposerSubmit({
	text,
	setText,
	attachments,
	connected,
	sessionReady,
	isTouch,
	goalMode,
	goalRefine,
	goalPlan,
	goal,
	capabilities,
	groupDevices,
	groupPlanOnly,
	onGroupSend,
	selectedGroupDevices,
	groupReferences,
	groupReferenceText,
	textMirrorRef,
	historyIndexRef,
	draftRef,
	taRef,
	clearDraftAfterConsume,
	flushComposerDraft,
	onNotice,
	onSent,
	setHelpWidth,
	setShowHelp,
	copyLastAssistant,
	botDraftMode,
	setBotDraftMode,
	activeBotId,
	botDraftPrompt,
	botDraftDefaultPrompt,
	cwd,
	conversationId,
	commandTemplates,
	model,
}: UseComposerSubmitOptions) {
	const t = useT();
	const groupSending = useRef(false);

	const buildPromptAttachments = () =>
		attachments.map((a) => {
			if (a.mode === "quote") return { path: "", mode: "quote" as const, quote: a.quote };
			if (a.imageData) {
				return {
					path: "",
					imageData: a.imageData,
					mimeType: a.mimeType,
					name: a.name,
				};
			}
			if (a.fileData) {
				return {
					path: "",
					fileData: a.fileData,
					mimeType: a.mimeType,
					name: a.name,
					size: a.size,
				};
			}
			return {
				path: a.path,
				mode: a.mode,
				...(a.lines ? { lines: a.lines } : {}),
				...(a.mode === "page" || a.mode === "canvas" || a.mode === "terminal" ? { name: a.name } : {}),
				...(a.mode === "terminal" && a.terminalId ? { terminalId: a.terminalId } : {}),
				...(a.mode === "conversation"
					? {
							name: a.name,
							...(a.conversationId ? { conversationId: a.conversationId } : {}),
							...(a.sessionPath ? { sessionPath: a.sessionPath } : {}),
						}
					: {}),
			};
		});

	/**
	 * 目标态的材料：有路径的直接进规格；只有 base64 的随消息瞬态上传，服务端落盘成路径再进规格。
	 * 两者都没有的才给 notice（R6 不静默），但**不拦截发送**。
	 */
	const goalMaterials = () => {
		const projection = goalMaterialsOf(buildPromptAttachments());
		if (projection.unusable.length > 0) {
			onNotice("warning", t("goalMaterialUnaddressable", { names: projection.unusable.join("、") }));
		}
		return projection;
	};

	const submit = (queue = false) => {
		const trimmed = text.trim();
		const hasAttach = attachments.length > 0;
		// 目标是一个字符串：目标态下光有附件不算内容（附件只能是目标的材料，不能代替目标）。
		if (!trimmed && (goalMode || !hasAttach)) return;
		if (!groupDevices && !goalMode && !queue && hasActiveQuestionSubmit()) {
			if (submitActiveQuestionFromComposer()) return;
		}
		if (!connected) {
			onNotice("error", t("netDisconnected"));
			return;
		}
		if (!sessionReady) {
			onNotice("warning", t("sessionInitializingNotice"));
			return;
		}
		if (groupDevices) {
			if (!onGroupSend || groupSending.current) return;
			let destination: string | undefined;
			try {
				destination = groupReferenceDestination(groupReferences.current);
			} catch (error) {
				onNotice("error", (error as Error).message);
				return;
			}
			groupSending.current = true;
			const serialized = serializeGroupMemberReferences(text, groupReferences.current);
			void onGroupSend(
				serialized.text.trim(),
				[
					...new Set([
						...serialized.targets,
						...groupMessageTargets(trimmed, groupDevices).filter((id) => selectedGroupDevices.current.has(id)),
					]),
				],
				destination,
				{ planOnly: groupPlanOnly },
			)
				.then((ok) => {
					if (ok && textMirrorRef.current.trim() === trimmed) {
						setText("");
						selectedGroupDevices.current.clear();
						groupReferences.current = [];
						groupReferenceText.current = "";
						clearDraftAfterConsume();
						onSent();
					}
				})
				.catch((error: unknown) => onNotice("error", String(error)))
				.finally(() => {
					groupSending.current = false;
				});
			return;
		}
		// 执行期护栏：键盘 Enter / 快捷指令可能绕过禁用的按钮，这里再拦一次（与按钮共用同一条判定）。
		const block = sendBlockedReason({
			attachments,
			conversationRefSupported: Boolean(capabilities.conversationRef),
		});
		if (block) {
			onNotice(block.level, t(block.key));
			return;
		}
		if (goalMode) {
			const prefsLocked = goal?.locked ?? true;
			const prefsRounds = goal?.maxRounds ?? 0;
			const prefsReview = (goal?.reviewModel ?? "").trim() ? (goal?.reviewModel as string) : "";
			// 附件在目标态不再是死路：能寻址的都作为材料指针带走（issue #962）。
			const { materials, blobs: materialBlobs } = goalMaterials();
			let ok = false;
			if (goalRefine) {
				ok = appSend({
					type: "start_goal_wizard",
					text: trimmed,
					...(prefsReview ? { wizardModel: prefsReview } : {}),
					maxRounds: prefsRounds,
					locked: prefsLocked,
					...(materials.length > 0 ? { materials } : {}),
					...(materialBlobs.length > 0 ? { materialBlobs } : {}),
				});
			} else {
				ok = appSend({
					type: "set_goal",
					goal: trimmed,
					...(prefsReview ? { reviewModel: prefsReview } : {}),
					maxRounds: prefsRounds,
					locked: prefsLocked,
					...(materials.length > 0 ? { materials } : {}),
					...(materialBlobs.length > 0 ? { materialBlobs } : {}),
				});
			}
			if (goalPlan) {
				appSend({ type: "set_plan_mode", enabled: true });
				// 「计划」是一次性修饰（这次发送顺带开计划模式），发送即消费；
				// 否则这个持久偏好会在计划模式已被关掉之后仍然亮着，成为第二个真相源。
				setGoalPlan(false);
			}
			if (ok) {
				if (trimmed) pushPromptHistory(trimmed);
				historyIndexRef.current = -1;
				draftRef.current = "";
				setText("");
				clearDraftAfterConsume();
				setGoalCompose(false);
				onSent();
				taRef.current?.focus();
			} else {
				onNotice("error", t("netDisconnected"));
			}
			return;
		}
		if (trimmed === "/help") {
			const box = taRef.current?.closest(".inputbox")?.getBoundingClientRect();
			setHelpWidth(box?.width);
			setShowHelp(true);
			setText("");
			clearDraftAfterConsume();
			taRef.current?.focus();
			return;
		}
		if (trimmed === "/copy") {
			setText("");
			clearDraftAfterConsume();
			taRef.current?.focus();
			void copyLastAssistant();
			return;
		}
		if (botDraftMode) {
			if (!trimmed) return;
			if (activeBotId) {
				void startBotDraftChat(trimmed, {
					promptTemplate: botDraftPrompt,
					defaultTemplate: botDraftDefaultPrompt,
					cwd,
				}).catch((err: unknown) => {
					onNotice("error", err instanceof Error ? err.message : String(err));
				});
				pushPromptHistory(trimmed);
				historyIndexRef.current = -1;
				draftRef.current = "";
				setText("");
				clearDraftAfterConsume();
				setBotDraftMode(false);
				onSent();
				taRef.current?.focus();
				return;
			}
			const promptText = buildBotDraftPrompt(botDraftPrompt ?? "", botDraftDefaultPrompt ?? "", trimmed);
			if (
				appSend({
					type: "prompt",
					text: promptText,
					queue,
					attachments: buildPromptAttachments(),
					...(conversationId ? { targetConversationId: conversationId } : {}),
				})
			) {
				pushPromptHistory(trimmed);
				historyIndexRef.current = -1;
				draftRef.current = "";
				setText("");
				clearDraftAfterConsume();
				setBotDraftMode(false);
				onSent();
				if (model) recordModelUsage(`${model.provider}/${model.id}`);
				taRef.current?.focus();
			} else {
				onNotice("error", t("netDisconnected"));
			}
			return;
		}
		if (
			appSend({
				type: "prompt",
				text: expandTemplateCommand(trimmed, commandTemplates),
				queue,
				attachments: buildPromptAttachments(),
				...(conversationId ? { targetConversationId: conversationId } : {}),
			})
		) {
			if (trimmed) pushPromptHistory(trimmed);
			historyIndexRef.current = -1;
			draftRef.current = "";
			setText("");
			clearDraftAfterConsume();
			onSent();
			if (model) recordModelUsage(`${model.provider}/${model.id}`);
			taRef.current?.focus();
		} else {
			onNotice("error", t("netDisconnected"));
		}
	};

	const sendPhrase = (phrase: string, queue = false) => {
		if (groupDevices) return;
		const trimmed = phrase.trim();
		if (!trimmed) return;
		if (!connected) {
			onNotice("error", t("netDisconnected"));
			return;
		}
		if (!sessionReady) {
			onNotice("warning", t("sessionInitializingNotice"));
			return;
		}
		if (
			appSend({
				type: "prompt",
				text: trimmed,
				queue,
				attachments: buildPromptAttachments(),
				...(conversationId ? { targetConversationId: conversationId } : {}),
			})
		) {
			if (trimmed) pushPromptHistory(trimmed);
			historyIndexRef.current = -1;
			draftRef.current = "";
			flushComposerDraft();
			onSent();
			if (model) recordModelUsage(`${model.provider}/${model.id}`);
			if (!isTouch) taRef.current?.focus();
		} else {
			onNotice("error", t("netDisconnected"));
		}
	};

	return {
		submit,
		sendPhrase,
	};
}
