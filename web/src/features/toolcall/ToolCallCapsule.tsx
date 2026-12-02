import { memo, useMemo, type ReactNode } from "react";
import { FiCheck, FiFileText, FiImage, FiMinus, FiX } from "react-icons/fi";
import type { UiToolCallBlock } from "../../types";
import { useT } from "../../i18n";
import { HalfRingSpinner } from "../../components/HalfRingSpinner";
import { resolveToolHeadline, toolArgHints } from "../../tool-args";
import type { UiSlotEntry } from "../../ui-slots";
import {
	hasToolResultMarkdown,
	openToolCallContextMenu,
	openToolCallInspector,
	resolveToolStatusState,
	tryOpenPresentPreview,
	useToolInspectorLiveSync,
} from "./toolcall-helpers";
import type { KillBashHandler, ToolView } from "./toolcall-types";

export const ToolCallCapsule = memo(function ToolCallCapsule({
	block,
	view,
	isPresent,
	icon,
	iconClassName,
	onKillBash,
	uiContextToolCall,
	onUiAction,
	rootRef,
}: {
	block: UiToolCallBlock;
	view: ToolView;
	isPresent: boolean;
	icon: ReactNode;
	iconClassName: string;
	onKillBash?: KillBashHandler;
	uiContextToolCall?: UiSlotEntry[];
	onUiAction?: (item: UiSlotEntry, value?: string) => void;
	rootRef: React.RefObject<HTMLDivElement | null>;
}) {
	const t = useT();
	const isBash = block.name === "bash";
	const status = resolveToolStatusState({ view, t });
	const { running, done, waitingModel, isError, statusClass, statusLabel, duration, durationMs, timeRange, exitHint } =
		status;
	const isBashRunning = isBash && (running || !view.result);

	const hints = toolArgHints(block.argumentsText);
	const headline = resolveToolHeadline({ name: block.name, argumentsText: block.argumentsText, hints });
	const inspectorTitle = headline ? `${block.name}(${headline.text})` : `${block.name}()`;

	useToolInspectorLiveSync({
		blockId: block.id,
		view,
		statusClass,
		statusLabel,
		duration,
		durationMs,
		startTimestamp: timeRange.start,
		endTimestamp: timeRange.end,
		exitHint,
		isError,
		isBash,
		onKillBash,
		t,
	});

	const hasImages = useMemo(() => {
		const content = view.result?.content;
		if (!Array.isArray(content)) return false;
		return content.some((b) => b.type === "image");
	}, [view.result?.content]);

	const hasMarkdown = useMemo(() => hasToolResultMarkdown(view.result?.content), [view.result?.content]);

	const onHeadContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
		openToolCallContextMenu({
			event: e,
			block,
			isBash,
			isBashRunning,
			onKillBash,
			uiContextToolCall,
			onUiAction,
			t,
		});
	};

	const handleClick = (e?: React.MouseEvent | React.KeyboardEvent) => {
		if (isPresent && !e?.altKey) {
			if (tryOpenPresentPreview(block.argumentsText, view.result?.details)) {
				return;
			}
		}
		openToolCallInspector({
			block,
			view,
			isPresent,
			isBash,
			inspectorTitle,
			hints,
			status,
			onKillBash,
			t,
		});
	};

	return (
		<div
			ref={rootRef}
			className={`toolcall ${statusClass}`}
			onClick={(e) => {
				e.preventDefault();
				e.stopPropagation();
				handleClick(e);
			}}
			onContextMenu={onHeadContextMenu}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					handleClick(e);
				}
			}}
			role="button"
			tabIndex={0}
			title={`${block.name}(${headline ? headline.text : ""}) · ${statusLabel}`}
		>
			<div className="toolcall-head chead">
				<span className={`toolcall-icon chead-icon ${iconClassName}`}>{icon}</span>
				<span className="toolcall-name chead-title">{block.name}</span>
				<span
					className="toolcall-status"
					title={exitHint ? `${statusLabel} · ${exitHint}` : statusLabel}
					aria-label={exitHint ? `${statusLabel} · ${exitHint}` : statusLabel}
				>
					{isError ? <FiX /> : done ? <FiCheck /> : running || waitingModel ? <HalfRingSpinner /> : <FiMinus />}
				</span>
				{hasImages && (
					<span className="toolcall-out-badge img" title={t("toolImageZoom")} aria-label="image output">
						<FiImage />
					</span>
				)}
				{hasMarkdown && (
					<span className="toolcall-out-badge md" title={t("toolCallContainsMarkdown")} aria-label="markdown output">
						<FiFileText />
					</span>
				)}
			</div>
		</div>
	);
});
