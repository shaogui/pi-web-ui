import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import type { ChatState } from "../../use-chat";
import type { UiSlotEntry } from "../../ui-slots";

export type ViewName =
	"chat" | "native-cli" | "terminal" | "git" | "canvas" | "devices" | "worktrees" | `plugin:${string}`;

export interface BarItemTheme {
	id: string;
	name: string;
	builtin: boolean;
	nameEn?: string;
	group?: "classic" | "builtin";
	scheme?: "dark" | "light";
}

export interface BarItemProps {
	entry: UiSlotEntry;
	bar: "top" | "bottom" | "left" | "right";
	chat: ChatState;
	view?: ViewName;
	/** Toggleable panels (terminal / SCM): highlight tracks open state (both can be open simultaneously). */
	termOpen?: boolean;
	gitOpen?: boolean;
	/** 工作树是浮层：高亮跟窗口开关走，`view` 仍然是 chat。 */
	worktreesOpen?: boolean;
	plugins?: { id: string; name?: string; error?: string; icon?: string; iconSvg?: string }[];
	onViewChange?: (view: ViewName) => void;
	onOpenPanel?: (side: "left" | "right") => void;
	onOpenSettings?: (initialSection?: string) => void;
	onOpenGlobalSearch?: () => void;
	onOpenBgTasks?: () => void;
	onOpenProjectPicker?: () => void;
	onOpenPluginMenu?: (el: HTMLElement) => void;
	isPluginMenuOpen?: boolean;
	isProjectPickerOpen?: boolean;
	onUiAction?: (item: UiSlotEntry, value?: string) => void;
	uiContextEntries?: UiSlotEntry[];
	zenMode?: boolean;
	onToggleZenMode?: () => void;
	onOpenSandboxModal?: () => void;
	onCreateCli?: (cwd?: string) => void;
	dropdownProps?: {
		theme?: string | null;
		themes?: BarItemTheme[];
		onThemeChange?: (themeId: string | null) => void;
		reloadThemes?: () => void;
		onLocaleModalOpen?: () => void;
		onThemeModalOpen?: () => void;
		onOpenUpdateCenter?: () => void;
		updateVersion?: string | null;
		updatePending?: boolean;
		updateTargetVersion?: string | null;
		updatesCount?: number;
		managed?: boolean;
		appVersion?: string;
	};
}

export type BarHostProps = Omit<BarItemProps, "entry" | "bar">;

export interface BarButtonDescriptor {
	iconNode: ReactNode;
	labelText: string;
	badgeNode: ReactNode;
	isActive: boolean;
	isTab: boolean;
	extraClasses: string;
	tipOverride?: string;
	onClick?: (e: ReactMouseEvent<HTMLButtonElement>) => void;
	onDoubleClick?: (e: ReactMouseEvent<HTMLButtonElement>) => void;
}
