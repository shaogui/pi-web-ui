import { useEffect, useRef, useState, type RefObject } from "react";

export const COMPOSER_MIN_H = 40;
export const COMPOSER_H_KEY = "pi-web-ui:composer-height";

export function getComposerSafeMaxH(maxH: number): number {
	if (typeof window === "undefined") return maxH;
	return Math.max(160, Math.min(maxH, Math.floor(window.innerHeight * 0.42)));
}

export interface UseComposerResizeOptions {
	maxH: number;
	text: string;
	attachmentsCount: number;
	quickPhrasesEnabled: boolean;
	quickPhrasesCount: number;
	taRef: RefObject<HTMLTextAreaElement | null>;
	composerRef: RefObject<HTMLDivElement | null>;
	attachRowRef: RefObject<HTMLDivElement | null>;
	quickRowRef: RefObject<HTMLDivElement | null>;
}

export function useComposerResize({
	maxH,
	text,
	attachmentsCount,
	quickPhrasesEnabled,
	quickPhrasesCount,
	taRef,
	composerRef,
	attachRowRef,
	quickRowRef,
}: UseComposerResizeOptions) {
	const [composerH, setComposerH] = useState<number | null>(() => {
		try {
			const v = Number(localStorage.getItem(COMPOSER_H_KEY));
			if (Number.isFinite(v) && v > COMPOSER_MIN_H + 4) {
				return Math.min(v, maxH);
			}
		} catch {}
		return null;
	});
	const dragResizeRef = useRef<{ startY: number; startH: number; next: number | null } | null>(null);

	useEffect(() => {
		const ta = taRef.current;
		const box = composerRef.current;
		if (!ta || !box) return;
		const list = ta.closest("main")?.querySelector<HTMLElement>(".messages");
		const hBefore = box.getBoundingClientRect().height;
		const stBefore = list?.scrollTop ?? 0;

		const maxCap = getComposerSafeMaxH(maxH);
		ta.style.maxHeight = `${maxCap}px`;

		const isManualFixed = composerH != null && composerH > COMPOSER_MIN_H + 4;
		let h: number;

		ta.style.height = "auto";
		const naturalH = ta.scrollHeight;

		if (isManualFixed) {
			h = Math.min(composerH, maxCap);
		} else {
			h = Math.min(Math.max(naturalH, COMPOSER_MIN_H), maxCap);
		}

		ta.style.height = `${h}px`;
		ta.style.overflowY = naturalH > h ? "auto" : "hidden";

		if (list) {
			const grew = box.getBoundingClientRect().height - hBefore;
			list.scrollTop = stBefore + grew;
		}
	}, [text, composerH, maxH]);

	useEffect(() => {
		// 输入框上方的带子只有一个单源：附件行 / 快捷短语行，谁在就量谁，
		// 相邻间距 6px 与 CSS 的 margin-bottom 对齐（`--composer-strip` 由它算出来）。
		const rows = [attachRowRef.current, quickRowRef.current].filter((el): el is HTMLDivElement => el !== null);
		const root = document.documentElement;
		if (rows.length === 0) {
			root.style.removeProperty("--quick-row-h");
			return;
		}
		const apply = () => {
			const total = rows.reduce((n, el) => n + el.offsetHeight, 0) + Math.max(0, rows.length - 1) * 6;
			root.style.setProperty("--quick-row-h", `${total}px`);
		};
		apply();
		const ro = new ResizeObserver(apply);
		for (const el of rows) ro.observe(el);
		return () => {
			ro.disconnect();
			root.style.removeProperty("--quick-row-h");
		};
	}, [attachmentsCount, quickPhrasesEnabled, quickPhrasesCount]);

	return {
		composerH,
		setComposerH,
		dragResizeRef,
	};
}
