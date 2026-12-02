import type { MessageKey } from "../i18n/catalog";
import type { Translate } from "../i18n";
import { isZhLocale } from "../i18n";

export const PANEL_MIN = 180;
export const PANEL_MAX = 520;
// 右栏还要装“文件列表 + diff”（源代码管理标签），给它更宽的上限。
export const PANEL_MAX_RIGHT = 780;
export const PANEL_DEFAULT = 240;
/** 切到源代码管理标签时的最小右栏宽度：再窄就只剩一列文件名了。 */
export const SCM_DOCK_MIN_W = 560;
export const RIGHT_TAB_FILES = "files";
export const RIGHT_TAB_SCM = "scm";
export const BOTTOM_TAB_TERMINAL = "host:bottom-terminal";

export type PanelSide = "left" | "right";
export const panelMax = (side: PanelSide) => (side === "right" ? PANEL_MAX_RIGHT : PANEL_MAX);
export const panelWidthKey = (side: PanelSide) => `pi-web-ui:${side}-panel-width`;

export function readPanelWidth(side: PanelSide): number {
	try {
		const v = Number(localStorage.getItem(panelWidthKey(side)));
		return Number.isFinite(v) && v >= PANEL_MIN && v <= panelMax(side) ? v : PANEL_DEFAULT;
	} catch {
		return PANEL_DEFAULT;
	}
}

export const panelCollapsedKey = (side: PanelSide) => `pi-web-ui:${side}-panel-collapsed`;
export function savePanelCollapsed(side: PanelSide, collapsed: boolean): void {
	try {
		localStorage.setItem(panelCollapsedKey(side), collapsed ? "1" : "0");
	} catch {}
}

export function readPanelCollapsed(side: PanelSide): boolean {
	try {
		return localStorage.getItem(panelCollapsedKey(side)) === "1";
	} catch {
		return false;
	}
}

/** 右栏标签的选中态由 SlotTabs 持久化，这里只读一份用于顶栏高亮。 */
export function readRightDockTab(): string {
	try {
		return localStorage.getItem("pi-web-ui:rightpanel:tab") ?? RIGHT_TAB_FILES;
	} catch {
		return RIGHT_TAB_FILES;
	}
}

export type TransitionView = {
	textKey?: MessageKey;
	textVars?: Record<string, string | number>;
	text: string;
	textEn: string;
};

/** Client transitions carry a dictionary key; server progress messages still ship pre-rendered text. */
export function transitionLabel(transition: TransitionView, locale: string, t: Translate): string {
	if (transition.textKey) return t(transition.textKey, transition.textVars);
	return !isZhLocale(locale) && transition.textEn ? transition.textEn : transition.text;
}

const PLUGIN_PATH_GRANTS_KEY = "pi-web-ui:plugin-path-grants";
const pluginPathGrantsKey = (pluginId?: string) =>
	pluginId ? `${PLUGIN_PATH_GRANTS_KEY}:${pluginId}` : PLUGIN_PATH_GRANTS_KEY;

function parseGrants(raw: string | null): string[] {
	if (raw === null) return [];
	try {
		const arr = JSON.parse(raw) as unknown;
		return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
	} catch {
		return [];
	}
}

export function readPluginPathGrants(pluginId?: string): string[] {
	try {
		const key = pluginPathGrantsKey(pluginId);
		if (localStorage.getItem(key) !== null) return parseGrants(localStorage.getItem(key));
		if (!pluginId) return [];
		const grants = parseGrants(localStorage.getItem(PLUGIN_PATH_GRANTS_KEY));
		localStorage.setItem(key, JSON.stringify(grants));
		return grants;
	} catch {
		return [];
	}
}

export function addPluginPathGrant(path: string, pluginId?: string): void {
	try {
		const next = [...new Set([...readPluginPathGrants(pluginId), path])];
		localStorage.setItem(pluginPathGrantsKey(pluginId), JSON.stringify(next));
	} catch {}
}
