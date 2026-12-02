import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { FiMove } from "react-icons/fi";
import { useT } from "../i18n";
import { useOverlayZIndex } from "../overlay-stack";
import { terminalDockSideAtPoint, type TerminalDockSide } from "../terminal-dock";

interface DockDragState {
	x: number;
	y: number;
	side: TerminalDockSide | null;
	rect: { left: number; top: number; width: number; height: number };
}

export function TerminalDockControls({
	side,
	onSideChange,
}: {
	side: TerminalDockSide;
	onSideChange: (side: TerminalDockSide) => void;
}) {
	const t = useT();
	const [drag, setDrag] = useState<DockDragState | null>(null);
	const dragRef = useRef<DockDragState | null>(null);
	const zIndex = useOverlayZIndex(Boolean(drag));

	const onDragDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
		if (event.button !== 0) return;
		const workspace = event.currentTarget.closest(".terminal-workspace");
		const rect = workspace?.getBoundingClientRect();
		if (!rect || rect.width <= 0 || rect.height <= 0) return;
		event.preventDefault();
		const handle = event.currentTarget;
		handle.setPointerCapture(event.pointerId);
		document.body.classList.add("terminal-dock-dragging");
		const bounds = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
		const move = (pointer: PointerEvent) => {
			const next = {
				x: pointer.clientX,
				y: pointer.clientY,
				side: terminalDockSideAtPoint(pointer.clientX, pointer.clientY, bounds),
				rect: bounds,
			};
			dragRef.current = next;
			setDrag(next);
		};
		const finish = (pointer?: PointerEvent) => {
			handle.removeEventListener("pointermove", move);
			handle.removeEventListener("pointerup", finish);
			handle.removeEventListener("pointercancel", finish);
			document.body.classList.remove("terminal-dock-dragging");
			const target = pointer?.type === "pointercancel" ? null : dragRef.current?.side;
			dragRef.current = null;
			setDrag(null);
			if (target) onSideChange(target);
		};
		handle.addEventListener("pointermove", move);
		handle.addEventListener("pointerup", finish);
		handle.addEventListener("pointercancel", finish);
	};

	const previewStyle: CSSProperties | undefined = drag?.side
		? drag.side === "bottom"
			? {
					left: drag.rect.left,
					top: drag.rect.top + drag.rect.height * 0.65,
					width: drag.rect.width,
					height: drag.rect.height * 0.35,
				}
			: {
					left: drag.side === "left" ? drag.rect.left : drag.rect.left + drag.rect.width * 0.75,
					top: drag.rect.top,
					width: drag.rect.width * 0.25,
					height: drag.rect.height,
				}
		: undefined;

	return (
		<>
			<div className="terminal-dock-positions" role="group" aria-label={t("termDockPosition")}>
				{(["left", "bottom", "right"] as const).map((position) => (
					<button
						key={position}
						type="button"
						className={`icon-btn terminal-dock-position${side === position ? " on" : ""}`}
						aria-pressed={side === position}
						title={t(position === "left" ? "termDockLeft" : position === "right" ? "termDockRight" : "termDockBottom")}
						onClick={() => onSideChange(position)}
					>
						<span aria-hidden>{position === "left" ? "◧" : position === "right" ? "◨" : "▤"}</span>
					</button>
				))}
			</div>
			<button
				type="button"
				className="icon-btn terminal-dock-drag"
				title={t("termDockDragTip")}
				aria-label={t("termDockDragTip")}
				onPointerDown={onDragDown}
			>
				<FiMove />
			</button>
			{drag && previewStyle && typeof document !== "undefined"
				? createPortal(
						<div
							className={`terminal-dock-preview preview-${drag.side}`}
							style={{ ...previewStyle, zIndex }}
							aria-hidden
						/>,
						document.body,
					)
				: null}
		</>
	);
}
