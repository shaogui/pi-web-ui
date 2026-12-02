/**
 * **结构化旁述**：把一条带 `details` 的 custom 消息落进会话转录。
 *
 * 与「喂一轮」的区别是本质的：这里 `triggerTurn: false` —— 不改对话相位、不起新一轮、
 * 不烧 token，但条目**参与模型上下文**（SDK 的 `custom_message` 在 `buildSessionContext()` 里
 * 会变成一条用户消息），同时 `details` 让前端能把事实读成结构化数据。
 *
 * 后台任务状态（终态 / 进度）走这里：任务面板的「本对话的后台任务」只从转录派生
 * （`web/src/bg-task-registry.ts` 的 `collectBgTasks`），纯文本说明它读不出来，任务会永远停在 running。
 *
 * 引擎不支持（会话没有 `sendCustomMessage`）就如实抛错，由调用方回退成文本旁述 —— 不假装成功。
 */
import type { NoteStructured } from "../contracts/session.js";

export type { NoteStructured };

/** 只要能追加 custom 消息的会话窄面（`TurnCapableSession.sendCustomMessage`）。 */
interface CustomMessageCapable {
	sendCustomMessage?(
		message: { customType: string; content: unknown; display: boolean; details?: unknown },
		options?: { triggerTurn?: boolean },
	): Promise<void>;
}

export async function deliverStructuredNote(
	session: CustomMessageCapable,
	text: string,
	structured: NoteStructured,
): Promise<void> {
	const send = session.sendCustomMessage;
	if (typeof send !== "function") throw new Error("core: this engine cannot append custom messages");
	await send.call(
		session,
		{
			customType: structured.customType,
			content: [{ type: "text", text }],
			display: true,
			...(structured.details === undefined ? {} : { details: structured.details }),
		},
		// 旁述不改相位、不起新一轮；流式中追加会推到本轮末，不插在工具调用中间。
		{ triggerTurn: false },
	);
}
