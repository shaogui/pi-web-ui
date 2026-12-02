import { useCallback, type PointerEvent as ReactPointerEvent } from "react";
import { FiChevronLeft, FiChevronRight } from "react-icons/fi";
import { useT } from "../i18n";
import { PANEL_DEFAULT, PANEL_MIN, panelMax, panelWidthKey, type PanelSide } from "./panel-utils";

export function ResizeHandle({
	side,
	width,
	onResize,
}: {
	side: PanelSide;
	width: number;
	onResize: (w: number) => void;
}) {
	const t = useT();
	const onPointerDown = useCallback(
		(e: ReactPointerEvent<HTMLDivElement>) => {
			e.preventDefault();
			const startX = e.clientX;
			const startW = width;
			let last = startW;
			const move = (ev: PointerEvent) => {
				const delta = side === "left" ? ev.clientX - startX : startX - ev.clientX;
				last = Math.min(panelMax(side), Math.max(PANEL_MIN, Math.round(startW + delta)));
				onResize(last);
			};
			const up = () => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", up);
				document.body.classList.remove("panel-resizing");
				try {
					localStorage.setItem(panelWidthKey(side), String(last));
				} catch {}
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", up);
			document.body.classList.add("panel-resizing");
		},
		[side, width, onResize],
	);
	return (
		<div
			className={`resize-handle resize-${side}`}
			title={t("dragToResize")}
			onPointerDown={onPointerDown}
			onDoubleClick={() => onResize(PANEL_DEFAULT)}
		/>
	);
}

export function PanelRail({ side, onClick }: { side: PanelSide; onClick: () => void }) {
	const t = useT();
	return (
		<button type="button" className={`panel-rail panel-rail-${side}`} title={t("expandPanel")} onClick={onClick}>
			{side === "left" ? <FiChevronRight /> : <FiChevronLeft />}
		</button>
	);
}
