import { useEffect, useRef } from "react";
import { FiClock } from "react-icons/fi";
import type { UiToolCallBlock } from "../../types";
import { formatDuration as formatDurationShared, formatTimeFull } from "../../tool-time";
import { useT } from "../../i18n";
import { slotIcon } from "../../components/Message";
import type { UiSlotEntry } from "../../ui-slots";
import type { parseCodemodeArgs, parseDelegateArgs, parseQuestionnaireArgs } from "../../tool-args";
import { QuestionnaireCard } from "../../components/QuestionnaireCard";
import { FileChangeCard } from "../../components/FileChangeCard";
import { BgTaskCluster } from "../../components/BgTaskCluster";
import type { BgTaskEntry } from "../../bg-task-entry";
import { CodemodeCard } from "./CodemodeCard";
import { DelegateBrief, TerminalCommand, ToolSearchDetails } from "./ToolCallSubcards";
import type { ToolStatusState } from "./toolcall-helpers";
import type { ToolView } from "./toolcall-types";

export function ToolCallBody({
	block,
	view,
	output,
	status,
	isDelegate,
	delegateArgs,
	isCodemode,
	codemodeArgs,
	isQuestionnaire,
	questionnaireArgs,
	isFileChange,
	bashCommand,
	hasBgCluster,
	bgTaskEntries,
	hasBotDraftDetail,
	uiToolCardFooter,
	onUiAction,
	onOpenInspector,
}: {
	block: UiToolCallBlock;
	view: ToolView;
	output: string;
	status: ToolStatusState;
	isDelegate: boolean;
	delegateArgs: ReturnType<typeof parseDelegateArgs>;
	isCodemode: boolean;
	codemodeArgs: ReturnType<typeof parseCodemodeArgs> | null;
	isQuestionnaire: boolean;
	questionnaireArgs: ReturnType<typeof parseQuestionnaireArgs> | null;
	isFileChange: boolean;
	bashCommand?: string;
	hasBgCluster: boolean;
	bgTaskEntries: BgTaskEntry[];
	hasBotDraftDetail: boolean;
	uiToolCardFooter?: UiSlotEntry[];
	onUiAction?: (item: UiSlotEntry, value?: string) => void;
	onOpenInspector: () => void;
}) {
	const t = useT();
	const outputPreRef = useRef<HTMLPreElement>(null);
	const outputStickRef = useRef(true);
	const { running, waitingModel, isError, timeRange } = status;

	useEffect(() => {
		if ((running || waitingModel) && outputStickRef.current && outputPreRef.current) {
			outputPreRef.current.scrollTop = outputPreRef.current.scrollHeight;
		}
	}, [output, running, waitingModel]);

	return (
		<div className="toolcall-body">
			{isDelegate ? (
				<DelegateBrief args={delegateArgs} />
			) : isCodemode && codemodeArgs?.code ? (
				<CodemodeCard
					code={codemodeArgs.code}
					options={codemodeArgs.options}
					details={view.result?.details}
					output={output}
				/>
			) : isQuestionnaire && questionnaireArgs ? (
				<QuestionnaireCard
					questions={questionnaireArgs.questions}
					details={view.result?.details}
					output={output}
					isError={isError}
					waiting={running || waitingModel}
				/>
			) : isFileChange ? (
				<FileChangeCard
					toolName={block.name}
					argumentsText={block.argumentsText}
					details={view.result?.details}
					output={output}
					isError={isError}
					onOpenInspector={onOpenInspector}
				/>
			) : (
				block.argumentsText && (
					<div className="toolcall-args">
						{bashCommand ? <TerminalCommand command={bashCommand} /> : <pre>{block.argumentsText}</pre>}
					</div>
				)
			)}
			{block.name === "tool_search" && <ToolSearchDetails details={view.result?.details} />}
			{hasBgCluster && (
				<BgTaskCluster entries={bgTaskEntries} rawOutput={output} isError={isError} running={running || waitingModel} />
			)}
			{output.length > 0 && !(isQuestionnaire && questionnaireArgs) && !hasBotDraftDetail && !hasBgCluster && (
				<div className="toolcall-output">
					<div className="toolcall-output-label">
						{isError ? t("errorOutput") : t("output")}
						{(running || waitingModel) && <span className="cursor" />}
					</div>
					<pre
						ref={outputPreRef}
						onWheel={(e) => {
							if (e.deltaY < 0) {
								outputStickRef.current = false;
							} else if (e.deltaY > 0 && outputPreRef.current) {
								const el = outputPreRef.current;
								if (el.scrollHeight - el.scrollTop - el.clientHeight < 32) {
									outputStickRef.current = true;
								}
							}
						}}
						onScroll={(e) => {
							const el = e.currentTarget;
							if (el.scrollHeight - el.scrollTop - el.clientHeight < 24) {
								outputStickRef.current = true;
							}
						}}
					>
						{output}
					</pre>
				</div>
			)}
			{running && output.length === 0 && (
				<div className="toolcall-waiting">
					<span className="cursor" /> {t("waitingOutput")}
				</div>
			)}
			{waitingModel && output.length === 0 && (
				<div className="toolcall-waiting">
					<span className="cursor" /> {t("waitingModel")}
				</div>
			)}
			{(timeRange.start !== undefined || timeRange.end !== undefined) && (
				<div className="toolcall-time-footer">
					<FiClock className="toolcall-time-icon" />
					<span className="toolcall-time-text">
						{timeRange.start !== undefined && timeRange.end !== undefined && timeRange.durationMs !== undefined
							? t("toolTimeRange", {
									start: formatTimeFull(timeRange.start),
									end: formatTimeFull(timeRange.end),
									duration: formatDurationShared(timeRange.durationMs),
								})
							: timeRange.end !== undefined
								? formatTimeFull(timeRange.end)
								: timeRange.start !== undefined
									? formatTimeFull(timeRange.start)
									: ""}
					</span>
				</div>
			)}
			{uiToolCardFooter && uiToolCardFooter.length > 0 && (
				<div className="toolcall-footer">
					{uiToolCardFooter
						.filter((e) => e && e.hidden !== true)
						.map((entry, idx) => {
							const label = entry.label || entry.id;
							if (entry.kind === "badge") {
								return (
									<span key={`${entry.id}#${idx}`} className="toolcall-footer-badge" title={label}>
										{entry.badge ?? label}
									</span>
								);
							}
							return (
								<button
									key={`${entry.id}#${idx}`}
									type="button"
									className="toolcall-footer-item"
									title={label}
									onClick={() => onUiAction?.(entry)}
								>
									{entry.icon && slotIcon(entry.icon)}
									<span>{label}</span>
								</button>
							);
						})}
				</div>
			)}
		</div>
	);
}
