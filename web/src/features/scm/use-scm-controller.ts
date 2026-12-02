import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { appSend } from "../../app-globals";
import { useT } from "../../i18n";
import {
	COMMIT_RECALL_INITIAL,
	loadCommitHistory,
	rememberCommitMessage,
	type CommitRecallState,
} from "../../scm-commit-history";
import { scmFileKind, splitScmFiles, sumScmStats } from "../../scm-file-kind";
import { filterScmCommits } from "../../scm-history-filter";
import { buildScmPaletteActions, type ScmPaletteAction } from "../../scm-palette-actions";
import { quotePath } from "../../scm-quote";
import {
	clampScmSidebarWidth,
	parseScmSidebarWidth,
	SCM_SIDEBAR_DEFAULT,
	SCM_SIDEBAR_WIDTH_KEY,
} from "../../scm-sidebar";
import type { ClientMessage, CommandDef, ServerMessage } from "../../types";
import type { ChatState, TerminalMeta } from "../../use-chat";
import { randomUuid } from "../../uuid";
import {
	SCM_BUSY_TIMEOUT_MS,
	clearBusyTimer,
	estimateDiffStats,
	estimateMultiDiffStats,
	isValidBranchName,
	parseBlamePorcelainText,
	parseStashListText,
	stripAnsiForScm,
	type ScmBlameLine,
	type ScmBranch,
	type ScmCommit,
	type ScmFile,
	type ScmStashEntry,
	type ScmStatus,
	type StatInfo,
} from "./scm-helpers";

export interface ScmTerminalBridge {
	create: (meta: TerminalMeta) => void;
	close: (id: string) => void;
	register: (conversationId: string, id: string, writer: { write(data: string): void; dispose(): void }) => () => void;
	restart: (id: string) => void;
	select: (id: string) => void;
}

export interface UseScmControllerOptions {
	chat: ChatState;
	terminal: ScmTerminalBridge;
	active: boolean;
	onSwitchToTerminal: () => void;
	gitTabEnabled: boolean;
	gitTabDisabledText: string;
	busyTimeoutText: string;
}

