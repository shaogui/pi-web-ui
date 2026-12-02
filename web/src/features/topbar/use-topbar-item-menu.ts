import { useCallback, type MouseEvent as ReactMouseEvent } from "react";
import type { ChatState } from "../../use-chat";
import { REQUIRED_TOPBAR_ITEM_IDS, restoreUiItem, type UiSlotEntry, type UiSlotId } from "../../ui-slots";
import { openContextMenu } from "../../context-menu-state";
import { appSend } from "../../app-globals";
import { useI18n } from "../../i18n";

interface UseTopbarItemMenuParams {
	chat: ChatState;
	uiContextTopbar?: UiSlotEntry[];
}

/**
 * 构建并打开顶栏条目的右键上下文菜单（移动位置 / 隐藏 / 恢复默认 / 插件扩展项）。
 */
export function useTopbarItemMenu({ chat, uiContextTopbar }: UseTopbarItemMenuParams) {
	const { t } = useI18n();

	return useCallback(
		(e: ReactMouseEvent, id: string, label: string) => {
			e.preventDefault();
			e.stopPropagation();
			const layout = chat.settings?.uiLayout;
			const setItemSlot = (targetSlot: UiSlotId) => {
				const slots = { ...layout?.slots, [id]: targetSlot };
				const align = { ...layout?.align };
				if ((targetSlot === "sidebar.left" || targetSlot === "sidebar.right") && !align[id]) {
					align[id] = "center";
				}
				appSend({ type: "set_settings", uiLayout: { ...layout, slots, ...(align[id] ? { align } : {}) } });
			};
			const hideItem = () => {
				const hidden = new Set(layout?.hidden ?? []);
				hidden.add(id);
				const shown = (layout?.shown ?? []).filter((x) => x !== id);
				appSend({ type: "set_settings", uiLayout: { ...layout, hidden: [...hidden], shown } });
			};
			const restoreItem = () => {
				appSend({ type: "set_settings", uiLayout: restoreUiItem(layout, id) });
			};
			const menuEntries: UiSlotEntry[] = [
				{
					id: "host:move-bottom",
					slot: "contextmenu.topbar",
					source: "host",
					label: t("moveToBottom"),
					kind: "action",
					order: 10,
					align: "start",
					hidden: false,
					userOverrides: [],
					arrangedBy: [],
				},
				{
					id: "host:move-left",
					slot: "contextmenu.topbar",
					source: "host",
					label: t("moveToLeft"),
					kind: "action",
					order: 20,
					align: "start",
					hidden: false,
					userOverrides: [],
					arrangedBy: [],
				},
				{
					id: "host:move-right",
					slot: "contextmenu.topbar",
					source: "host",
					label: t("moveToRight"),
					kind: "action",
					order: 30,
					align: "start",
					hidden: false,
					userOverrides: [],
					arrangedBy: [],
				},
			];
			if (!REQUIRED_TOPBAR_ITEM_IDS.has(id)) {
				menuEntries.push({
					id: "host:hide-item",
					slot: "contextmenu.topbar",
					source: "host",
					label: t("uiLayoutHide"),
					kind: "action",
					order: 40,
					align: "start",
					hidden: false,
					userOverrides: [],
					arrangedBy: [],
				});
			}
			const hasCustomization = Boolean(
				layout?.slots?.[id] || layout?.labels?.[id] || layout?.align?.[id] || layout?.order?.includes(id),
			);
			if (hasCustomization) {
				menuEntries.push({
					id: "host:restore-item",
					slot: "contextmenu.topbar",
					source: "host",
					label: t("uiLayoutRestore"),
					kind: "action",
					order: 50,
					align: "start",
					hidden: false,
					userOverrides: [],
					arrangedBy: [],
				});
			}
			if (uiContextTopbar && uiContextTopbar.length > 0) {
				menuEntries.push(...uiContextTopbar);
			}
			openContextMenu({
				x: e.clientX,
				y: e.clientY,
				slot: "contextmenu.topbar",
				target: { id, label },
				entries: menuEntries,
				onHostAction: (entry) => {
					if (entry.id === "host:move-bottom") setItemSlot("bottombar");
					else if (entry.id === "host:move-left") setItemSlot("sidebar.left");
					else if (entry.id === "host:move-right") setItemSlot("sidebar.right");
					else if (entry.id === "host:hide-item") hideItem();
					else if (entry.id === "host:restore-item") restoreItem();
				},
			});
		},
		[chat.settings?.uiLayout, t, uiContextTopbar],
	);
}
