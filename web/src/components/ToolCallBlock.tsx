import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
	FiArchive,
	FiArrowRight,
	FiBookOpen,
	FiBox,
	FiCheck,
	FiCheckCircle,
	FiCheckSquare,
	FiClock,
	FiCode,
	FiCompass,
	FiCopy,
	FiCpu,
	FiDatabase,
	FiEdit2,
	FiEdit3,
	FiFilePlus,
	FiFileText,
	FiFolder,
	FiGitBranch,
	FiGlobe,
	FiHelpCircle,
	FiImage,
	FiLayers,
	FiLock,
	FiMail,
	FiMessageSquare,
	FiMinus,
	FiPackage,
	FiSearch,
	FiServer,
	FiSquare,
	FiTerminal,
	FiTool,
	FiUsers,
	FiX,
	FiZap,
} from "react-icons/fi";
import { useT } from "../i18n";
import { parseAgentBotDraftDetail } from "./BotDraftInlineCard";
import { isFlowMode } from "../tool-inspector-state";
import { CollapsibleHead } from "./CollapsibleHead";
import { HalfRingSpinner } from "./HalfRingSpinner";
import {
	parseCodemodeArgs,
	parseDelegateArgs,
	parseQuestionnaireArgs,
	resolveToolHeadline,
	toolArgHints,
} from "../tool-args";
import { PRESENT_FILES_TOOL_NAME } from "../../../server/tool-manager.js";
import { useCopyFeedback } from "../use-copy-feedback";
import { parseFileMutationArgs } from "../file-diff";
import { bgTaskEntriesFromToolResult } from "../bg-task-registry";
import { ToolCallBody } from "../features/toolcall/ToolCallBody";
import { ToolCallCapsule } from "../features/toolcall/ToolCallCapsule";
import { ToolCallImages } from "../features/toolcall/ToolCallImages";
import {
	extractToolResultText,
	filterValidImageBlocks,
	hasToolResultMarkdown,
	openToolCallContextMenu,
	openToolCallInspector,
	resolveToolStatusState,
	tryOpenPresentPreview,
	useToolInspectorLiveSync,
} from "../features/toolcall/toolcall-helpers";
import type { ToolCallBlockProps } from "../features/toolcall/toolcall-types";

export { CodemodeCard } from "../features/toolcall/CodemodeCard";
export { DelegateBrief, TerminalCommand, ToolSearchDetails } from "../features/toolcall/ToolCallSubcards";
export { formatDuration } from "../features/toolcall/toolcall-helpers";
export type { ToolCallBlockProps, ToolView } from "../features/toolcall/toolcall-types";

const TOOL_ICONS: Record<string, ReactNode> = {
	bash: <FiTerminal />,
	bg_task: <FiLayers />,
	delegate_task: <FiLayers />,
	conversation: <FiUsers />,
	read: <FiFileText />,
	write: <FiEdit3 />,
	edit: <FiEdit2 />,
	patch: <FiFilePlus />,
	grep: <FiSearch />,
	find: <FiCompass />,
	ls: <FiFolder />,
	codemode: <FiZap />,
	eval: <FiCode />,
	lsp: <FiCode />,
	tool_search: <FiSearch />,
	load_tools: <FiPackage />,
	ask_user_question: <FiHelpCircle />,
	[PRESENT_FILES_TOOL_NAME]: <FiImage />,
	browser_page: <FiGlobe />,
	conversation_read: <FiMessageSquare />,
	claim_files: <FiLock />,
	plan_update: <FiCheckSquare />,
	skill: <FiBookOpen />,
	schedule: <FiClock />,
	agent_bot: <FiCpu />,
	compact_context: <FiArchive />,
	mcp_manage: <FiBox />,
	sandbox: <FiBox />,
	worktree: <FiGitBranch />,
	sftp: <FiServer />,
	mail: <FiMail />,
	obs_recall: <FiDatabase />,
};

const DEFAULT_TOOL_ICON: ReactNode = <FiTool />;

