// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WorktreeModal, useWorktreeRefresh } from "../../web/src/components/WorktreeBanner";
import type { WorktreeInfo } from "../../server/protocol";
vi.mock("../../web/src/i18n", () => ({ useT: () => (key: string) => key }));
let root: Root;
let container: HTMLDivElement;
const refresh = vi.fn();
const switchTree = vi.fn();
const remove = vi.fn();
const close = vi.fn();
const info: WorktreeInfo = {
	isLinkedWorktree: false,
	currentPath: "/repo",
	mainPath: "/repo",
	mainBranch: "main",
	linkedWorktrees: [
		{
			path: "/repo/wt",
			branch: "feature/" + "long-name-".repeat(20),
			isMain: false,
			isCurrent: false,
			isDirty: true,
			uncommittedCount: 1,
		},
		{ path: "/repo/detached", isMain: false, isCurrent: false, isDirty: false, uncommittedCount: 0 },
	],
};
/** 浮层走 `Modal`（createPortal 到 document.body），所以查询落在 document 上。 */
function q<T extends Element = HTMLElement>(selector: string) {
	return document.querySelector(selector) as T | null;
}
function qa(selector: string) {
	return document.querySelectorAll(selector);
}
function render(value: WorktreeInfo | undefined = info, open = true) {
	act(() =>
		root.render(
			React.createElement(WorktreeModal, {
				open,
				worktree: value,
				onRefresh: refresh,
				onSwitch: switchTree,
				onRemove: remove,
				onClose: close,
			}),
		),
	);
}
function click(selector: string) {
	act(() => (q<HTMLButtonElement>(selector) as HTMLButtonElement).click());
}
beforeEach(() => {
	(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
	vi.useFakeTimers();
	vi.clearAllMocks();
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});
afterEach(() => {
	act(() => root.unmount());
	container.remove();
	vi.useRealTimers();
	vi.restoreAllMocks();
});
it("shows full branch names, detached HEAD, dirty state and a main repository in a modal", () => {
	render();
	expect(q(".worktree-banner")).toBeNull();
	expect(qa(".modal.worktree-modal")).toHaveLength(1);
	expect(qa(".worktree-card")).toHaveLength(3);
	expect(document.body.textContent).toContain(info.linkedWorktrees[0].branch);
	expect(document.body.textContent).toContain("worktreeDetached");
	expect(q(".worktree-dirty")?.textContent).toBe("worktreeHasChanges");
	expect(q(".current .worktree-card-path")?.textContent).toBe("/repo");
	expect(refresh).toHaveBeenCalled();
	click(".worktree-card:nth-child(2) .worktree-card-actions button");
	expect(switchTree).toHaveBeenCalledWith("/repo/wt");
	expect(close).not.toHaveBeenCalled();
});
it("does not render the dialog body while closed", () => {
	render(info, false);
	expect(q(".worktree-modal")).toBeNull();
	expect(qa(".worktree-card")).toHaveLength(0);
});
it("closes from the header ✕ instead of navigating a page", () => {
	render();
	click(".worktree-modal .modal-close");
	expect(close).toHaveBeenCalledOnce();
});
it("keeps removal in collapsed details and respects cancellation without force", () => {
	render();
	const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
	expect(q(".worktree-card-details")?.hasAttribute("open")).toBe(false);
	click(".worktree-card-details button");
	expect(remove).not.toHaveBeenCalled();
	confirm.mockReturnValue(true);
	click(".worktree-card-details button");
	expect(remove).toHaveBeenCalledExactlyOnceWith("/repo/wt");
});
it("supports current worktrees missing from sibling lists and returning to main", () => {
	render({ ...info, isLinkedWorktree: true, currentPath: "/repo/other", branch: "other" });
	expect(qa(".worktree-card")).toHaveLength(4);
	expect(q(".current strong")?.textContent).toBe("other");
	click(".worktree-card:first-child .worktree-card-actions button");
	expect(switchTree).toHaveBeenCalledWith("/repo");
	expect(close).not.toHaveBeenCalled();
});
it("refreshes outside the dialog, on focus and interval, and cleans up on unmount", () => {
	function Refresh() {
		useWorktreeRefresh("/repo", refresh);
		return null;
	}
	act(() => root.render(React.createElement(Refresh)));
	expect(refresh).toHaveBeenCalledTimes(1);
	act(() => window.dispatchEvent(new Event("focus")));
	act(() => vi.advanceTimersByTime(30_000));
	expect(refresh).toHaveBeenCalledTimes(3);
	act(() => root.render(null));
	window.dispatchEvent(new Event("focus"));
	vi.advanceTimersByTime(30_000);
	expect(refresh).toHaveBeenCalledTimes(3);
});
