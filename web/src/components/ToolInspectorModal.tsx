import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
	FiBookOpen,
	FiCode,
	FiCompass,
	FiEdit2,
	FiEdit3,
	FiFileText,
	FiGlobe,
	FiHelpCircle,
	FiLayers,
	FiMessageSquare,
	FiPackage,
	FiSearch,
	FiTerminal,
	FiUsers,
	FiZap,
} from "react-icons/fi";
import { closeToolInspector, useToolInspectorState, type ToolInspectorState } from "../tool-inspector-state";
import { useOverlayZIndex } from "../overlay-stack";
import { resolveInspectorStatus } from "../features/inspector/inspector-shared";
import { ThinkingInspectorDialog } from "../features/inspector/ThinkingInspectorDialog";
import { BashInspectorDialog } from "../features/inspector/BashInspectorDialog";
import { ReadInspectorDialog } from "../features/inspector/ReadInspectorDialog";
import { FileDiffInspectorDialog } from "../features/inspector/FileDiffInspectorDialog";
import { GenericInspectorDialog } from "../features/inspector/GenericInspectorDialog";

export { resolveInspectorStatus };

const TOOL_ICONS: Record<string, ReactNode> = {
	bash: <FiTerminal />,
	skill: <FiBookOpen />,
	read: <FiFileText />,
	write: <FiEdit3 />,
	edit: <FiEdit2 />,
	grep: <FiSearch />,
	find: <FiCompass />,
	codemode: <FiZap />,
	eval: <FiCode />,
	lsp: <FiCode />,
	tool_search: <FiSearch />,
	conversation: <FiUsers />,
	delegate_task: <FiLayers />,
	present_files: <FiPackage />,
	browser_search: <FiSearch />,
	browser_use: <FiGlobe />,
	ask_user_question: <FiHelpCircle />,
	conversation_read: <FiMessageSquare />,
};

export function ToolInspectorModal() {
	const state = useToolInspectorState();
	if (!state || typeof document === "undefined") return null;
	return <ToolInspectorPortal state={state} />;
}

/**
 * 详情弹窗自己的叠栈层号要罩住里面的所有子浮层：用一个 fixed 壳子开 stacking context，
 * 内部背景层/全屏视图就算写了 z-index 100000+ 也只在这个壳子里排序。
 */
function ToolInspectorPortal({ state }: { state: ToolInspectorState }) {
	const zIndex = useOverlayZIndex();
	return createPortal(
		<div className="overlay-layer" style={{ zIndex }}>
			<ToolInspectorRouter state={state} />
		</div>,
		document.body,
	);
}

function ToolInspectorRouter({ state }: { state: ToolInspectorState }) {
	const [isMaximized, setIsMaximized] = useState(false);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				closeToolInspector();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	const onToggleMaximize = () => setIsMaximized((prev) => !prev);

	if (state.isThinking) {
		return <ThinkingInspectorDialog state={state} isMaximized={isMaximized} onToggleMaximize={onToggleMaximize} />;
	}

	const name = state.name || "";

	if (name === "edit" || name === "write" || name === "patch") {
		return <FileDiffInspectorDialog state={state} isMaximized={isMaximized} onToggleMaximize={onToggleMaximize} />;
	}

	if (name === "bash") {
		return <BashInspectorDialog state={state} isMaximized={isMaximized} onToggleMaximize={onToggleMaximize} />;
	}

	if (name === "read" || name === "ls" || name === "grep" || name === "find" || name === "tool_search") {
		return (
			<ReadInspectorDialog
				state={state}
				isMaximized={isMaximized}
				onToggleMaximize={onToggleMaximize}
				toolIcon={TOOL_ICONS[name] ?? <FiFileText />}
			/>
		);
	}

	return (
		<GenericInspectorDialog
			state={state}
			isMaximized={isMaximized}
			onToggleMaximize={onToggleMaximize}
			toolIcon={TOOL_ICONS[name] ?? <FiPackage />}
		/>
	);
}
