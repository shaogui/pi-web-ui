import { type CSSProperties, type ReactNode } from "react";
import {
	FiArrowDown,
	FiArrowUp,
	FiCheck,
	FiChevronDown,
	FiChevronLeft,
	FiCommand,
	FiCpu,
	FiGitBranch,
	FiRefreshCw,
	FiTerminal,
	FiTrash2,
	FiX,
	FiZap,
} from "react-icons/fi";
import type { ChatState } from "../use-chat";
import { COMMIT_RECALL_INITIAL, cycleCommitRecall } from "../scm-commit-history";
import { isZhLocale, useI18n, useT } from "../i18n";
import { useAppField } from "../app-globals";
import type { UiSlotEntry } from "../ui-slots";
import { renderMergedToolbar } from "../slot-toolbar";
import { Dropdown } from "./Dropdown";
import { ScmChangesList } from "./scm/ScmChangesList";
import { ScmCommandPalette } from "./scm/ScmCommandPalette";
import "../scm-panel.css";

import { renderDiff, renderSideBySide } from "../features/scm/ScmDiffRender";
import { useScmController, type ScmTerminalBridge } from "../features/scm/use-scm-controller";

interface ScmPanelProps {
	chat: ChatState;
	terminal: ScmTerminalBridge;
	active: boolean;
	onSwitchToTerminal: () => void;
	uiScmToolbar?: UiSlotEntry[];
	onUiAction?: (item: UiSlotEntry) => void;
	onClose?: () => void;
}

