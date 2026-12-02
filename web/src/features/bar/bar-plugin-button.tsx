import type { ReactNode } from "react";
import { PluginIcon } from "../../plugin-icon";
import type { UiSlotEntry } from "../../ui-slots";
import type { ChatState } from "../../use-chat";
import type { BarButtonDescriptor, BarItemProps, ViewName } from "./types";

export function resolvePluginBarButton(params: {
	entry: UiSlotEntry;
	bar: BarItemProps["bar"];
	chat: ChatState;
	view?: ViewName;
	plugins?: BarItemProps["plugins"];
	onViewChange?: BarItemProps["onViewChange"];
	onUiAction?: BarItemProps["onUiAction"];
}): BarButtonDescriptor {
	const { entry, bar, chat, view, plugins, onViewChange, onUiAction } = params;

	if (entry.kind === "view") {
		const target = entry.view ?? "";
		const isActive = view === target;
		const pluginList = plugins ?? chat.plugins ?? [];
		const meta = pluginList.find((p) => `plugin:${p.id}` === entry.source);
		const isBroken = Boolean(meta?.error);
		const svg = entry.iconSvg || meta?.iconSvg;
		const glyph = entry.icon || meta?.icon;
		const iconNode: ReactNode = svg ? (
			<PluginIcon icon={glyph} iconSvg={svg} className="bar-item-icon plugin-icon-svg" />
		) : glyph ? (
			<span className="bar-item-icon bar-item-glyph">{glyph}</span>
		) : null;

		return {
			iconNode,
			labelText: entry.label,
			badgeNode: null,
			isActive,
			isTab: true,
			extraClasses: `plugin-tab${isBroken ? " broken" : ""}`,
			tipOverride: meta?.error ? `${entry.label}: ${meta.error}` : undefined,
			onClick: () => onViewChange?.(target as ViewName),
		};
	}

	const svg = entry.iconSvg;
	const glyph = entry.icon;
	const iconNode: ReactNode = svg ? (
		<PluginIcon icon={glyph} iconSvg={svg} className="bar-item-icon plugin-icon-svg" />
	) : glyph ? (
		<span className="bar-item-icon bar-item-glyph">{glyph}</span>
	) : null;

	return {
		iconNode,
		labelText: entry.label,
		badgeNode: entry.badge ? <span className="bar-item-badge">{entry.badge}</span> : null,
		isActive: false,
		isTab: false,
		extraClasses: bar === "bottom" ? "status-item status-action chip" : "chip",
		onClick: () => onUiAction?.(entry),
	};
}