const TOOL_ICON_CLASSES: Record<string, string> = {
	bash: "toolcall-icon tc-tone-exec",
	bg_task: "toolcall-icon tc-tone-exec",
	sftp: "toolcall-icon tc-tone-exec",
	read: "toolcall-icon tc-tone-read",
	ls: "toolcall-icon tc-tone-read",
	conversation_read: "toolcall-icon tc-tone-read",
	obs_recall: "toolcall-icon tc-tone-read",
	write: "toolcall-icon tc-tone-edit",
	edit: "toolcall-icon tc-tone-edit",
	patch: "toolcall-icon tc-tone-edit",
	claim_files: "toolcall-icon tc-tone-edit",
	grep: "toolcall-icon tc-tone-search",
	find: "toolcall-icon tc-tone-search",
	tool_search: "toolcall-icon tc-tone-search",
	load_tools: "toolcall-icon tc-tone-search",
	codemode: "toolcall-icon tc-tone-code",
	eval: "toolcall-icon tc-tone-code",
	lsp: "toolcall-icon tc-tone-code",
	skill: "toolcall-icon tc-tone-code",
	compact_context: "toolcall-icon tc-tone-code",
	delegate_task: "toolcall-icon tc-tone-agent",
	conversation: "toolcall-icon tc-tone-agent",
	worktree: "toolcall-icon tc-tone-agent",
	plan_update: "toolcall-icon tc-tone-agent",
	schedule: "toolcall-icon tc-tone-agent",
	agent_bot: "toolcall-icon tc-tone-agent",
	ask_user_question: "toolcall-icon tc-tone-ui",
	[PRESENT_FILES_TOOL_NAME]: "toolcall-icon tc-tone-ui",
	browser_page: "toolcall-icon tc-tone-ui",
	mail: "toolcall-icon tc-tone-ui",
	mcp_manage: "toolcall-icon tc-tone-ui",
	sandbox: "toolcall-icon tc-tone-ui",
};

const DEFAULT_TOOL_ICON_CLASS = "toolcall-icon tc-tone-default";

function toolIcon(name: string): ReactNode {
	return TOOL_ICONS[name] ?? DEFAULT_TOOL_ICON;
}

function toolIconClass(name: string): string {
	return TOOL_ICON_CLASSES[name] ?? DEFAULT_TOOL_ICON_CLASS;
}