export function ScmPanel({
	chat,
	terminal,
	active,
	onSwitchToTerminal,
	uiScmToolbar,
	onUiAction,
	onClose,
}: ScmPanelProps) {
	const t = useT();
	const { locale } = useI18n();
	const tabs = useAppField("tabs");
	// `git` tab 未启用的实例（KEEL_TABS）上，服务端会拒 `scm_data` 系列请求；
	// 客户端不再“发出去等一辈子”，而是直接说清楚（issue #980）。
	const gitTabEnabled = !tabs || tabs.includes("git");
	const gitTabDisabledText = isZhLocale(locale)
		? "Git 页面未在此实例启用（KEEL_TABS）"
		: "The Git tab is not enabled on this instance (KEEL_TABS)";
	const busyTimeoutText = isZhLocale(locale)
		? "查询超时：服务端没有回应"
		: "Query timed out — the server did not reply";
	const {
		status,
		branches,
		branchMenuOpen,
		setBranchMenuOpen,
		statMap,
		viewMode,
		setViewMode,
		paletteOpen,
		setPaletteOpen,
		history,
		selectedCommit,
		setSelectedCommit,
		commitDetail,
		commitLoading,
		selected,
		setSelected,
		fileDiff,
		diffLoading,
		busy,
		historyLoading,
		error,
		setError,
		notRepo,
		genLoading,
		genError,
		setGenError,
		sidebarWidth,
		commitMsg,
		setCommitMsg,
		stashList,
		stashLoading,
		showBlame,
		blameLines,
		blameLoading,
		blameError,
		setDiffView,
		showLineNos,
		setShowLineNos,
		isNarrow,
		historyFilter,
		setHistoryFilter,
		commitHistory,
		recallRef,
		bodyRef,
		onDividerPointerDown,
		resetSidebarWidth,
		refresh,
		showFileDiff,
		showCommitDetail,
		handleCommit,
		handleCommitAll,
		handleStage,
		handleUnstage,
		handleStageAll,
		handleUnstageAll,
		handleDiscard,
		switchBranch,
		deleteBranch,
		handlePush,
		handlePull,
		handleFetch,
		handleStashList,
		handleStashPopWithRef,
		handleStashApplyWithRef,
		handleStashDropWithRef,
		handleGenCommitMsg,
		handleBlameToggle,
		stagedSummary,
		commitTarget,
		paletteActions,
		filteredHistory,
		effectiveDiffView,
		prevFile,
		nextFile,
		fileAdd,
		fileDel,
		fileHunks,
		commitStats,
	} = useScmController({
		chat,
		terminal,
		active,
		onSwitchToTerminal,
		gitTabEnabled,
		gitTabDisabledText,
		busyTimeoutText,
	});
	const renderText = (text: string) =>
		effectiveDiffView === "side" ? renderSideBySide(text, showLineNos) : renderDiff(text);

	const SCM_DEFAULT_ORDER = [
		"host:scm-changes",
		"host:scm-history",
		"host:scm-refresh",
		"host:scm-branch",
		"host:scm-push",
		"host:scm-pull",
		"host:scm-input",
		"host:scm-genmsg",
		"host:scm-commit",
		"host:scm-commit-all",
		"host:scm-term",
	];
	const allScmEntries: UiSlotEntry[] =
		uiScmToolbar === undefined
			? SCM_DEFAULT_ORDER.map((id) => ({ id, source: "host" }) as UiSlotEntry)
			: uiScmToolbar.filter((e) => !e.hidden);
	const scmZone = (ids: string[], withPlugins: boolean): UiSlotEntry[] => {
		const set = new Set(ids);
		return allScmEntries.filter((e) => set.has(e.id) || (withPlugins && e.source !== "host"));
	};
	const scmShow = (id: string): boolean =>
		uiScmToolbar === undefined || !uiScmToolbar.some((e) => e.id === id && e.hidden);
	const scmLabel = (id: string, fallback: string): string => {
		const e = allScmEntries.find((x) => x.id === id);
		return e?.labelExplicit ? e.label : fallback;
	};
	const localBranches = branches.filter((b) => !b.remote);
	const remoteBranches = branches.filter((b) => b.remote);
	// 分标签显示当前分支；分离 HEAD / 查询中 / 非仓库都有明确文案（不再靠 select 的 placeholder）。
	const branchLabel = status
		? status.detached
			? t("scmDetached")
			: status.branch || t("scmSelectBranch")
		: t("scmSelectBranch");
	const branchDiagDisabled = notRepo || branches.length === 0;

	const scmHostNodes: Record<string, ReactNode> = {
		"host:scm-changes": (
			<button
				type="button"
				role="tab"
				aria-selected={viewMode === "changes"}
				className={viewMode === "changes" ? "active" : ""}
				onClick={() => {
					setViewMode("changes");
					setError(null);
				}}
			>
				{scmLabel("host:scm-changes", t("scmChanges"))}
			</button>
		),
		"host:scm-history": (
			<button
				type="button"
				role="tab"
				aria-selected={viewMode === "history"}
				className={viewMode === "history" ? "active" : ""}
				onClick={() => {
					setViewMode("history");
					setError(null);
				}}
			>
				{scmLabel("host:scm-history", t("scmHistory"))}
			</button>
		),
		"host:scm-refresh": (
			<button
				type="button"
				className="panel-refresh"
				title={t("scmRefreshTip")}
				disabled={busy}
				onClick={() => refresh(true)}
			>
				<FiRefreshCw className={busy ? "scm-spin" : ""} />
			</button>
		),
		"host:scm-branch": (
			<Dropdown
				open={branchMenuOpen}
				onOpenChange={(next) => setBranchMenuOpen(next && !branchDiagDisabled)}
				align="left"
				direction="down"
				portal
				caret={false}
				tip={t("scmCurrentBranch")}
				triggerClassName="gd-branch"
				className={`gd-branch-dd${branchDiagDisabled ? " disabled" : ""}`}
				trigger={
					<>
						<FiGitBranch className="gd-branch-glyph" />
						<span className="gd-branch-name">{branchLabel}</span>
						<FiChevronDown className={`gd-branch-caret${branchMenuOpen ? " up" : ""}`} />
					</>
				}
				menuClassName="gd-branch-menu"
				menuStyle={{ width: 288, maxHeight: 380 }}
			>
				<div className="dd-header">{t("scmSwitchBranch")}</div>
				{localBranches.length === 0 && <div className="gd-branch-empty">{t("scmSelectBranch")}</div>}
				{localBranches.map((b) => (
					<div key={b.name} className={`gd-branch-row${b.current ? " current" : ""}`}>
						<button
							type="button"
							className="gd-branch-pick"
							title={b.current ? t("scmCurrentBranch") : t("scmSwitchBranchTip", { branch: b.name })}
							onClick={() => switchBranch(b.name)}
						>
							<span className="gd-branch-tick">{b.current ? <FiCheck /> : null}</span>
							<span className="gd-branch-text">{b.name}</span>
						</button>
						<button
							type="button"
							className="gd-branch-del"
							title={b.current ? t("scmBranchDeleteCurrent") : t("scmBranchDeleteTip")}
							aria-label={t("scmBranchDelete")}
							disabled={b.current}
							onClick={() => deleteBranch(b.name, false)}
						>
							<FiTrash2 />
						</button>
						<button
							type="button"
							className="gd-branch-del force"
							title={b.current ? t("scmBranchDeleteCurrent") : t("scmBranchForceDeleteTip")}
							aria-label={t("scmBranchForceDelete")}
							disabled={b.current}
							onClick={() => deleteBranch(b.name, true)}
						>
							<FiZap />
						</button>
					</div>
				))}
				{remoteBranches.length > 0 && (
					<>
						<div className="dd-header">{t("scmRemoteBranches")}</div>
						{remoteBranches.map((b) => (
							<div key={b.name} className="gd-branch-row">
								<button
									type="button"
									className="gd-branch-pick"
									title={t("scmSwitchBranchTip", { branch: b.name })}
									onClick={() => switchBranch(b.name)}
								>
									<span className="gd-branch-tick" />
									<span className="gd-branch-text mono">{b.name}</span>
								</button>
							</div>
						))}
					</>
				)}
			</Dropdown>
		),
		"host:scm-push": (
			<button
				type="button"
				className={`btn${status && status.ahead > 0 ? " primary" : ""}`}
				disabled={!status || status.detached || status.upstreamGone || notRepo || status.ahead === 0}
				title={t("scmPushTip")}
				onClick={handlePush}
			>
				<FiArrowUp />
				{scmLabel("host:scm-push", t("scmPush"))}
				{status && status.ahead > 0 && <span className="scm-sync-count">↑{status.ahead}</span>}
			</button>
		),
		"host:scm-pull": (
			<button
				type="button"
				className={`btn${status && status.behind > 0 ? " primary" : ""}`}
				disabled={!status || status.detached || status.upstreamGone || notRepo || status.behind === 0}
				title={t("scmPullTip")}
				onClick={handlePull}
			>
				<FiArrowDown />
				{scmLabel("host:scm-pull", t("scmPull"))}
				{status && status.behind > 0 && <span className="scm-sync-count">↓{status.behind}</span>}
			</button>
		),
		"host:scm-input": (() => {
			const parts: string[] = [];
			if (stagedSummary.count > 0) parts.push(t("scmCommitMetaCount", { count: stagedSummary.count }));
			if (commitTarget) parts.push(commitTarget);
			const commitPlaceholder =
				parts.length > 0 ? `${t("scmCommitPlaceholder")} (${parts.join(" · ")})` : t("scmCommitPlaceholder");
			return (
				<input
					className="scm-commit-input"
					value={commitMsg}
					placeholder={commitPlaceholder}
					disabled={notRepo}
					title={commitHistory.length > 0 ? t("scmCommitHistoryTip") : undefined}
					onChange={(e) => {
						setCommitMsg(e.target.value);
						recallRef.current = COMMIT_RECALL_INITIAL;
					}}
					onKeyDown={(e) => {
						if (e.nativeEvent.isComposing) return;
						if (e.key === "Enter") {
							handleCommit();
							return;
						}
						if (e.key === "ArrowUp" || e.key === "ArrowDown") {
							const hit = cycleCommitRecall(
								commitHistory,
								recallRef.current,
								commitMsg,
								e.key === "ArrowUp" ? "up" : "down",
							);
							if (hit) {
								e.preventDefault();
								recallRef.current = hit.state;
								setCommitMsg(hit.text);
							}
						}
					}}
				/>
			);
		})(),
		"host:scm-genmsg": (
			<button
				type="button"
				className="btn"
				disabled={genLoading || notRepo || !status || status.files.length === 0}
				title={t("scmGenMsgTip")}
				onClick={handleGenCommitMsg}
			>
				<FiCpu className={genLoading ? "scm-spin" : ""} />
				{genLoading ? t("scmGenMsgRunning") : scmLabel("host:scm-genmsg", t("scmGenMsg"))}
			</button>
		),
		"host:scm-commit": (
			<button
				type="button"
				className="btn primary"
				disabled={!commitMsg.trim() || notRepo || stagedSummary.count === 0}
				title={t("scmCommitTip")}
				onClick={handleCommit}
			>
				<FiCheck />
				{scmLabel("host:scm-commit", t("scmCommit"))}
			</button>
		),
		"host:scm-commit-all": (
			<button
				type="button"
				className="btn"
				disabled={!commitMsg.trim() || notRepo}
				title={t("scmCommitAllTip")}
				onClick={handleCommitAll}
			>
				{scmLabel("host:scm-commit-all", t("scmCommitAll"))}
			</button>
		),
	};

	return (
		<div className="scm-view">
			<div className="scm-header">
				<div className="gd-titlebar">
					{renderMergedToolbar(scmZone(["host:scm-branch"], false), scmHostNodes, onUiAction)}
					<div className="gd-actions">
						{renderMergedToolbar(scmZone(["host:scm-refresh"], true), scmHostNodes, onUiAction)}
						<button
							type="button"
							className="icon-btn"
							title={t("scmPaletteTriggerTip")}
							aria-haspopup="dialog"
							aria-expanded={paletteOpen}
							onClick={() => setPaletteOpen(true)}
						>
							<FiCommand />
						</button>
						{onClose && (
							<button type="button" className="icon-btn" title={t("close")} onClick={onClose}>
								<FiX />
							</button>
						)}
					</div>
				</div>

				<div className="scm-sync">
					<button type="button" className="btn" disabled={notRepo} title={t("scmSyncFetchTip")} onClick={handleFetch}>
						<FiRefreshCw />
						{t("scmSyncFetch")}
					</button>
					<span className="sp" />
					{status?.upstreamGone && <span className="scm-upstream-gone">{t("scmUpstreamGone")}</span>}
					{renderMergedToolbar(scmZone(["host:scm-pull"], false), scmHostNodes, onUiAction)}
					{renderMergedToolbar(scmZone(["host:scm-push"], false), scmHostNodes, onUiAction)}
				</div>

				<div className="gd-seg">
					{renderMergedToolbar(scmZone(["host:scm-changes", "host:scm-history"], false), scmHostNodes, onUiAction)}
					<button
						type="button"
						className={viewMode === "stash" ? "on" : ""}
						aria-selected={viewMode === "stash"}
						onClick={() => {
							setViewMode("stash");
							setError(null);
							void handleStashList();
						}}
					>
						{t("scmStash")}
						{stashList && stashList.length > 0 && <span className="n">{stashList.length}</span>}
					</button>
				</div>

				{genError && (
					<div className="scm-gen-error" role="alert" title={t("close")} onClick={() => setGenError(null)}>
						{genError}
					</div>
				)}
			</div>

			<div
				className={`scm-body${viewMode === "stash" ? " stash-mode" : ""}${selected || selectedCommit ? " detail-mode" : ""}${notRepo ? " not-repo" : ""}`}
				ref={bodyRef}
				style={{ "--scm-sidebar-w": `${sidebarWidth}px` } as CSSProperties}
			>
				{viewMode === "stash" ? (
					<div className="scm-stash">
						<div className="scm-files-header">
							<span>{t("scmStash")}</span>
							<button
								type="button"
								className="scm-act"
								style={{ width: "auto", padding: "0 6px", fontSize: 11 }}
								title={t("scmStashListTip")}
								disabled={notRepo || stashLoading}
								onClick={handleStashList}
							>
								{stashLoading ? t("scmStashLoading") : t("scmStashList")}
							</button>
						</div>
						<div className="scm-files-list">
							{notRepo ? (
								<div className="scm-empty">{t("scmNotGitRepo")}</div>
							) : stashLoading ? (
								<div className="scm-empty">{t("scmStashLoading")}</div>
							) : !stashList || stashList.length === 0 ? (
								<div className="scm-empty">{t("scmStashEmpty")}</div>
							) : (
								stashList.map((entry) => (
									<div key={entry.ref} className="scm-file" style={{ cursor: "default" }}>
										<span className="scm-file-path" title={entry.ref}>
											<span style={{ color: "var(--accent)", fontFamily: "var(--mono)" }}>{entry.ref}</span>
											{"  "}
											{entry.message || "—"}
										</span>
										<span className="scm-file-actions">
											<button
												type="button"
												className="scm-act"
												style={{ width: "auto", padding: "0 5px", fontSize: 10.5 }}
												title={t("scmStashPopTip")}
												onClick={() => handleStashPopWithRef(entry.ref)}
											>
												{t("scmStashPop")}
											</button>
											<button
												type="button"
												className="scm-act"
												style={{ width: "auto", padding: "0 5px", fontSize: 10.5 }}
												title={t("scmStashApplyTip")}
												onClick={() => handleStashApplyWithRef(entry.ref)}
											>
												{t("scmStashApply")}
											</button>
											<button
												type="button"
												className="scm-act"
												style={{ width: "auto", padding: "0 5px", fontSize: 10.5 }}
												title={t("scmStashDropTip")}
												onClick={() => handleStashDropWithRef(entry.ref)}
											>
												{t("scmStashDrop")}
											</button>
										</span>
									</div>
								))
							)}
						</div>
					</div>
				) : viewMode === "history" ? (
					<div className="scm-history">
						<div className="scm-files-header">
							<span>{t("scmHistory")}</span>
							{history.length > 0 && (
								<span className="scm-files-count">
									{historyFilter.trim() ? `${filteredHistory.length}/${history.length}` : history.length}
								</span>
							)}
						</div>
						{history.length > 0 && !notRepo && (
							<input
								className="scm-history-filter"
								value={historyFilter}
								placeholder={t("scmHistoryFilterPlaceholder")}
								title={t("scmHistoryFilterTip")}
								onChange={(e) => setHistoryFilter(e.target.value)}
							/>
						)}
						<div className="scm-history-list">
							{notRepo ? (
								<div className="scm-empty">{t("scmNotGitRepo")}</div>
							) : !status || historyLoading ? (
								<div className="scm-empty">{chat.status === "open" ? t("scmLoading") : t("scmConnecting")}</div>
							) : history.length === 0 ? (
								<div className="scm-empty">{t("scmNoHistory")}</div>
							) : filteredHistory.length === 0 ? (
								<div className="scm-empty">{t("scmHistoryFilterEmpty")}</div>
							) : (
								filteredHistory.map((commit) => (
									<button
										key={commit.hash}
										type="button"
										className={`scm-commit ${selectedCommit?.hash === commit.hash ? "active" : ""}`}
										onClick={() => showCommitDetail(commit)}
										title={commit.hash}
									>
										<span className="scm-commit-graph" aria-hidden="true">
											{commit.graph || "* "}
										</span>
										<span className="scm-commit-info">
											<span className="scm-commit-subject">{commit.subject}</span>
											<span className="scm-commit-meta">
												{commit.shortHash} · {commit.author} · {commit.date}
											</span>
											{commit.decorations && <span className="scm-commit-refs">{commit.decorations}</span>}
										</span>
									</button>
								))
							)}
						</div>
					</div>
				) : (
					<ScmChangesList
						files={status?.files ?? []}
						stats={statMap}
						selectedPath={selected?.path ?? null}
						notRepo={notRepo}
						pending={!status}
						connected={chat.status === "open"}
						onSelect={showFileDiff}
						onStage={handleStage}
						onUnstage={handleUnstage}
						onDiscard={handleDiscard}
						onStageAll={handleStageAll}
						onUnstageAll={handleUnstageAll}
					/>
				)}

				<div
					className="scm-divider"
					role="separator"
					aria-orientation="vertical"
					title={t("dragToResize")}
					onPointerDown={onDividerPointerDown}
					onDoubleClick={resetSidebarWidth}
				/>

				<div className="scm-diff">
					<div className="scm-diff-header">
						<button
							type="button"
							className="scm-back"
							title={t("scmBackToList")}
							onClick={() => {
								setSelected(null);
								setSelectedCommit(null);
							}}
						>
							<FiChevronLeft />
						</button>
						<span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
							{viewMode === "history"
								? selectedCommit
									? `${selectedCommit.shortHash} ${selectedCommit.subject}`
									: t("scmCommitDetail")
								: selected
									? selected.path
									: t("scmDiff")}
						</span>
						{(viewMode === "history" ? commitLoading : diffLoading) && (
							<span className="scm-diff-loading">{t("scmLoading")}</span>
						)}
						{viewMode === "history"
							? selectedCommit &&
								!commitLoading &&
								commitStats &&
								(commitStats.add > 0 || commitStats.del > 0) && (
									<span className="scm-file-stat" style={{ flexShrink: 0 }}>
										{commitStats.add > 0 && <span className="add">+{commitStats.add}</span>}{" "}
										{commitStats.del > 0 && <span className="del">-{commitStats.del}</span>}{" "}
										{commitStats.hunks > 0 && <span>{t("scmDiffHunks", { n: commitStats.hunks })}</span>}
									</span>
								)
							: selected &&
								fileDiff &&
								!fileDiff.untracked &&
								(fileAdd > 0 || fileDel > 0 || fileHunks > 0) && (
									<span className="scm-file-stat" style={{ flexShrink: 0 }}>
										{fileAdd > 0 && <span className="add">+{fileAdd}</span>}{" "}
										{fileDel > 0 && <span className="del">-{fileDel}</span>}{" "}
										{fileHunks > 0 && <span>{t("scmDiffHunks", { n: fileHunks })}</span>}
									</span>
								)}
						{viewMode !== "history" && selected && (
							<span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
								<button
									type="button"
									className="scm-act"
									style={{ width: "auto", padding: "0 6px", fontSize: 11 }}
									title={t("scmDiffPrevTip")}
									aria-label={t("scmDiffPrev")}
									disabled={!prevFile}
									onClick={() => prevFile && showFileDiff(prevFile)}
								>
									↑
								</button>
								<button
									type="button"
									className="scm-act"
									style={{ width: "auto", padding: "0 6px", fontSize: 11 }}
									title={t("scmDiffNextTip")}
									aria-label={t("scmDiffNext")}
									disabled={!nextFile}
									onClick={() => nextFile && showFileDiff(nextFile)}
								>
									↓
								</button>
							</span>
						)}
						<span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
							<button
								type="button"
								className="scm-act"
								style={{
									width: "auto",
									padding: "0 6px",
									fontSize: 11,
									...(effectiveDiffView === "inline"
										? { background: "var(--accent-soft)", borderColor: "var(--accent)" }
										: {}),
								}}
								title={t("scmDiffInlineTip")}
								onClick={() => setDiffView("inline")}
							>
								{t("scmDiffInline")}
							</button>
							<button
								type="button"
								className="scm-act"
								style={{
									width: "auto",
									padding: "0 6px",
									fontSize: 11,
									...(effectiveDiffView === "side"
										? { background: "var(--accent-soft)", borderColor: "var(--accent)" }
										: {}),
								}}
								title={t("scmDiffSideBySideTip")}
								disabled={isNarrow}
								onClick={() => setDiffView("side")}
							>
								{t("scmDiffSideBySide")}
							</button>
							{effectiveDiffView === "side" && (
								<label
									style={{
										display: "inline-flex",
										alignItems: "center",
										gap: 4,
										fontSize: 11,
										fontWeight: 400,
										cursor: "pointer",
									}}
								>
									<input type="checkbox" checked={showLineNos} onChange={(e) => setShowLineNos(e.target.checked)} />
									{t("scmDiffLineNumbers")}
								</label>
							)}
							{viewMode !== "history" && selected && (
								<button
									type="button"
									className="scm-act"
									style={{
										width: "auto",
										padding: "0 6px",
										fontSize: 11,
										...(showBlame ? { background: "var(--accent-soft)", borderColor: "var(--accent)" } : {}),
									}}
									title={t("scmBlameTip")}
									onClick={handleBlameToggle}
								>
									{showBlame ? t("scmBlameHide") : t("scmBlame")}
								</button>
							)}
						</span>
					</div>
					<div className="scm-diff-body">
						{viewMode === "history" ? (
							<>
								{error && <div className="scm-error">{error}</div>}
								{!selectedCommit && !error && <div className="scm-empty">{t("scmSelectCommitHint")}</div>}
								{selectedCommit && commitLoading && !error && <div className="scm-empty">{t("scmLoading")}</div>}
								{selectedCommit && !commitLoading && !error && commitDetail ? renderText(commitDetail) : null}
							</>
						) : (
							<>
								{error && <div className="scm-error">{error}</div>}
								{!selected && !error && <div className="scm-empty">{t("scmSelectFileHint")}</div>}
								{selected && !fileDiff && !error && <div className="scm-empty">{t("scmLoading")}</div>}
								{selected && fileDiff && fileDiff.untracked && <div className="scm-empty">{t("scmUntrackedNote")}</div>}
								{selected && fileDiff && !fileDiff.untracked && (
									<>
										{showBlame && (
											<>
												<div className="scm-diff-section">
													{t("scmBlame")}
													{blameLoading && (
														<span style={{ marginLeft: 8, fontWeight: 400 }}>· {t("scmBlameLoading")}</span>
													)}
												</div>
												{blameLoading && !blameLines && <div className="scm-empty">{t("scmBlameLoading")}</div>}
												{!blameLoading && blameError && <div className="scm-error">{blameError}</div>}
												{!blameLoading && !blameError && (!blameLines || blameLines.length === 0) && (
													<div className="scm-empty">{t("scmBlameEmpty")}</div>
												)}
												{!blameError && blameLines && blameLines.length > 0 && (
													<pre className="scm-diff-pre" style={{ maxHeight: 260, overflowY: "auto" }}>
														{blameLines.map((bl) => (
															<div
																key={bl.lineNo}
																className="scm-diff-line"
																style={{ display: "flex", gap: 8 }}
																title={`${bl.hash} · ${bl.author} · ${bl.date}`}
															>
																<span
																	style={{
																		flexShrink: 0,
																		width: 36,
																		textAlign: "right",
																		color: "var(--text-faint)",
																		userSelect: "none",
																	}}
																>
																	{bl.lineNo}
																</span>
																<span
																	style={{
																		flexShrink: 0,
																		width: 62,
																		fontFamily: "var(--mono)",
																		color: "var(--accent)",
																	}}
																>
																	{bl.shortHash}
																</span>
																<span
																	style={{
																		flexShrink: 0,
																		maxWidth: 120,
																		overflow: "hidden",
																		textOverflow: "ellipsis",
																		whiteSpace: "nowrap",
																	}}
																>
																	{bl.author}
																</span>
																<span style={{ flexShrink: 0, color: "var(--text-faint)" }}>{bl.date}</span>
																<span style={{ flex: 1, minWidth: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
																	{bl.content || " "}
																</span>
															</div>
														))}
													</pre>
												)}
											</>
										)}
										{fileDiff.staged && (
											<>
												<div className="scm-diff-section">{t("scmStaged")}</div>
												{renderText(fileDiff.staged)}
											</>
										)}
										{fileDiff.worktree && (
											<>
												<div className="scm-diff-section">{t("scmUnstaged")}</div>
												{renderText(fileDiff.worktree)}
											</>
										)}
										{!fileDiff.staged && !fileDiff.worktree && <div className="scm-empty">{t("scmNoDiff")}</div>}
									</>
								)}
							</>
						)}
					</div>
				</div>
			</div>

			<div className="gd-commit-bar">
				<div className="commit-box">
					{renderMergedToolbar(scmZone(["host:scm-input"], false), scmHostNodes, onUiAction)}
					<div className="commit-row">
						{renderMergedToolbar(scmZone(["host:scm-genmsg"], false), scmHostNodes, onUiAction)}
						<span style={{ marginLeft: "auto", display: "inline-flex", gap: 4 }}>
							{renderMergedToolbar(scmZone(["host:scm-commit-all"], false), scmHostNodes, onUiAction)}
							{renderMergedToolbar(scmZone(["host:scm-commit"], false), scmHostNodes, onUiAction)}
						</span>
					</div>
				</div>
				<div className="gd-foot">
					<button type="button" className="link" onClick={onSwitchToTerminal}>
						<FiTerminal />
						{scmLabel("host:scm-term", t("scmViewTerminal"))}
					</button>
					<span
						style={{
							marginLeft: "auto",
							minWidth: 0,
							overflow: "hidden",
							textOverflow: "ellipsis",
							whiteSpace: "nowrap",
						}}
					>
						{status?.upstream ?? ""}
					</span>
				</div>
			</div>

			<div className="scm-hint">
				<FiTerminal />
				<span>{t("scmRunsInTerminal")}</span>
				{scmShow("host:scm-term") && (
					<button type="button" className="scm-goto-term" onClick={onSwitchToTerminal}>
						{scmLabel("host:scm-term", t("scmViewTerminal"))}
					</button>
				)}
			</div>

			<ScmCommandPalette
				open={paletteOpen}
				onClose={() => setPaletteOpen(false)}
				labels={{
					title: t("scmPaletteOpen"),
					placeholder: t("scmPalettePlaceholder"),
					empty: t("scmPaletteEmpty"),
					move: t("scmPaletteKeysMove"),
					run: t("scmPaletteKeysRun"),
					close: t("scmPaletteKeysClose"),
					count: (n) => t("scmPaletteCount", { count: n }),
				}}
				actions={paletteActions}
			/>
		</div>
	);
}
