import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatState, UpdateAllItem } from "../../use-chat";
import type { CommandDef } from "../../types";
import type { ViewName } from "../../components/BarItem";
import { buildUpdateCommand } from "../../update-command";
import { randomUuid } from "../../uuid";
import { appSend, useAppGlobals, useIsManaged, useServiceInfo } from "../../app-globals";
import { isDesktopShell } from "../../desktop";
import { useDesktopUpdater } from "../../desktop-updater";
import { resolveUpdateCenter } from "../../update-verdict";

interface UseTopbarUpdateParams {
	chat: ChatState;
	terminal: {
		create: (tab: {
			id: string;
			conversationId: string;
			title: string;
			cwd: string;
			cols: number;
			rows: number;
			running: boolean;
			exitCode: null;
			command: CommandDef;
		}) => void;
		restart: (id: string) => void;
		select?: (id: string) => void;
	};
	onViewChange: (v: ViewName, opts?: { skipAutoCreate?: boolean }) => void;
}

/**
 * 管理顶栏更新中心状态、桌面/Web 版本判定及依赖更新终端任务触发。
 */
export function useTopbarUpdate({ chat, terminal, onViewChange }: UseTopbarUpdateParams) {
	const { appVersion } = useAppGlobals();
	const managed = useIsManaged();
	const service = useServiceInfo();
	const [restarting, setRestarting] = useState(false);
	useEffect(() => {
		if (restarting && chat.status === "open") setRestarting(false);
	}, [restarting, chat.status]);

	const [langOpen, setLangOpen] = useState(false);
	const [themeOpen, setThemeOpen] = useState(false);
	const [updateOpen, setUpdateOpen] = useState(false);
	const inDesktopShell = isDesktopShell();
	const desktopUpdater = useDesktopUpdater();
	const [localeModalOpen, setLocaleModalOpen] = useState(false);

	const updateCenter = useMemo(
		() =>
			resolveUpdateCenter({
				inDesktopShell,
				desktop: desktopUpdater.state,
				desktopActionError: desktopUpdater.actionError,
				update: chat.update,
				updatesAll: chat.updatesAll,
				updatesSdk: chat.updatesSdk,
			}),
		[inDesktopShell, desktopUpdater.state, desktopUpdater.actionError, chat.update, chat.updatesAll, chat.updatesSdk],
	);
	const shownVersion = inDesktopShell
		? (desktopUpdater.state?.currentVersion ?? chat.update?.current)
		: chat.update?.current;
	const updateWaiting = updateCenter.hasPending;
	const waitingVersion = inDesktopShell ? (desktopUpdater.state?.targetVersion ?? null) : (chat.update?.latest ?? null);
	const updatesCount = updateCenter.pendingCount;

	const updateTermIdsRef = useRef<Set<string>>(new Set());
	useEffect(() => {
		if (updateTermIdsRef.current.size === 0) return;
		let finished = false;
		for (const tid of Array.from(updateTermIdsRef.current)) {
			const tm = chat.terminals.find((t) => t.id === tid);
			if (tm && !tm.running) {
				updateTermIdsRef.current.delete(tid);
				finished = true;
			}
		}
		if (finished && chat.ready) {
			appSend({ type: "check_update" });
			appSend({ type: "check_updates_all", force: true });
		}
	}, [chat.terminals, chat.ready]);

	const runPkgUpdate = (items: UpdateAllItem[], title: string) => {
		if (!chat.ready || items.length === 0) return;
		const cmd: CommandDef = {
			name: title,
			command: buildUpdateCommand(items),
			cwd: "${pwd}",
		};
		const existing = chat.terminals.find((tm) => tm.title === title);
		const targetId = existing ? existing.id : randomUuid();
		if (existing) {
			updateTermIdsRef.current.add(existing.id);
			terminal.restart(existing.id);
			appSend({
				type: "run_command",
				terminalId: existing.id,
				conversationId: existing.conversationId,
				command: cmd,
				cols: 80,
				rows: 24,
			});
		} else {
			updateTermIdsRef.current.add(targetId);
			terminal.create({
				id: targetId,
				conversationId: chat.activeConversationId || chat.state?.conversationId || "",
				title,
				cwd: chat.state?.cwd ?? "",
				cols: 80,
				rows: 24,
				running: true,
				exitCode: null,
				command: cmd,
			});
		}
		setUpdateOpen(false);
		terminal.select?.(targetId);
		onViewChange("terminal", { skipAutoCreate: true });
	};

	const openUpdateCenter = () => {
		setUpdateOpen(true);
		if (inDesktopShell) desktopUpdater.refresh();
		else appSend({ type: "check_update" });
		appSend({ type: "check_updates_all" });
	};

	return {
		appVersion,
		managed,
		service,
		restarting,
		setRestarting,
		langOpen,
		setLangOpen,
		themeOpen,
		setThemeOpen,
		updateOpen,
		setUpdateOpen,
		inDesktopShell,
		desktopUpdater,
		localeModalOpen,
		setLocaleModalOpen,
		updateCenter,
		shownVersion,
		updateWaiting,
		waitingVersion,
		updatesCount,
		runPkgUpdate,
		openUpdateCenter,
	};
}
