import { useEffect } from "react";
import { FiGitBranch, FiRefreshCw, FiTrash2 } from "react-icons/fi";
import type { WorktreeInfo } from "../types";
import { useT } from "../i18n";
import { Modal } from "./Modal";

export function useWorktreeRefresh(mainPath: string | undefined, onRefresh: () => void) {
	useEffect(() => {
		const refresh = () => {
			if (document.visibilityState === "visible") onRefresh();
		};
		refresh();
		const timer = window.setInterval(refresh, 30_000);
		window.addEventListener("focus", refresh);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener("focus", refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [mainPath, onRefresh]);
}

/**
 * 工作树浮层（顶栏 `host:worktrees` 入口）。
 *
 * 工作树是「看一眼、换一下」的短操作，不该把整个聊天区换掉：入口只开这个浮层，
 * 当前 view 仍然是 chat（输入框、消息、抽屉都不动）。切换/移除照旧只发
 * `switch_worktree` / `remove_worktree`，等服务端把 cwd / currentPath 落定后由
 * `App` 关窗（见 `pendingWorktreeSwitch`），失败就留在浮层里重试。
 */
export function WorktreeModal({
	open = true,
	worktree,
	onRefresh,
	onSwitch,
	onRemove,
	onClose,
}: {
	open?: boolean;
	worktree?: WorktreeInfo | null;
	onRefresh: () => void;
	onSwitch: (path: string) => void;
	onRemove: (path: string) => void;
	onClose: () => void;
}) {
	const t = useT();
	// 每次打开都拉一次最新事实：定时刷新最长 30s，刚切完分支再打开可能已经过期。
	useEffect(() => {
		if (open) onRefresh();
	}, [open, onRefresh]);
	const linked = worktree?.linkedWorktrees ?? [];
	const rows = worktree
		? [
				{
					path: worktree.mainPath,
					branch: worktree.mainBranch,
					isMain: true,
					isDirty: undefined as boolean | undefined,
				},
				...linked.map((row) => ({ ...row, isMain: false })),
			]
		: [];
	if (worktree?.isLinkedWorktree && !rows.some((row) => row.path === worktree.currentPath)) {
		rows.push({ path: worktree.currentPath, branch: worktree.branch, isMain: false, isDirty: undefined });
	}
	return (
		<Modal
			open={open}
			onClose={onClose}
			className="worktree-modal"
			title={t("worktreeViewTitle")}
			icon={<FiGitBranch />}
			headerActions={
				<button
					type="button"
					className="worktree-refresh-btn"
					onClick={onRefresh}
					aria-label={t("worktreeRefresh")}
					title={t("worktreeRefresh")}
				>
					<FiRefreshCw />
				</button>
			}
		>
			<div className="worktree-modal-body">
				<p className="worktree-view-hint">{t("worktreeViewHint")}</p>
				{!worktree && <p className="worktree-empty">{t("worktreeEmpty")}</p>}
				<div className="worktree-view-list">
					{rows.map((row) => {
						const current = row.path === worktree?.currentPath;
						const name = row.branch || t("worktreeDetached");
						return (
							<article className={`worktree-card${current ? " current" : ""}`} key={row.path}>
								<div className="worktree-card-title">
									<FiGitBranch />
									<strong>{name}</strong>
									{current && <span className="worktree-current">{t("worktreeCurrent")}</span>}
								</div>
								<div className="worktree-card-path">{row.path}</div>
								<div className="worktree-card-actions">
									<span className={row.isDirty ? "worktree-dirty" : "worktree-status"}>
										{row.isMain
											? t("worktreeMain")
											: row.isDirty === undefined
												? t("worktreeBadgeLinked")
												: row.isDirty
													? t("worktreeHasChanges")
													: t("worktreeClean")}
									</span>
									{!current && (
										<button type="button" className="btn" onClick={() => onSwitch(row.path)}>
											{row.isMain ? t("worktreeActionSwitchMain") : t("worktreeSwitch")}
										</button>
									)}
								</div>
								{!row.isMain && (
									<details className="worktree-card-details">
										<summary>{t("worktreeManage")}</summary>
										<button
											type="button"
											className="btn danger"
											onClick={() => {
												if (window.confirm(t("worktreeActionRemoveConfirm", { path: row.path }))) onRemove(row.path);
											}}
										>
											<FiTrash2 />
											{t("worktreeActionRemove")}
										</button>
									</details>
								)}
							</article>
						);
					})}
				</div>
			</div>
		</Modal>
	);
}