export function useScmController({
	chat,
	terminal,
	active,
	onSwitchToTerminal,
	gitTabEnabled,
	gitTabDisabledText,
	busyTimeoutText,
}: UseScmControllerOptions) {
	const t = useT();
	const [status, setStatus] = useState<ScmStatus | null>(null);
	const [branches, setBranches] = useState<ScmBranch[]>([]);
	const [branchMenuOpen, setBranchMenuOpen] = useState(false);
	const [statMap, setStatMap] = useState<Map<string, StatInfo>>(new Map());
	const [viewMode, setViewMode] = useState<"changes" | "history" | "stash">("changes");
	const [paletteOpen, setPaletteOpen] = useState(false);
	const [history, setHistory] = useState<ScmCommit[]>([]);
	const [selectedCommit, setSelectedCommit] = useState<ScmCommit | null>(null);
	const [commitDetail, setCommitDetail] = useState("");
	const [commitLoading, setCommitLoading] = useState(false);
	const [selected, setSelected] = useState<ScmFile | null>(null);
	const [fileDiff, setFileDiff] = useState<{
		file: ScmFile;
		staged: string;
		worktree: string;
		untracked: boolean;
	} | null>(null);
	const [diffLoading, setDiffLoading] = useState(false);
	const [busy, setBusy] = useState(false);
	const [historyLoading, setHistoryLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notRepo, setNotRepo] = useState(false);
	const [genLoading, setGenLoading] = useState(false);
	const [genError, setGenError] = useState<string | null>(null);
	const [sidebarWidth, setSidebarWidth] = useState(() =>
		parseScmSidebarWidth(localStorage.getItem(SCM_SIDEBAR_WIDTH_KEY)),
	);
	const [commitMsg, setCommitMsg] = useState("");
	const [stashList, setStashList] = useState<ScmStashEntry[] | null>(null);
	const [stashLoading, setStashLoading] = useState(false);
	const [showBlame, setShowBlame] = useState(false);
	const [blameLines, setBlameLines] = useState<ScmBlameLine[] | null>(null);
	const [blameLoading, setBlameLoading] = useState(false);
	const [blameError, setBlameError] = useState<string | null>(null);
	const [diffView, setDiffView] = useState<"inline" | "side">("inline");
	const [showLineNos, setShowLineNos] = useState(true);
	const [isNarrow, setIsNarrow] = useState(false);
	const [historyFilter, setHistoryFilter] = useState("");
	const [commitHistory, setCommitHistory] = useState<string[]>(() => loadCommitHistory());
	const recallRef = useRef<CommitRecallState>(COMMIT_RECALL_INITIAL);

	const seqRef = useRef(0);
	const statusReqRef = useRef(-1);
	const diffReqRef = useRef(-1);
	const commitReqRef = useRef(-1);
	const historyReqRef = useRef(-1);
	const genReqRef = useRef(-1);
	const lastCwdRef = useRef<string | undefined>(undefined);
	const selectedFileRef = useRef<ScmFile | null>(null);
	const prevTerminalsRef = useRef<TerminalMeta[]>([]);

	const sidebarWidthRef = useRef(sidebarWidth);
	sidebarWidthRef.current = sidebarWidth;
	const bodyRef = useRef<HTMLDivElement | null>(null);

	const busyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const clearBusyWatchdog = useCallback(() => clearBusyTimer(busyTimerRef), []);
	const settleBusy = useCallback(() => {
		clearBusyWatchdog();
		setBusy(false);
	}, [clearBusyWatchdog]);
	/** 刷新按钮转着圈等 `scm_data`：回包丢了也要把圈收掉并给出可见失败。 */
	const armBusyWatchdog = useCallback(() => {
		clearBusyWatchdog();
		busyTimerRef.current = setTimeout(() => {
			busyTimerRef.current = null;
			statusReqRef.current = -1;
			setBusy(false);
			setError(busyTimeoutText);
		}, SCM_BUSY_TIMEOUT_MS);
	}, [clearBusyWatchdog, busyTimeoutText]);

	useEffect(() => () => clearBusyWatchdog(), [clearBusyWatchdog]);

	const persistSidebarWidth = useCallback((width: number) => {
		try {
			localStorage.setItem(SCM_SIDEBAR_WIDTH_KEY, String(width));
		} catch {}
	}, []);

	const onDividerPointerDown = useCallback(
		(e: ReactPointerEvent<HTMLDivElement>) => {
			e.preventDefault();
			const startX = e.clientX;
			const startWidth = sidebarWidthRef.current;
			const containerPx = bodyRef.current?.getBoundingClientRect().width ?? 0;
			let last = startWidth;
			const move = (ev: PointerEvent) => {
				last = clampScmSidebarWidth(startWidth + (ev.clientX - startX), containerPx);
				setSidebarWidth(last);
			};
			const up = () => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				document.body.classList.remove("panel-resizing");
				persistSidebarWidth(last);
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
			document.body.classList.add("panel-resizing");
		},
		[persistSidebarWidth],
	);

	const resetSidebarWidth = useCallback(() => {
		setSidebarWidth(SCM_SIDEBAR_DEFAULT);
		persistSidebarWidth(SCM_SIDEBAR_DEFAULT);
	}, [persistSidebarWidth]);

	const applyScmData = useCallback((data: Extract<ServerMessage, { type: "scm_data" }>) => {
		if (data.reqId === statusReqRef.current) {
			statusReqRef.current = -1;
			clearBusyTimer(busyTimerRef);
			setBusy(false);
			setError(null);
			if (!data.ok) {
				setError(data.error ?? t("scmQueryFailedShort"));
				return;
			}
			if (data.notRepo) {
				setNotRepo(true);
				setStatus(null);
				setBranches([]);
				setStatMap(new Map());
				setHistory([]);
				setSelectedCommit(null);
				setCommitDetail("");
				setFileDiff(null);
				return;
			}
			setNotRepo(false);
			const st: ScmStatus = {
				branch: data.branch ?? "",
				detached: !!data.detached,
				upstream: data.upstream ?? null,
				ahead: data.ahead ?? 0,
				behind: data.behind ?? 0,
				upstreamGone: !!data.upstreamGone,
				files: (data.files ?? []).map((f) => ({ ...f })),
			};
			const brs: ScmBranch[] = (data.branches ?? []).map((x) => ({ ...x }));
			const stats = new Map<string, StatInfo>();
			for (const [path, pair] of Object.entries(data.stats ?? {})) {
				stats.set(path, { add: pair[0], del: pair[1] });
			}
			setStatus(st);
			setBranches(brs);
			setStatMap(stats);
			setFileDiff((prev) => (prev && !st.files.some((f) => f.path === prev.file.path) ? null : prev));
		} else if (data.reqId === diffReqRef.current) {
			diffReqRef.current = -1;
			setDiffLoading(false);
			if (!data.ok) {
				setError(data.error ?? t("scmQueryFailedShort"));
				return;
			}
			const file = selectedFileRef.current;
			if (!file) return;
			setFileDiff({
				file,
				staged: data.stagedText ?? "",
				worktree: data.worktreeText ?? "",
				untracked: false,
			});
		} else if (data.reqId === historyReqRef.current) {
			historyReqRef.current = -1;
			setHistoryLoading(false);
			if (!data.ok) {
				setError(data.error ?? t("scmQueryFailedShort"));
				return;
			}
			setHistory((data.history ?? []).map((c) => ({ ...c })));
		} else if (data.reqId === commitReqRef.current) {
			commitReqRef.current = -1;
			setCommitLoading(false);
			if (!data.ok) {
				setError(data.error ?? t("scmQueryFailedShort"));
				return;
			}
			setCommitDetail(data.text ?? "");
		} else if (data.reqId === genReqRef.current) {
			genReqRef.current = -1;
			setGenLoading(false);
			if (!data.ok) {
				setGenError(data.error ?? t("scmGenMsgFail"));
				return;
			}
			setGenError(null);
			setCommitMsg(data.text ?? "");
		}
	}, []);

	useEffect(() => {
		const data = chat.scmData;
		if (data && data.type === "scm_data") applyScmData(data);
	}, [chat.scmData, applyScmData]);

	const sendScm = useCallback(
		(
			msg:
				| { type: "scm_status" }
				| { type: "scm_history" }
				| { type: "scm_filediff"; path: string }
				| { type: "scm_commit"; hash: string }
				| { type: "scm_commitmsg" },
			slot: React.MutableRefObject<number>,
		): boolean => {
			if (!chat.ready || chat.status !== "open") return false;
			const id = ++seqRef.current;
			if (!appSend({ ...msg, reqId: id } as ClientMessage)) {
				seqRef.current -= 1;
				return false;
			}
			slot.current = id;
			return true;
		},
		[chat.ready, chat.status],
	);

	const refresh = useCallback(
		(manual = false, silent = false) => {
			if (!chat.ready || chat.status !== "open") return;
			if (!chat.state?.cwd) return;
			if (!gitTabEnabled) {
				// 不发请求：服务端一定会拒，发出去只会把刷新按钮转成永动机。
				settleBusy();
				setError(gitTabDisabledText);
				return;
			}
			if (lastCwdRef.current !== undefined && lastCwdRef.current !== chat.state.cwd) {
				setStatus(null);
				setBranches([]);
				setStatMap(new Map());
				setHistory([]);
				setHistoryFilter("");
				setHistoryLoading(false);
				historyReqRef.current = -1;
				setSelectedCommit(null);
				setCommitDetail("");
				setFileDiff(null);
				setSelected(null);
				setGenError(null);
				setGenLoading(false);
				genReqRef.current = -1;
			}
			lastCwdRef.current = chat.state.cwd;
			setError(null);
			if (sendScm({ type: "scm_status" }, statusReqRef)) {
				if (!silent) {
					setBusy(true);
					armBusyWatchdog();
				}
			}
		},
		[chat.ready, chat.state?.cwd, chat.status, sendScm, gitTabEnabled, gitTabDisabledText, settleBusy, armBusyWatchdog],
	);

	const showFileDiff = useCallback(
		(f: ScmFile) => {
			setSelected(f);
			setSelectedCommit(null);
			selectedFileRef.current = f;
			if (f.x === "?" && f.y === "?") {
				setFileDiff({ file: f, staged: "", worktree: "", untracked: true });
				return;
			}
			setDiffLoading(true);
			setError(null);
			if (!sendScm({ type: "scm_filediff", path: f.path }, diffReqRef)) {
				setDiffLoading(false);
			}
		},
		[sendScm],
	);

	const showCommitDetail = useCallback(
		(commit: ScmCommit) => {
			setSelectedCommit(commit);
			setSelected(null);
			setFileDiff(null);
			setCommitDetail("");
			setCommitLoading(true);
			setError(null);
			if (!sendScm({ type: "scm_commit", hash: commit.hash }, commitReqRef)) {
				setCommitLoading(false);
			}
		},
		[sendScm],
	);

	const runGitCommand = useCallback(
		(title: string, command: string) => {
			if (!chat.ready) return;
			const def: CommandDef = { name: title, command, cwd: "${pwd}" };
			let targetId: string;
			const existing = chat.terminals.find((tm) => tm.title === title);
			if (existing) {
				terminal.restart(existing.id);
				appSend({
					type: "run_command",
					terminalId: existing.id,
					conversationId: existing.conversationId,
					command: def,
					cols: 80,
					rows: 24,
				});
				targetId = existing.id;
			} else {
				targetId = randomUuid();
				terminal.create({
					id: targetId,
					conversationId: chat.activeConversationId || chat.state?.conversationId || "",
					title,
					cwd: chat.state?.cwd ?? "",
					cols: 80,
					rows: 24,
					running: true,
					exitCode: null,
					command: def,
				});
			}
			terminal.select(targetId);
			onSwitchToTerminal();
		},
		[chat.ready, chat.state?.cwd, chat.terminals, onSwitchToTerminal, terminal],
	);

	const handleCommit = useCallback(() => {
		const msg = commitMsg.trim();
		if (!msg || notRepo) return;
		const escaped = msg.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/`/g, "\\`").replace(/\$/g, "\\$");
		runGitCommand("git commit", `git commit -m "${escaped}"`);
		setCommitHistory(rememberCommitMessage(msg));
		setCommitMsg("");
		recallRef.current = COMMIT_RECALL_INITIAL;
	}, [commitMsg, notRepo, runGitCommand]);

	const handleCommitAll = useCallback(() => {
		const msg = commitMsg.trim();
		if (!msg || notRepo) return;
		const escaped = msg.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/`/g, "\\`").replace(/\$/g, "\\$");
		runGitCommand("git commit", `git add -A && git commit -m "${escaped}"`);
		setCommitHistory(rememberCommitMessage(msg));
		setCommitMsg("");
		recallRef.current = COMMIT_RECALL_INITIAL;
	}, [commitMsg, notRepo, runGitCommand]);

	const handleStage = useCallback(
		(f: ScmFile) => {
			if (notRepo) return;
			runGitCommand("git add", `git add -- ${quotePath(f.path)}`);
		},
		[notRepo, runGitCommand],
	);

	const handleUnstage = useCallback(
		(f: ScmFile) => {
			if (notRepo) return;
			runGitCommand("git reset", `git reset HEAD -- ${quotePath(f.path)}`);
		},
		[notRepo, runGitCommand],
	);

	const handleStageAll = useCallback(() => {
		if (notRepo) return;
		runGitCommand("git add", "git add -A");
	}, [notRepo, runGitCommand]);

	const handleUnstageAll = useCallback(() => {
		if (notRepo) return;
		runGitCommand("git reset", "git reset HEAD");
	}, [notRepo, runGitCommand]);

	const handleDiscard = useCallback(
		(f: ScmFile) => {
			if (notRepo) return;
			const untracked = scmFileKind(f) === "untracked";
			const ok = window.confirm(t(untracked ? "scmDiscardUntrackedConfirm" : "scmDiscardConfirm", { path: f.path }));
			if (!ok) return;
			if (untracked) {
				runGitCommand("rm", `rm -rf -- ${quotePath(f.path)}`);
			} else {
				runGitCommand("git restore", `git restore --source=HEAD -- ${quotePath(f.path)}`);
			}
		},
		[notRepo, runGitCommand, t],
	);

	// 选分支就是切分支：菜单里点一下直接 checkout，不再有“先选中、再点切换”的两步。
	const switchBranch = useCallback(
		(name: string) => {
			if (!name || notRepo) return;
			setBranchMenuOpen(false);
			if (status && !status.detached && name === status.branch) return;
			const entry = branches.find((x) => x.name === name);
			if (entry?.remote && typeof entry.remote === "string") {
				const localName = name.slice(entry.remote.length + 1);
				runGitCommand("git checkout", `git checkout -b ${localName} ${name} || git checkout ${name}`);
			} else {
				runGitCommand("git checkout", `git checkout ${name}`);
			}
		},
		[branches, notRepo, runGitCommand, status],
	);

	const deleteBranch = useCallback(
		(name: string, force: boolean) => {
			if (!name || notRepo) return;
			if (status && !status.detached && name === status.branch) {
				window.alert(t("scmBranchDeleteCurrent"));
				return;
			}
			if (!window.confirm(force ? t("scmBranchForceDeleteConfirm1", { name }) : t("scmBranchDeleteConfirm", { name })))
				return;
			if (force && !window.confirm(t("scmBranchForceDeleteConfirm2", { name }))) return;
			setBranchMenuOpen(false);
			runGitCommand("git branch", `git branch ${force ? "-D" : "-d"} ${name}`);
		},
		[notRepo, status, runGitCommand, t],
	);

	const handlePush = useCallback(() => runGitCommand("git push", "git push"), [runGitCommand]);
	const handlePull = useCallback(() => runGitCommand("git pull", "git pull"), [runGitCommand]);
	const handleFetch = useCallback(() => runGitCommand("git fetch", "git fetch --all --prune"), [runGitCommand]);

	const runGitCapture = useCallback(
		(
			title: string,
			innerCommand: string,
			startMarker: string,
			endMarker: string,
			onCaptured: (text: string) => void,
			onFallback?: () => void,
		) => {
			if (!chat.ready) {
				onFallback?.();
				return;
			}
			const convId = chat.activeConversationId || chat.state?.conversationId || "";
			const command = `echo ${startMarker}; ${innerCommand}; echo ${endMarker}`;
			const def: CommandDef = { name: title, command, cwd: "${pwd}" };
			const existing = chat.terminals.find((tm) => tm.title === title);
			const targetId = existing ? existing.id : randomUuid();
			const registerConvId = existing ? existing.conversationId : convId;

			let buf = "";
			let done = false;
			let unsub: (() => void) | null = null;
			const finish = (text: string) => {
				if (done) return;
				done = true;
				try {
					unsub?.();
				} catch {}
				onCaptured(text);
			};
			try {
				unsub = terminal.register(registerConvId, targetId, {
					write(data: string) {
						if (done) return;
						buf += data;
						if (buf.length > 2_000_000) buf = buf.slice(-2_000_000);
						// 终端会把整条命令回显一遍（两个 marker 在同一行），因此排除同时包含两个 marker 的行。
						const lines = stripAnsiForScm(buf).split(/\r?\n/);
						let start = -1;
						for (let i = lines.length - 1; i >= 0; i--) {
							const ln = lines[i];
							if (ln.includes(startMarker) && !ln.includes(endMarker)) {
								start = i;
								break;
							}
						}
						if (start < 0) return;
						let end = -1;
						for (let i = start + 1; i < lines.length; i++) {
							const ln = lines[i];
							if (ln.includes(endMarker) && !ln.includes(startMarker)) {
								end = i;
								break;
							}
						}
						if (end < 0) return;
						finish(lines.slice(start + 1, end).join("\n"));
					},
					dispose() {},
				});
			} catch {}

			if (existing) {
				terminal.restart(existing.id);
				appSend({
					type: "run_command",
					terminalId: existing.id,
					conversationId: existing.conversationId,
					command: def,
					cols: 120,
					rows: 24,
				});
			} else {
				terminal.create({
					id: targetId,
					conversationId: convId,
					title,
					cwd: chat.state?.cwd ?? "",
					cols: 120,
					rows: 24,
					running: true,
					exitCode: null,
					command: def,
				});
			}

			window.setTimeout(() => {
				if (!done) {
					done = true;
					try {
						unsub?.();
					} catch {}
					onFallback?.();
				}
			}, 15000);
		},
		[chat.ready, chat.activeConversationId, chat.state?.conversationId, chat.state?.cwd, chat.terminals, terminal],
	);

	const handleStashList = useCallback(() => {
		if (notRepo) return;
		setStashLoading(true);
		runGitCapture(
			"git stash list",
			"git --no-pager stash list",
			"__SCM_STASH_LIST_START__",
			"__SCM_STASH_LIST_END__",
			(text) => {
				setStashList(parseStashListText(text));
				setStashLoading(false);
			},
			() => setStashLoading(false),
		);
	}, [notRepo, runGitCapture]);

	const handleStashSave = useCallback(
		(includeUntracked = false) => {
			if (notRepo) return;
			const msg = window.prompt(t("scmStashMsgPrompt"), "");
			if (msg === null) return;
			const scope = includeUntracked ? t("scmStashScopeUntracked") : "";
			if (!window.confirm(t("scmStashSaveConfirm", { scope }))) return;
			const trimmed = msg.trim();
			const escaped = trimmed.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/`/g, "\\`").replace(/\$/g, "\\$");
			const parts = ["git stash push"];
			if (includeUntracked) parts.push("-u");
			if (trimmed) parts.push(`-m "${escaped}"`);
			runGitCommand("git stash", parts.join(" "));
			handleStashList();
		},
		[notRepo, runGitCommand, handleStashList, t],
	);

	const handleStashPopWithRef = useCallback(
		(ref: string) => {
			if (notRepo) return;
			if (!window.confirm(t("scmStashPopConfirm", { ref }))) return;
			runGitCommand("git stash", `git stash pop '${ref}'`);
		},
		[notRepo, runGitCommand, t],
	);

	const handleStashApplyWithRef = useCallback(
		(ref: string) => {
			if (notRepo) return;
			if (!window.confirm(t("scmStashApplyConfirm", { ref }))) return;
			runGitCommand("git stash", `git stash apply '${ref}'`);
		},
		[notRepo, runGitCommand, t],
	);

	const handleStashDropWithRef = useCallback(
		(ref: string) => {
			if (notRepo) return;
			if (!window.confirm(t("scmStashDropConfirm", { ref }))) return;
			runGitCommand("git stash", `git stash drop '${ref}'`);
		},
		[notRepo, runGitCommand, t],
	);

	const handleStashOpen = useCallback(() => {
		setViewMode("stash");
		setError(null);
		handleStashList();
	}, [handleStashList]);

	const handleDiscardSelected = useCallback(() => {
		if (!selected) return;
		handleDiscard(selected);
	}, [selected, handleDiscard]);

	const handleCreateTag = useCallback(() => {
		if (notRepo) return;
		const name = (window.prompt(t("scmTagCreatePrompt"), "") ?? "").trim();
		if (!name) return;
		if (!isValidBranchName(name)) {
			window.alert(t("scmTagInvalid"));
			return;
		}
		if (!window.confirm(t("scmTagCreateConfirm", { name }))) return;
		runGitCommand("git tag", `git tag ${name}`);
	}, [notRepo, runGitCommand, t]);

	const handlePushTags = useCallback(() => {
		if (notRepo) return;
		if (!window.confirm(t("scmTagPushConfirm"))) return;
		runGitCommand("git push", "git push --tags");
	}, [notRepo, runGitCommand, t]);

	const handleAmend = useCallback(() => {
		if (notRepo) return;
		const msg = commitMsg.trim();
		if (msg) {
			if (!window.confirm(t("scmAmendConfirmWithMsg"))) return;
			const escaped = msg.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/`/g, "\\`").replace(/\$/g, "\\$");
			runGitCommand("git commit", `git add -A && git commit --amend -m "${escaped}"`);
			setCommitHistory(rememberCommitMessage(msg));
			setCommitMsg("");
			recallRef.current = COMMIT_RECALL_INITIAL;
		} else {
			if (!window.confirm(t("scmAmendConfirmNoMsg"))) return;
			runGitCommand("git commit", "git add -A && git commit --amend --no-edit");
		}
	}, [notRepo, commitMsg, runGitCommand, t]);

	const handleBranchCreate = useCallback(() => {
		if (notRepo) return;
		const name = (window.prompt(t("scmBranchNewPrompt"), "") ?? "").trim();
		if (!name) return;
		if (!isValidBranchName(name)) {
			window.alert(t("scmBranchInvalid"));
			return;
		}
		if (!window.confirm(t("scmBranchCreateConfirm", { name }))) return;
		runGitCommand("git checkout", `git checkout -b ${name}`);
	}, [notRepo, runGitCommand, t]);

	const handleBranchRename = useCallback(() => {
		if (notRepo || !status || status.detached) return;
		const cur = status.branch;
		if (!cur) return;
		const next = (window.prompt(t("scmBranchRenamePrompt", { name: cur }), cur) ?? "").trim();
		if (!next || next === cur) return;
		if (!isValidBranchName(next)) {
			window.alert(t("scmBranchInvalid"));
			return;
		}
		if (!window.confirm(t("scmBranchRenameConfirm", { old: cur, new: next }))) return;
		runGitCommand("git branch", `git branch -m ${next}`);
	}, [notRepo, status, runGitCommand, t]);

	const fetchBlame = useCallback(
		(path: string) => {
			if (notRepo || !path) return;
			setBlameLoading(true);
			setBlameError(null);
			runGitCapture(
				"git blame",
				`git --no-pager blame --line-porcelain -- ${quotePath(path)}`,
				"__SCM_BLAME_START__",
				"__SCM_BLAME_END__",
				(text) => {
					const parsed = parseBlamePorcelainText(text);
					if (parsed.length === 0) {
						setBlameLines(null);
						setBlameError(t("scmBlameFail"));
					} else {
						setBlameLines(parsed);
						setBlameError(null);
					}
					setBlameLoading(false);
				},
			);
			window.setTimeout(() => setBlameLoading(false), 16000);
		},
		[notRepo, runGitCapture, t],
	);

	// blame 只在这里翻转开关：抓取交给下面的 effect（单触发点，避免两条路径各抳一次）。
	const handleBlameToggle = useCallback(() => setShowBlame((prev) => !prev), []);

	const handleGenCommitMsg = useCallback(() => {
		if (genLoading || notRepo || !chat.ready || chat.status !== "open") return;
		setGenError(null);
		if (!sendScm({ type: "scm_commitmsg" }, genReqRef)) {
			setGenError(t("scmGenMsgFail"));
		} else {
			setGenLoading(true);
		}
	}, [genLoading, notRepo, chat.ready, chat.status, sendScm, t]);

	const loadHistory = useCallback(() => {
		if (!sendScm({ type: "scm_history" }, historyReqRef)) {
			historyReqRef.current = -1;
		}
	}, [sendScm]);

	useEffect(() => {
		if (active) refresh();
	}, [active, refresh]);

	useEffect(() => {
		const mq = window.matchMedia("(max-width: 768px)");
		const update = () => setIsNarrow(mq.matches);
		update();
		mq.addEventListener("change", update);
		return () => mq.removeEventListener("change", update);
	}, []);

	useEffect(() => {
		if (viewMode === "history" && status) loadHistory();
	}, [viewMode, status, loadHistory]);

	useEffect(() => {
		if (chat.scmDirty > 0 && active) refresh(false, true);
	}, [chat.scmDirty]); // eslint-disable-line react-hooks/exhaustive-deps

	useEffect(() => {
		if (!active || !chat.ready || chat.status !== "open") return;
		const timer = setInterval(() => {
			if (document.visibilityState === "hidden") return;
			refresh(false, true);
		}, 30_000);
		return () => clearInterval(timer);
	}, [active, chat.ready, chat.status, refresh]);

	useEffect(() => {
		const prev = prevTerminalsRef.current;
		prevTerminalsRef.current = chat.terminals;
		if (!active) return;
		const finishedGitWrite = chat.terminals.some((tm) => {
			if (tm.running !== false) return false;
			const wasRunning = prev.find((p) => p.id === tm.id)?.running === true;
			return wasRunning && (tm.title.startsWith("git ") || tm.title === "rm");
		});
		if (finishedGitWrite && chat.ready && chat.status === "open") {
			refresh(false, true);
			if (viewMode === "history" && status) loadHistory();
		}
	}, [chat.terminals, active, chat.ready, chat.status, refresh, viewMode, status, loadHistory]);

	const fetchBlameRef = useRef(fetchBlame);
	useEffect(() => {
		fetchBlameRef.current = fetchBlame;
	}, [fetchBlame]);

	const blameTargetPath = selected?.path ?? null;
	const blameTargetUntracked = !!selected && selected.x === "?" && selected.y === "?";
	useEffect(() => {
		if (!showBlame) return;
		if (!blameTargetPath || blameTargetUntracked) {
			setBlameLines(null);
			setBlameLoading(false);
			setBlameError(blameTargetPath ? t("scmBlameEmpty") : null);
			return;
		}
		// 依赖里只能放“路径 / 是否未跟踪”：fetchBlame 的身份跟着 chat.terminals 变，
		// 每次抓取又会新建终端把 terminals 改掉，直接依赖它会无限重渲染（React #185 白屏）。
		fetchBlameRef.current(blameTargetPath);
	}, [showBlame, blameTargetPath, blameTargetUntracked, t]);

	useEffect(() => {
		setStashList(null);
		setStashLoading(false);
		setBlameLines(null);
		setBlameError(null);
		setBlameLoading(false);
	}, [chat.state?.cwd]);

	const changeLists = useMemo(() => splitScmFiles(status?.files ?? []), [status]);
	const stagedSummary = useMemo(() => sumScmStats(changeLists.staged, statMap), [changeLists, statMap]);
	const fileCount = status?.files.length ?? 0;
	const commitTarget = status && !status.detached ? status.branch : "";

	const paletteActions = useMemo<ScmPaletteAction[]>(() => {
		const actions = buildScmPaletteActions({
			t,
			notRepo,
			status,
			branches,
			fileCount,
			stagedCount: stagedSummary.count,
			commitMsg,
			selectedPath: selected?.path ?? null,
			showBlame,
			handlers: {
				pull: handlePull,
				push: handlePush,
				fetch: handleFetch,
				branchCreate: handleBranchCreate,
				branchRename: handleBranchRename,
				branchCheckout: switchBranch,
				commit: handleCommit,
				commitAll: handleCommitAll,
				amend: handleAmend,
				genMessage: handleGenCommitMsg,
				stageAll: handleStageAll,
				unstageAll: handleUnstageAll,
				stashSave: handleStashSave,
				stashOpen: handleStashOpen,
				discardSelected: handleDiscardSelected,
				toggleBlame: handleBlameToggle,
				openTerminal: onSwitchToTerminal,
				refresh: () => refresh(true),
				createTag: handleCreateTag,
				pushTags: handlePushTags,
			},
		});
		return actions;
	}, [
		t,
		notRepo,
		status,
		branches,
		fileCount,
		stagedSummary.count,
		commitMsg,
		selected,
		showBlame,
		handlePull,
		handlePush,
		handleFetch,
		handleBranchCreate,
		handleBranchRename,
		switchBranch,
		handleCommit,
		handleCommitAll,
		handleAmend,
		handleGenCommitMsg,
		handleStageAll,
		handleUnstageAll,
		handleStashSave,
		handleStashOpen,
		handleDiscardSelected,
		handleBlameToggle,
		onSwitchToTerminal,
		refresh,
		handleCreateTag,
		handlePushTags,
	]);

	// ⌘⇧P：面板可见时才接管（⌘⇧G 在 App 里是开关 Git 抽屉，⌘K 是全局搜索）。
	useEffect(() => {
		if (!active) return;
		const onKey = (e: KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey) || !e.shiftKey) return;
			if (e.key.toLowerCase() !== "p") return;
			e.preventDefault();
			setPaletteOpen((v) => !v);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [active]);

	const filteredHistory = filterScmCommits(history, historyFilter);
	const effectiveDiffView = isNarrow ? "inline" : diffView;
	const allFiles = status?.files ?? [];
	const selIdx = selected ? allFiles.findIndex((f) => f.path === selected.path) : -1;
	const prevFile = selIdx > 0 ? allFiles[selIdx - 1] : null;
	const nextFile = selIdx >= 0 && selIdx < allFiles.length - 1 ? allFiles[selIdx + 1] : null;
	const fileEstimate =
		fileDiff && !fileDiff.untracked ? estimateMultiDiffStats([fileDiff.staged, fileDiff.worktree]) : null;
	const fileStatEntry = selected ? statMap.get(selected.path) : undefined;
	const fileAdd = fileStatEntry?.add ?? fileEstimate?.add ?? 0;
	const fileDel = fileStatEntry?.del ?? fileEstimate?.del ?? 0;
	const fileHunks = fileEstimate?.hunks ?? 0;
	const commitStats = commitDetail ? estimateDiffStats(commitDetail) : null;

	return {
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
		setShowBlame,
		blameLines,
		blameLoading,
		blameError,
		diffView,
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
		handleStashSave,
		handleStashPopWithRef,
		handleStashApplyWithRef,
		handleStashDropWithRef,
		handleAmend,
		handleGenCommitMsg,
		handleBlameToggle,
		loadHistory,
		changeLists,
		stagedSummary,
		fileCount,
		commitTarget,
		paletteActions,
		filteredHistory,
		effectiveDiffView,
		allFiles,
		selIdx,
		prevFile,
		nextFile,
		fileAdd,
		fileDel,
		fileHunks,
		commitStats,
	};
}
