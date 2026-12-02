import { memo, useState } from "react";
import type { BgTaskEntry } from "../bg-task-entry";
import { bgTaskStatusDotClass, bgTaskStatusKey } from "../bg-task-entry";
import { useT } from "../i18n";

/**
 * 聊天里那一条任务的紧凑卡片。
 *
 * 入参是 `BgTaskEntry`（与面板、对话级任务列表**同一种条目**），不再是「正文正则解出来的 snapshot」：
 * 老转录没有 details 时由 `bgTaskEntriesFromText()` 兑底成同一种条目，渲染层不需要知道区别。
 */
const MAX_ROWS = 50;

const Row = memo(function Row({ task }: { task: BgTaskEntry }) {
	const t = useT();
	const exitText = task.exitCode !== undefined && task.exitCode !== 0 ? `exit=${task.exitCode}` : "";
	const detail = task.error || task.command || "";
	const label = [
		`${task.id} ${t(bgTaskStatusKey(task.status))}${task.exitCode !== undefined ? ` exit=${task.exitCode}` : ""}`,
		task.name ? `— ${task.name}` : "",
		task.outputPath,
	].filter(Boolean);
	return (
		<div className="bgc-row" title={label.join("\n")}>
			<span className={bgTaskStatusDotClass(task.status)} aria-hidden />
			<span className="bgc-id">{task.id}</span>
			<span className="bgc-status">{t(bgTaskStatusKey(task.status))}</span>
			{exitText && <span className="bgc-exit">{exitText}</span>}
			{detail && <span className="bgc-name">{task.name || detail || task.outputPath}</span>}
		</div>
	);
});

export interface BgTaskClusterProps {
	entries: BgTaskEntry[];
	rawOutput: string;
	isError?: boolean;
	running?: boolean;
}

export const BgTaskCluster = memo(function BgTaskCluster({
	entries,
	rawOutput,
	isError = false,
	running = false,
}: BgTaskClusterProps) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const [showRaw, setShowRaw] = useState(false);

	if (entries.length === 0) return null;

	const runningCount = entries.filter((entry) => entry.status === "running").length;
	const total = entries.length;
	const truncated = total > MAX_ROWS;
	const rows = truncated ? entries.slice(0, MAX_ROWS) : entries;
	const countText = truncated ? `${rows.length}/${total}` : String(total);
	const summary =
		runningCount > 0
			? t("bgTasksRunning", { count: countText, running: runningCount })
			: t("bgTasksSummary", { count: countText });

	return (
		<div className="bgc">
			<div className="bgc-head">
				<button
					type="button"
					className="bgc-toggle"
					onClick={() => setOpen((v) => !v)}
					aria-expanded={open}
					title={t("expandMsg")}
				>
					<span className="bgc-caret" aria-hidden>
						{open ? "▾" : "▸"}
					</span>
					<span className="bgc-title">◉ {t("bgTasksTitle")}</span>
					<span className="bgc-count">{summary}</span>
				</button>
				<button type="button" className="bgc-raw-btn" onClick={() => setShowRaw((v) => !v)} aria-pressed={showRaw}>
					{showRaw ? t("bgTasksHideRaw") : t("bgTasksRaw")}
				</button>
			</div>
			{open && (
				<div className="bgc-list" role="list">
					{rows.map((task) => (
						<Row key={task.id} task={task} />
					))}
				</div>
			)}
			{showRaw && (
				<div className="toolcall-output bgc-raw">
					<div className="toolcall-output-label">
						{isError ? t("errorOutput") : t("output")}
						{running && <span className="cursor" />}
					</div>
					<pre>{rawOutput}</pre>
				</div>
			)}
		</div>
	);
});
