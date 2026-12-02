import { useState, type MouseEvent as ReactMouseEvent } from "react";
import { FiDownload, FiSun } from "react-icons/fi";
import { LuLanguages } from "react-icons/lu";
import { Dropdown, DropdownItem } from "../../components/Dropdown";
import { isZhLocale, useI18n, useT } from "../../i18n";
import type { ChatState } from "../../use-chat";
import type { BarItemProps, BarItemTheme } from "./types";

function localeShort(code: string): string {
	if (code === "zh-TW") return "TW";
	if (code.startsWith("zh")) return "ZH";
	if (code.startsWith("ja")) return "JA";
	if (code.startsWith("ko")) return "KO";
	if (code.startsWith("fr")) return "FR";
	if (code.startsWith("de")) return "DE";
	if (code.startsWith("es")) return "ES";
	if (code.startsWith("ru")) return "RU";
	if (code.startsWith("pt")) return "PT";
	if (code.startsWith("it")) return "IT";
	return "EN";
}

interface MenuCommonProps {
	id: string;
	bar: "top" | "bottom" | "left" | "right";
	direction: "down" | "up" | "left" | "right";
	named: (fallback: string) => string;
	withName: (value: string) => string;
	onContextMenu: (e: ReactMouseEvent) => void;
	dropdownProps?: BarItemProps["dropdownProps"];
}

export function BarLanguageMenu({
	id,
	bar,
	direction,
	named,
	withName,
	onContextMenu,
	dropdownProps,
}: MenuCommonProps) {
	const t = useT();
	const { locale, packs, setLocale } = useI18n();
	const [langOpen, setLangOpen] = useState(false);

	return (
		<Dropdown
			direction={direction}
			align={bar === "right" ? "right" : "left"}
			portal={true}
			open={langOpen}
			onOpenChange={setLangOpen}
			tip={named(t("language"))}
			caret={false}
			triggerClassName="bar-item chip"
			onContextMenu={onContextMenu}
			dataBarItem={id}
			trigger={
				<>
					<LuLanguages className="bar-item-icon" />
					<span className="chip-sub bar-item-text">{withName(localeShort(locale))}</span>
				</>
			}
		>
			<div className="dd-header">{t("language")}</div>
			{packs.map((l) => (
				<DropdownItem
					key={l.code}
					active={locale === l.code}
					onClick={() => {
						setLocale(l.code);
						setLangOpen(false);
					}}
				>
					{l.nativeName}
				</DropdownItem>
			))}
			{dropdownProps?.onLocaleModalOpen ? (
				<DropdownItem
					onClick={() => {
						setLangOpen(false);
						dropdownProps.onLocaleModalOpen?.();
					}}
				>
					<FiDownload /> {t("localeGetMore")}
				</DropdownItem>
			) : null}
		</Dropdown>
	);
}

export function BarThemeMenu({ id, bar, direction, named, onContextMenu, dropdownProps }: MenuCommonProps) {
	const t = useT();
	const { locale } = useI18n();
	const [themeOpen, setThemeOpen] = useState(false);
	const themes = dropdownProps?.themes ?? [];
	const currentTheme = dropdownProps?.theme ?? null;
	const classics = themes.filter((th) => th.group === "classic");
	const builtins = themes.filter((th) => th.group !== "classic");
	const themeLabel = (th: BarItemTheme) => {
		const base = isZhLocale(locale) ? th.name : (th.nameEn ?? th.name);
		const scheme = th.scheme === "light" ? t("themeLight") : th.scheme === "dark" ? t("themeDark") : "";
		if (!scheme) return base;
		return isZhLocale(locale) ? `${base} (${scheme})` : `${base} (${scheme})`;
	};

	return (
		<Dropdown
			direction={direction}
			align={bar === "right" ? "right" : "left"}
			portal={true}
			open={themeOpen}
			onOpenChange={(v) => {
				setThemeOpen(v);
				if (v && themes.length === 0) dropdownProps?.reloadThemes?.();
			}}
			tip={named(t("theme"))}
			caret={false}
			triggerClassName="bar-item chip"
			onContextMenu={onContextMenu}
			dataBarItem={id}
			trigger={
				<>
					<FiSun className="bar-item-icon" />
					<span className="chip-sub bar-item-text">{named(t("theme"))}</span>
				</>
			}
		>
			{classics.length > 0 && (
				<>
					<div className="dd-header">{t("themeGroupClassics")}</div>
					{classics.map((th) => (
						<DropdownItem
							key={th.id}
							active={currentTheme === th.id}
							onClick={() => {
								dropdownProps?.onThemeChange?.(th.id);
								setThemeOpen(false);
							}}
						>
							{themeLabel(th)}
						</DropdownItem>
					))}
				</>
			)}
			<div className="dd-header">{classics.length > 0 ? t("themeGroupBuiltin") : t("theme")}</div>
			<DropdownItem
				active={currentTheme === null}
				onClick={() => {
					dropdownProps?.onThemeChange?.(null);
					setThemeOpen(false);
				}}
			>
				{t("themeDefault")}
			</DropdownItem>
			{builtins.map((th) => (
				<DropdownItem
					key={th.id}
					active={currentTheme === th.id}
					onClick={() => {
						dropdownProps?.onThemeChange?.(th.id);
						setThemeOpen(false);
					}}
				>
					{themeLabel(th)}
				</DropdownItem>
			))}
			{dropdownProps?.onThemeModalOpen ? (
				<DropdownItem
					onClick={() => {
						setThemeOpen(false);
						dropdownProps.onThemeModalOpen?.();
					}}
				>
					<FiDownload /> {t("themeGetMore")}
				</DropdownItem>
			) : null}
		</Dropdown>
	);
}

export function BarUpdateChip({
	id,
	chat,
	named,
	withName,
	onContextMenu,
	dropdownProps,
}: {
	id: string;
	chat: ChatState;
	named: (fallback: string) => string;
	withName: (value: string) => string;
	onContextMenu: (e: ReactMouseEvent) => void;
	dropdownProps?: BarItemProps["dropdownProps"];
}) {
	const t = useT();
	const updatesCount = dropdownProps?.updatesCount ?? 0;

	if (dropdownProps?.managed) {
		return (
			<span
				className="bar-item chip"
				title={t("updatesManaged")}
				data-tip={t("updatesManaged")}
				onContextMenu={onContextMenu}
				data-bar-item={id}
			>
				<FiDownload className="bar-item-icon" />
				<span className="chip-sub bar-item-text">
					{withName(`v${dropdownProps?.appVersion ?? chat.update?.current ?? "…"}`)}
				</span>
			</span>
		);
	}

	return (
		<div className="dropdown right fit">
			<button
				type="button"
				className="bar-item chip"
				onClick={() => dropdownProps?.onOpenUpdateCenter?.()}
				onContextMenu={onContextMenu}
				data-bar-item={id}
				title={named(t("update"))}
				data-tip={named(t("update"))}
				aria-haspopup="dialog"
			>
				<FiDownload className="bar-item-icon" />
				<span className="chip-sub bar-item-text">
					{withName(`v${dropdownProps?.updateVersion ?? chat.update?.current ?? "…"}`)}
				</span>
				{dropdownProps?.updatePending ? (
					<span
						className="update-dot"
						title={t("updateAvailable", { version: dropdownProps?.updateTargetVersion ?? "" })}
					/>
				) : null}
				{updatesCount > 0 && <span className="update-badge">{updatesCount}</span>}
			</button>
		</div>
	);
}
