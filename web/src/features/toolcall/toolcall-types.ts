import type { ToolStatus, UiMessage, UiToolCallBlock } from "../../types";
import type { UiSlotEntry } from "../../ui-slots";

export interface ToolView {
	result?: UiMessage;
	liveOutput?: string;
	streaming: boolean;
	status?: ToolStatus;
}

export type KillBashHandler = () => void;

export type ToolStatusClass = "ok" | "run" | "err" | "idle";

export interface ToolCallBlockProps {
	block: UiToolCallBlock;
	view: ToolView;
	onKillBash?: KillBashHandler;
	wrap?: boolean;
	showImages?: boolean;
	forceOpen?: boolean;
	uiContextToolCall?: UiSlotEntry[];
	uiToolCardFooter?: UiSlotEntry[];
	onUiAction?: (item: UiSlotEntry, value?: string) => void;
}
