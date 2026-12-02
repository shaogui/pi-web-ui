import { useEffect, useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useFloatingPanel } from "../../use-floating-panel";

export function TopbarOverflowMenu({
	anchorRef,
	open,
	onClose,
	children,
}: {
	anchorRef: RefObject<HTMLButtonElement | null>;
	open: boolean;
	onClose: () => void;
	children: ReactNode;
}) {
	const {
		panelRef: menuRef,
		style,
		measure,
	} = useFloatingPanel({
		open,
		anchor: anchorRef,
		onClose,
	});

	useLayoutEffect(() => {
		if (open) measure();
	}, [open, children, measure]);

	if (!open) return null;
	return createPortal(
		<div ref={menuRef} className="plugin-topbar-menu portal" role="menu" style={style}>
			{children}
		</div>,
		document.body,
	);
}

export function useIsMobileTopbar(): boolean {
	const [isMobile, setIsMobile] = useState(
		() =>
			typeof window !== "undefined" &&
			typeof window.matchMedia !== "undefined" &&
			window.matchMedia("(max-width: 768px)").matches,
	);
	useEffect(() => {
		if (typeof window === "undefined" || typeof window.matchMedia === "undefined") return;
		const mq = window.matchMedia("(max-width: 768px)");
		const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
		if (typeof mq.addEventListener === "function") mq.addEventListener("change", onChange);
		else mq.addListener(onChange);
		return () => {
			if (typeof mq.removeEventListener === "function") mq.removeEventListener("change", onChange);
			else mq.removeListener(onChange);
		};
	}, []);
	return isMobile;
}
