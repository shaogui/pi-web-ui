// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { usePanelLayout } from "../../web/src/app/use-panel-layout";
import { LanguageProvider } from "../../web/src/i18n";
import { DEFAULT_TERMINAL_DOCK_PREFS, saveTerminalDockPrefs } from "../../web/src/terminal-dock";

let root: Root | null = null;
let layout: ReturnType<typeof usePanelLayout> | null = null;

function Probe() {
	layout = usePanelLayout("chat", () => {});
	return null;
}

beforeEach(() => {
	localStorage.clear();
	localStorage.setItem(
		"pi-web-ui:terminal-dock:v1",
		JSON.stringify({
			...DEFAULT_TERMINAL_DOCK_PREFS,
			side: "right",
			open: true,
			collapsed: true,
			activeTab: "plugin:notes",
		}),
	);
	vi.stubGlobal("matchMedia", () => ({
		matches: false,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));
});

afterEach(() => {
	if (root) act(() => root!.unmount());
	root = null;
	layout = null;
	vi.unstubAllGlobals();
	localStorage.clear();
	saveTerminalDockPrefs(DEFAULT_TERMINAL_DOCK_PREFS);
});

describe("终端布局状态恢复", () => {
	it("首屏读取停靠偏好并持续写回可见、折叠和活动标签", () => {
		const container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		act(() => {
			root!.render(createElement(LanguageProvider, null, createElement(Probe)));
		});
		expect(layout?.termDrawerOpen).toBe(true);
		expect(layout?.termCollapsed).toBe(true);
		expect(layout?.bottomTab).toBe("plugin:notes");

		act(() => {
			layout!.setTermDrawerOpen(false);
			layout!.setTermCollapsed(false);
			layout!.setBottomTab("host:bottom-terminal");
		});
		const saved = JSON.parse(localStorage.getItem("pi-web-ui:terminal-dock:v1") ?? "{}");
		expect(saved).toMatchObject({
			side: "right",
			open: false,
			collapsed: false,
			activeTab: "host:bottom-terminal",
		});
	});
});
