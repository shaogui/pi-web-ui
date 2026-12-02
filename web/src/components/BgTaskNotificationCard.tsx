import { useState } from "react";
import { FiCheckCircle, FiChevronDown, FiChevronRight, FiCopy } from "react-icons/fi";
import type { BgTaskEntry } from "../bg-task-entry";
import { bgTaskStatusDotClass, bgTaskStatusKey } from "../bg-task-entry";
import { openFilePreview } from "../file-preview-bridge";
import { useT } from "../i18n";
import { useCopyFeedback } from "../use-copy-feedback";

/**
 * `background-task-notification` 的聊天卡片：把插件那条给模型看的 XML 正文换成
 * 「任务名 + 状态 + 输出文件」的结构化通知。展开才显示 summary/guidance 原文。
 * 数据由 `bg-task-notification` 归一，这里只负责长什么样。
 */
export function BgTaskNotificationCard({ task }: { task: BgTaskEntry }) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const { copied, copy } = useCopyFeedback({ duration: 1200 });
	const statusLabel = t(bgTaskStatusKey(task.status));
	const detailLines: { label: string; value: string }[] = [];
	if (task.summary) detailLines.push({ label: t("bgTaskSummary"), value: task.summary });
	if (task.guidance) detailLines.push({ label: t("bgTaskGuidance"), value: task.guidance });

	return (
		<div className={`bgn bgn-${task.status}`} data-bg-task-id={task.id}>
			<div className="bgn-head">
				<button
					type="button"
					className="bgn-toggle"
					aria-expanded={open}
					disabled={detailLines.length === 0}
					title={detailLines.length === 0 ? statusLabel : open ? t("collapseMsg") : t("expandMsg")}
					onClick={() => setOpen((v) => !v)}
				>
					{detailLines.length > 0 ? (
						<span className="bgn-caret" aria-hidden>
							{open ? <FiChevronDown /> : <FiChevronRight />}
						</span>
					) : (
						<span className="bgn-caret" aria-hidden />
					)}
					<span className={bgTaskStatusDotClass(task.status)} aria-hidden />
					<span className="bgn-name" title={task.name}>
						{task.name}
					</span>
					<span className="bgn-id">{task.id}</span>
					<span className={`bgn-status ${task.status}`}>{statusLabel}</span>
					{task.exitCode !== undefined && task.status !== "completed" && (
						<span className="bgn-exit">{t("exitCode", { code: task.exitCode })}</span>
					)}
				</button>
				{task.outputPath && (
					<button
						type="button"
						className="bgn-copy"
						title={copied ? t("copied") : t("bgTaskCopyPath")}
						aria-label={copied ? t("copied") : t("bgTaskCopyPath")}
						onClick={() => {
							void copy(task.outputPath);
						}}
					>
						{copied ? <FiCheckCircle /> : <FiCopy />}
					</button>
				)}
			</div>
			{task.command && (
				<div className="bgn-command" title={task.command}>
					<span className="bgn-prompt" aria-hidden>
						$
					</span>
					<code>{task.command}</code>
				</div>
			)}
			{task.outputPath && (
				<div className="bgn-output">
					<button
						type="button"
						className="bgn-path"
						title={`${t("bgTaskOpenOutput")}\n${task.outputPath}`}
						onClick={() =>
							openFilePreview({ path: task.outputPath, name: task.outputPath.split(/[\\/]/).pop() || task.name })
						}
					>
						{task.outputPath}
					</button>
				</div>
			)}
			{task.error && <pre className="bgn-error">{task.error}</pre>}
			{open && detailLines.length > 0 && (
				<div className="bgn-detail">
					{detailLines.map((line) => (
						<div key={line.label} className="bgn-detail-row">
							<span className="bgn-detail-label">{line.label}</span>
							<span className="bgn-detail-value">{line.value}</span>
						</div>
					))}
				</div>
			)}
		</div>
	);
}