const ToolCallCard = memo(function ToolCallCard({
	block,
	view,
	onKillBash,
	wrap = true,
	showImages = true,
	forceOpen = false,
	uiContextToolCall,
	uiToolCardFooter,
	onUiAction,
	rootRef,
}: ToolCallBlockProps & { rootRef: React.RefObject<HTMLDivElement | null> }) {
	const t = useT();
	const [open, setOpen] = useState<boolean | null>(null);
	const isPresent = block.name === PRESENT_FILES_TOOL_NAME;
	const botDraftDetail = useMemo(
		() => (block.name === "agent_bot" ? parseAgentBotDraftDetail(view.result?.details) : null),
		[block.name, view.result?.details],
	);
	const expanded = open ?? (isPresent || Boolean(botDraftDetail) ? true : wrap);
	const shown = expanded || forceOpen;
	const { copied, copy } = useCopyFeedback({ duration: 1200 });

	const isBash = block.name === "bash";
	const durationMsRef = useRef<number | undefined>(undefined);
	const statusDuration = view.status?.durationMs;
	const resultDuration = (view.result as unknown as { durationMs?: number } | undefined)?.durationMs;
	useEffect(() => {
		if (statusDuration !== undefined) durationMsRef.current = statusDuration;
		if (typeof resultDuration === "number") durationMsRef.current = resultDuration;
	}, [statusDuration, resultDuration]);

	const status = resolveToolStatusState({
		view,
		t,
		persistedDurationMs: durationMsRef.current,
	});
	const { running, done, waitingModel, isError, statusClass, statusLabel, duration, durationMs, timeRange, exitHint } =
		status;
	const isBashRunning = isBash && (running || !view.result);

	const output = useMemo(() => {
		if (!shown) return "";
		return extractToolResultText(view, t).output;
	}, [shown, view, t]);

	const bgTaskEntries = useMemo(
		() => bgTaskEntriesFromToolResult({ toolName: block.name, details: view.result?.details, text: output }),
		[block.name, view.result?.details, output],
	);
	const hasBgCluster = bgTaskEntries.length > 0;

	const resultImages = useMemo(() => {
		if (!showImages) return [];
		return filterValidImageBlocks(view.result);
	}, [showImages, view.result]);

	const isDelegate = block.name === "delegate_task";
	const delegateArgs = useMemo(() => {
		if (!isDelegate || !shown) return {};
		return parseDelegateArgs(block.argumentsText);
	}, [isDelegate, shown, block.argumentsText]);

	const isCodemode = block.name === "codemode";
	const codemodeArgs = useMemo(
		() => (isCodemode && shown ? parseCodemodeArgs(block.argumentsText) : null),
		[isCodemode, shown, block.argumentsText],
	);

	const isQuestionnaire = block.name === "ask_user_question";
	const questionnaireArgs = useMemo(
		() => (isQuestionnaire && shown ? parseQuestionnaireArgs(block.argumentsText) : null),
		[isQuestionnaire, shown, block.argumentsText],
	);

	const isFileChange = block.name === "edit" || block.name === "write" || block.name === "patch";
	const fileChangeData = useMemo(() => {
		if (!isFileChange) return null;
		return parseFileMutationArgs(block.name, block.argumentsText, view.result?.details, output);
	}, [isFileChange, block.name, block.argumentsText, view.result?.details, output]);

	const hasImages = resultImages.length > 0;
	const hasMarkdown = useMemo(() => hasToolResultMarkdown(view.result?.content), [view.result?.content]);

	const detailsConv =
		isDelegate && view.result && typeof view.result.details === "object" && view.result.details !== null
			? ((view.result.details as Record<string, unknown>).convId as string | undefined)
			: undefined;

	const delegateConvId = useMemo(() => {
		if (!isDelegate) return undefined;
		if (detailsConv) return detailsConv;
		const text = view.result?.content?.[0];
		if (text && typeof text === "object" && "text" in text && typeof (text as { text: unknown }).text === "string") {
			return /sa-[0-9a-f]{8}/.exec((text as { text: string }).text)?.[0];
		}
		return undefined;
	}, [isDelegate, detailsConv, view.result?.content]);

	const hints = toolArgHints(block.argumentsText);
	const bashCommand = block.name === "bash" ? hints.command : undefined;
	const headline = resolveToolHeadline({
		name: block.name,
		argumentsText: block.argumentsText,
		hints,
		isCollapsed: !shown,
	});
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

	const copyArgs = () => {
		if (block.argumentsText) {
			void copy(block.argumentsText);
		}
	};

	const onHeadContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
		const el = e.target;
		if (el instanceof Element && el.closest("pre, code, a, input, textarea, [contenteditable='true']")) return;
		const sel = window.getSelection?.();
		if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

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

	const handleOpenInspector = () => {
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

	const handleFlowClick = (e?: React.MouseEvent | React.KeyboardEvent) => {
		if (isPresent && !e?.altKey) {
			if (tryOpenPresentPreview(block.argumentsText, view.result?.details)) {
				return;
			}
		}
		handleOpenInspector();
	};

	const handleToggle = () => {
		if (isFlowMode(rootRef.current)) {
			handleFlowClick();
			return;
		}
		setOpen(!expanded);
	};

	const isFlow = false;

	return (
		<div
			ref={rootRef}
			className={`toolcall ${statusClass}${resultImages.length > 0 ? " has-images" : ""}`}
			onClick={(e) => {
				if (!isFlowMode(rootRef.current)) return;
				const target = e.target as HTMLElement | null;
				if (
					target?.closest("button, a, .toolcall-kill, .toolcall-open, .toolcall-image, .file-diff-action-btn, .btn-tag")
				) {
					return;
				}
				e.preventDefault();
				e.stopPropagation();
				handleFlowClick(e);
			}}
		>
			<CollapsibleHead
				open={!isFlow && shown}
				headClassName="toolcall-head"
				toggleClassName="toolcall-toggle"
				titleText={shown ? t("collapseMsg") : t("expandMsg")}
				onToggle={handleToggle}
				onHeadContextMenu={onHeadContextMenu}
				icon={toolIcon(block.name)}
				iconClassName={toolIconClass(block.name)}
				titleClassName="toolcall-name"
				after={
					<>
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
							<span
								className="toolcall-out-badge md"
								title={t("toolCallContainsMarkdown")}
								aria-label="markdown output"
							>
								<FiFileText />
							</span>
						)}
						{duration && (
							<span
								className="toolcall-duration toolcall-timeout"
								style={{ marginLeft: -2, fontFamily: "var(--mono)" }}
								title={exitHint ? `${statusLabel} · ${exitHint}` : statusLabel}
							>
								{duration}
							</span>
						)}
						{headline && (
							<span className={headline.className} title={headline.title ?? headline.text}>
								{headline.prefix}
								{headline.text}
							</span>
						)}
						{fileChangeData && (fileChangeData.stats.additions > 0 || fileChangeData.stats.deletions > 0) && (
							<span
								className="toolcall-diff-badge"
								title={`+${fileChangeData.stats.additions} -${fileChangeData.stats.deletions}`}
							>
								{fileChangeData.stats.additions > 0 && <span className="add">+{fileChangeData.stats.additions}</span>}
								{fileChangeData.stats.deletions > 0 && <span className="del">-{fileChangeData.stats.deletions}</span>}
							</span>
						)}
						{hints.timeout && <span className="toolcall-timeout">⏱ {hints.timeout}</span>}
						<span className="toolcall-spacer" />
						{isBashRunning && onKillBash && (
							<button
								type="button"
								className="toolcall-kill"
								title={t("stopBashTip")}
								onClick={(e) => {
									e.stopPropagation();
									onKillBash?.();
								}}
							>
								<FiSquare />
								<span>{t("stopBash")}</span>
							</button>
						)}
						{isDelegate && done && delegateConvId && (
							<button
								type="button"
								className="toolcall-open"
								title={t("delegateOpenSubagent")}
								onClick={(e) => {
									e.stopPropagation();
									window.dispatchEvent(
										new CustomEvent<string>("pi-web-ui:switch-conversation", { detail: delegateConvId }),
									);
								}}
							>
								<FiArrowRight />
								<span>{t("delegateOpenSubagent")}</span>
							</button>
						)}
						<button
							type="button"
							className={`chead-copy toolcall-copy${copied ? " copied" : ""}`}
							title={t("copyArgs")}
							aria-label={t("copyArgs")}
							onClick={(e) => {
								e.stopPropagation();
								copyArgs();
							}}
						>
							{copied ? <FiCheckCircle /> : <FiCopy />}
						</button>
					</>
				}
			>
				{block.name}
			</CollapsibleHead>
			<ToolCallImages images={resultImages} />
			{!isFlow && shown && (
				<ToolCallBody
					block={block}
					view={view}
					output={output}
					status={status}
					isDelegate={isDelegate}
					delegateArgs={delegateArgs}
					isCodemode={isCodemode}
					codemodeArgs={codemodeArgs}
					isQuestionnaire={isQuestionnaire}
					questionnaireArgs={questionnaireArgs}
					isFileChange={isFileChange}
					bashCommand={bashCommand}
					hasBgCluster={hasBgCluster}
					bgTaskEntries={bgTaskEntries}
					hasBotDraftDetail={Boolean(botDraftDetail)}
					uiToolCardFooter={uiToolCardFooter}
					onUiAction={onUiAction}
					onOpenInspector={handleOpenInspector}
				/>
			)}
		</div>
	);
});

export const ToolCallBlock = memo(function ToolCallBlock(props: ToolCallBlockProps) {
	const rootRef = useRef<HTMLDivElement>(null);
	const isFlow = isFlowMode(rootRef.current);

	if (isFlow) {
		return (
			<ToolCallCapsule
				block={props.block}
				view={props.view}
				isPresent={props.block.name === PRESENT_FILES_TOOL_NAME}
				icon={toolIcon(props.block.name)}
				iconClassName={toolIconClass(props.block.name)}
				onKillBash={props.onKillBash}
				uiContextToolCall={props.uiContextToolCall}
				onUiAction={props.onUiAction}
				rootRef={rootRef}
			/>
		);
	}
	return <ToolCallCard {...props} rootRef={rootRef} />;
});
