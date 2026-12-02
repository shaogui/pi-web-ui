import { useCallback, useEffect, useRef, useState } from "react";
import type { ViewName } from "../components/BarItem";
import { useSwipeDrawer } from "../use-swipe-drawer";
import { useT } from "../i18n";
import { openPageDesktop, pageDeviceId } from "../device-access";
import { readTerminalDockPrefs, saveTerminalDockPrefs } from "../terminal-dock";
import {
	BOTTOM_TAB_TERMINAL,
	RIGHT_TAB_SCM,
	panelCollapsedKey,
	readPanelCollapsed,
	readPanelWidth,
	readRightDockTab,
	savePanelCollapsed,
} from "./panel-utils";

/** 管理左右侧栏宽度/折叠、底栏终端抽屉、右栏标签与移动端滑动抽屉。 */
export function usePanelLayout(view: ViewName, setView: (v: ViewName) => void) {
	const t = useT();
	const initialTerminalDock = readTerminalDockPrefs();
	const [termDrawerOpen, setTermDrawerOpen] = useState(initialTerminalDock.open);
	const [termCollapsed, setTermCollapsed] = useState(initialTerminalDock.collapsed);
	const [bottomTab, setBottomTab] = useState(initialTerminalDock.activeTab ?? BOTTOM_TAB_TERMINAL);
	const [rightTab, setRightTab] = useState<string>(readRightDockTab);

	useEffect(() => {
		saveTerminalDockPrefs({ open: termDrawerOpen });
	}, [termDrawerOpen]);

	useEffect(() => {
		saveTerminalDockPrefs({ collapsed: termCollapsed });
	}, [termCollapsed]);

	useEffect(() => {
		saveTerminalDockPrefs({ activeTab: bottomTab });
	}, [bottomTab]);

	const [leftWidth, setLeftWidth] = useState(() => readPanelWidth("left"));
	const [rightWidth, setRightWidth] = useState(() => readPanelWidth("right"));
	const resizeLeft = useCallback((w: number) => setLeftWidth(w), []);
	const resizeRight = useCallback((w: number) => setRightWidth(w), []);
	const [leftCollapsed, setLeftCollapsed] = useState(() => readPanelCollapsed("left"));
	const [rightCollapsed, setRightCollapsed] = useState(() => readPanelCollapsed("right"));
	const gitDrawerOpen = !rightCollapsed && rightTab === RIGHT_TAB_SCM;

	const toggleLeft = useCallback(() => {
		setLeftCollapsed((v) => {
			try {
				localStorage.setItem(panelCollapsedKey("left"), v ? "0" : "1");
			} catch {}
			return !v;
		});
	}, []);

	const toggleRight = useCallback(() => {
		setRightCollapsed((v) => {
			savePanelCollapsed("right", !v);
			return !v;
		});
	}, []);

	useEffect(() => {
		if (!rightCollapsed || view !== "git") return;
		setView(termDrawerOpen ? "terminal" : "chat");
	}, [rightCollapsed, view, termDrawerOpen, setView]);

	const [drawer, setDrawer] = useState<"left" | "right" | null>(null);
	const layoutRef = useRef<HTMLDivElement | null>(null);
	const [isMobile, setIsMobile] = useState(() => window.matchMedia("(max-width: 768px)").matches);

	useEffect(() => {
		const open = () => {
			setView("chat");
			setRightCollapsed(false);
			if (isMobile) setDrawer("right");
		};
		window.addEventListener("pi:desktop-open", open);
		return () => window.removeEventListener("pi:desktop-open", open);
	}, [isMobile, setView]);

	useEffect(() => {
		if (!pageDeviceId()) return;
		const controller = new AbortController();
		void openPageDesktop(t, t("desktop.currentDevice"), controller.signal).catch(() => {});
		return () => controller.abort();
	}, [t]);

	useEffect(() => {
		const mq = window.matchMedia("(max-width: 768px)");
		const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
		mq.addEventListener("change", onChange);
		return () => mq.removeEventListener("change", onChange);
	}, []);

	useSwipeDrawer({
		enabled: isMobile && view === "chat",
		open: drawer,
		onOpenChange: setDrawer,
		container: layoutRef,
		backdropSelector: ".drawer-backdrop.persistent",
	});

	return {
		termDrawerOpen,
		setTermDrawerOpen,
		termCollapsed,
		setTermCollapsed,
		bottomTab,
		setBottomTab,
		rightTab,
		setRightTab,
		leftWidth,
		rightWidth,
		setRightWidth,
		resizeLeft,
		resizeRight,
		leftCollapsed,
		setLeftCollapsed,
		rightCollapsed,
		setRightCollapsed,
		gitDrawerOpen,
		toggleLeft,
		toggleRight,
		drawer,
		setDrawer,
		layoutRef,
		isMobile,
	};
}
