import { useEffect, useRef } from "react";
import { FiCheck, FiCopy, FiCpu, FiMaximize2, FiMinimize2, FiX } from "react-icons/fi";
import { useCopyFeedback } from "../../use-copy-feedback";
import { useT } from "../../i18n";
import { closeToolInspector, type ToolInspectorState } from "../../tool-inspector-state";
import { Markdown } from "../../components/Markdown";
import { InspectorTimeText } from "./inspector-shared";

export function ThinkingInspectorDialog({
	state,
	isMaximized,
	onToggleMaximize,
}: {
	state: ToolInspectorState;
	isMaximized: boolean;
	onToggleMaximize: () => void;
}) {
	const t = useT();
	const { copy, copied } = useCopyFeedback({ duration: 1200 });
	const text = state.thinking || state.output || "";
	const chars = text.length;
	const lines = text ? text.split("\n").length : 0;
	const bodyRef = useRef<HTMLDivElement>(null);
	const stickRef = useRef(true);
	useEffect(() => {
		stickRef.current = true;
	}, [state.toolCallId]);
	useEffect(() => {
		if (!state.streaming) return;
		const el = bodyRef.current;
		if (!el || !stickRef.current) return;
		el.scrollTop = el.scrollHeight;
	}, [text, state.streaming]);

	return (
		<div
			className={`tool-inspector-backdrop pi-we-inspector-backdrop open${isMaximized ? " is-maximized" : ""}`}
			onClick={(e) => {
				if (e.target === e.currentTarget) closeToolInspector();
			}}
		>
			<div
				className={`tool-inspector-dialog pi-we-inspector-dialog is-file-diff${isMaximized ? " is-maximized" : ""}`}
				role="dialog"
				aria-modal="true"
			>
				<div className="file-diff-inspector-header" onDoubleClick={onToggleMaximize}>
					<div className="file-diff-inspector-title-group">
						<FiCpu className="file-diff-file-icon" />
						<span className="file-diff-path">{t("toolInspectorThinkingSection").replace(/^💭\s*/, "")}</span>
						<span className="file-diff-lang">{t("toolInspectorStats", { chars, lines })}</span>
						<span className={`file-diff-status-pill ${state.streaming ? "run" : "ok"}`}>
							{state.streaming ? t("toolInspectorThinkingStatusRunning") : t("toolInspectorThinkingStatusDone")}
						</span>
					</div>

					<div className="file-diff-inspector-actions">
						<button
							type="button"
							className={`file-diff-action-btn${copied ? " copied" : ""}`}
							title={copied ? t("toolInspectorCopied") : t("toolInspectorCopyAll")}
							onClick={(e) => {
								e.stopPropagation();
								void copy(text);
							}}
						>
							{copied ? <FiCheck /> : <FiCopy />}
						</button>
						<button
							type="button"
							className="file-diff-action-btn"
							title={isMaximized ? t("diffRestoreScreen") : t("diffFullscreen")}
							onClick={(e) => {
								e.stopPropagation();
								onToggleMaximize();
							}}
						>
							{isMaximized ? <FiMinimize2 /> : <FiMaximize2 />}
						</button>
						<button
							type="button"
							className="file-diff-action-btn"
							title={`${t("close")} (ESC)`}
							onClick={(e) => {
								e.stopPropagation();
								closeToolInspector();
							}}
						>
							<FiX />
						</button>
					</div>
				</div>

				<div
					className="file-diff-inspector-body"
					ref={bodyRef}
					onWheel={(e) => {
						if (e.deltaY < 0) stickRef.current = false;
						else if (e.deltaY > 0 && bodyRef.current) {
							const el = bodyRef.current;
							if (el.scrollHeight - el.scrollTop - el.clientHeight < 32) stickRef.current = true;
						}
					}}
					onScroll={(e) => {
						const el = e.currentTarget;
						if (el.scrollHeight - el.scrollTop - el.clientHeight < 24) stickRef.current = true;
					}}
				>
					<div className="thinking-inspector-content">
						{text ? (
							<div className="markdown thinking-markdown">
								<Markdown text={text} />
								{state.streaming && <span className="stream-cursor" />}
							</div>
						) : (
							<div className="diff-empty-tip">{t("toolInspectorEmptyThinking")}</div>
						)}
					</div>
				</div>

				<div className="file-diff-inspector-footer">
					<div className="file-diff-footer-status">
						<span className="file-diff-status-icon">💭</span>
						<span className="file-diff-status-text">
							{state.streaming
								? t("toolInspectorThinkingFooterRunning")
								: t("toolInspectorThinkingFooterLines", { lines })}
						</span>
					</div>
					<div className="file-diff-footer-meta">
						<InspectorTimeText state={state} />
					</div>
				</div>
			</div>
		</div>
	);
}
