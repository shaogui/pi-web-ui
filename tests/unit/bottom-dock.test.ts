// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { BottomDock } from "../../web/src/components/BottomDock";
import { LanguageProvider } from "../../web/src/i18n";
import { DEFAULT_TERMINAL_DOCK_PREFS, saveTerminalDockPrefs } from "../../web/src/terminal-dock";

let root: Root | null = null;

function mount(side: "bottom" | "left" | "right", onSideChange = vi.fn(), collapsed = false) {
	const container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	act(() => {
		root!.render(
			createElement(
				LanguageProvider,
				null,
				createElement(
					"div",
					{ className: "terminal-workspace" },
					createElement(BottomDock, {
						open: true,
						collapsed,
						onToggleCollapse: () => {},
						onHide: () => {},
						tabs: [
							{ id: "a", label: "A", element: createElement("div", null, "a") },
							{ id: "b", label: "B", element: createElement("div", null, "b") },
						],
						activeId: "a",
						onSelectTab: () => {},
						side,
						onSideChange,
					}),
				),
			),
		);
	});
	return { container, onSideChange };
}

function pointer(type: string, x: number, y: number): MouseEvent {
	const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
	Object.defineProperty(event, "pointerId", { value: 1 });
	return event;
}

afterEach(() => {
	if (root) act(() => root!.unmount());
	root = null;
	document.body.innerHTML = "";
	localStorage.clear();
	saveTerminalDockPrefs(DEFAULT_TERMINAL_DOCK_PREFS);
});

describe("BottomDock 三向停靠", () => {
	it("底部与手机默认纵向堆叠，只有左右停靠切为横向", () => {
		const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../web/src/drawer.css"), "utf8");
		expect(css).toMatch(/\.terminal-workspace\s*\{[^}]*flex-direction:\s*column/s);
		expect(css).toMatch(/\.terminal-workspace-left,\s*\.terminal-workspace-right\s*\{[^}]*flex-direction:\s*row/s);
	});

	it("侧向 dock 使用宽度、纵向分隔条和同一组件实例", () => {
		const { container } = mount("left");
		const dock = container.querySelector(".bottom-dock");
		expect(dock?.classList.contains("dock-left")).toBe(true);
		expect(dock?.querySelector(".td-grip")?.getAttribute("aria-orientation")).toBe("vertical");
		expect((dock as HTMLElement).style.getPropertyValue("--td-h")).not.toBe("");
	});

	it("侧向折叠后仍有可点击的展开键", () => {
		const onToggleCollapse = vi.fn();
		const container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		act(() => {
			root!.render(
				createElement(
					LanguageProvider,
					null,
					createElement(BottomDock, {
						open: true,
						collapsed: true,
						onToggleCollapse,
						onHide: () => {},
						tabs: [{ id: "a", label: "A", element: createElement("div") }],
						activeId: "a",
						onSelectTab: () => {},
						side: "right",
					}),
				),
			);
		});
		const button = container.querySelector<HTMLButtonElement>(".terminal-side-expand");
		expect(button).toBeTruthy();
		act(() => button!.click());
		expect(onToggleCollapse).toHaveBeenCalledTimes(1);
	});

	it("位置按钮把选择回传给单一偏好入口", () => {
		const { container, onSideChange } = mount("bottom");
		const buttons = container.querySelectorAll<HTMLButtonElement>(".terminal-dock-position");
		expect(buttons).toHaveLength(3);
		act(() => buttons[2].click());
		expect(onSideChange).toHaveBeenCalledWith("right");
	});

	it("拖动停靠手柄显示右侧预览并在松手后提交", () => {
		const { container, onSideChange } = mount("bottom");
		const workspace = container.querySelector<HTMLElement>(".terminal-workspace")!;
		vi.spyOn(workspace, "getBoundingClientRect").mockReturnValue({
			left: 100,
			top: 50,
			width: 1000,
			height: 800,
			right: 1100,
			bottom: 850,
			x: 100,
			y: 50,
			toJSON: () => ({}),
		});
		const handle = container.querySelector<HTMLButtonElement>(".terminal-dock-drag")!;
		handle.setPointerCapture = vi.fn();
		act(() => handle.dispatchEvent(pointer("pointerdown", 600, 80)));
		act(() => handle.dispatchEvent(pointer("pointermove", 950, 200)));
		expect(document.querySelector(".terminal-dock-preview.preview-right")).toBeTruthy();
		act(() => handle.dispatchEvent(pointer("pointerup", 950, 200)));
		expect(onSideChange).toHaveBeenCalledWith("right");
		expect(document.querySelector(".terminal-dock-preview")).toBeNull();
	});
});
