import type { MouseEvent as ReactMouseEvent } from "react";
import { appSend } from "../../app-globals";
import { openContextMenu } from "../../context-menu-state";
import type { useT } from "../../i18n";
import { REQUIRED_TOPBAR_ITEM_IDS, restoreUiItem, type UiSlotEntry, type UiSlotId } from "../../ui-slots";

export interface OpenBarContextMenuParams {
	event: ReactMouseEvent;
	entry: UiSlotEntry;
	bar: "top" | "bottom" | "left" | "right";
	layout?: Parameters<typeof restoreUiItem>[0];
	uiContextEntries?: UiSlotEntry[];
	t: ReturnType<typeof useT>;
}

function makeHostMenuEntry(id: string, label: string, order: number): UiSlotEntry {
	return {
		id,
		slot: "contextmenu.topbar",
		source: "host",
		label,
		kind: "action",
		order,
		align: "start",
		hidden: false,
		userOverrides: [],
		arrangedBy: [],
	};
}

export function openBarItemContextMenu({
	event,
	entry,
	bar,
	layout,
	uiContextEntries,
	t,
}: OpenBarContextMenuParams): void {
	event.preventDefault();
	event.stopPropagation();

	const setItemSlot = (targetSlot: UiSlotId) => {
		const slots = { ...layout?.slots, [entry.id]: targetSlot };
		const align = { ...layout?.align };
		if ((targetSlot === "sidebar.left" || targetSlot === "sidebar.right") && !align[entry.id]) {
			align[entry.id] = "center";
		}
		appSend({ type: "set_settings", uiLayout: { ...layout, slots, ...(align[entry.id] ? { align } : {}) } });
	};

	const hideItem = () => {
		const hidden = new Set(layout?.hidden ?? []);
		hidden.add(entry.id);
		const shown = (layout?.shown ?? []).filter((x) => x !== entry.id);
		appSend({ type: "set_settings", uiLayout: { ...layout, hidden: [...hidden], shown } });
	};

	const restoreItem = () => {
		appSend({ type: "set_settings", uiLayout: restoreUiItem(layout, entry.id) });
	};

	const menuEntries: UiSlotEntry[] = [];
	if (bar !== "top") menuEntries.push(makeHostMenuEntry("host:move-top", t("moveToTop"), 10));
	if (bar !== "bottom") menuEntries.push(makeHostMenuEntry("host:move-bottom", t("moveToBottom"), 20));
	if (bar !== "left") menuEntries.push(makeHostMenuEntry("host:move-left", t("moveToLeft"), 30));
	if (bar !== "right") menuEntries.push(makeHostMenuEntry("host:move-right", t("moveToRight"), 40));
	if (!REQUIRED_TOPBAR_ITEM_IDS.has(entry.id)) {
		menuEntries.push(makeHostMenuEntry("host:hide-item", t("uiLayoutHide"), 50));
	}

	const hasOverrides =
		(entry.userOverrides && entry.userOverrides.length > 0) ||
		Boolean(
			layout?.slots?.[entry.id] ||
			layout?.labels?.[entry.id] ||
			layout?.align?.[entry.id] ||
			layout?.order?.includes(entry.id),
		);
	if (hasOverrides) {
		menuEntries.push(makeHostMenuEntry("host:restore-item", t("uiLayoutRestore"), 60));
	}
	if (uiContextEntries && uiContextEntries.length > 0) {
		menuEntries.push(...uiContextEntries);
	}

	openContextMenu({
		x: event.clientX,
		y: event.clientY,
		slot: "contextmenu.topbar",
		target: { id: entry.id, label: entry.label },
		entries: menuEntries,
		onHostAction: (actionEntry) => {
			if (actionEntry.id === "host:move-top") setItemSlot("topbar.primary");
			else if (actionEntry.id === "host:move-bottom") setItemSlot("bottombar");
			else if (actionEntry.id === "host:move-left") setItemSlot("sidebar.left");
			else if (actionEntry.id === "host:move-right") setItemSlot("sidebar.right");
			else if (actionEntry.id === "host:hide-item") hideItem();
			else if (actionEntry.id === "host:restore-item") restoreItem();
		},
	});
}
