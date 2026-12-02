import { useLayoutEffect, useRef, type RefObject } from "react";

/** 历史会话提升为运行中对话时，执行 FLIP 位移动画以保持视觉连续性。 */
export function useScrollFlip(projectScrollRef: RefObject<HTMLDivElement | null>, ready = true) {
	const sessionPositionsRef = useRef<Map<string, { top: number; isRunning: boolean }>>(new Map());
	const hydratedRef = useRef(false);

	useLayoutEffect(() => {
		const container = projectScrollRef.current;
		if (!container) return;

		const rows = container.querySelectorAll<HTMLElement>(".lp-row[data-session-key]");
		const currentPositions = new Map<string, { top: number; isRunning: boolean; el: HTMLElement }>();
		const prevPositions = sessionPositionsRef.current;

		rows.forEach((row) => {
			const key = row.getAttribute("data-session-key");
			if (!key) return;
			const isRunning = !row.closest(".lp-history-collapsible");
			const rect = row.getBoundingClientRect();
			currentPositions.set(key, { top: rect.top, isRunning, el: row });
		});

		// 首屏未就绪或刚从缓存水合到服务端首帧时跳过 FLIP，只记录基线位置
		if (!ready || !hydratedRef.current) {
			if (ready) hydratedRef.current = true;
			const nextMap = new Map<string, { top: number; isRunning: boolean }>();
			for (const [key, val] of currentPositions.entries()) {
				nextMap.set(key, { top: val.top, isRunning: val.isRunning });
			}
			sessionPositionsRef.current = nextMap;
			return;
		}

		let promotedKey: string | null = null;
		let promotedDeltaY = 0;

		for (const [key, curr] of currentPositions.entries()) {
			const prev = prevPositions.get(key);
			if (prev && !prev.isRunning && curr.isRunning) {
				const deltaY = prev.top - curr.top;
				if (deltaY > 4) {
					promotedKey = key;
					promotedDeltaY = deltaY;
					break;
				}
			}
		}

		if (promotedKey) {
			const target = currentPositions.get(promotedKey);
			if (target) {
				const el = target.el;
				el.style.transform = `translateY(${promotedDeltaY}px)`;
				el.style.transition = "none";
				el.style.zIndex = "10";
				el.style.willChange = "transform";
				el.classList.add("session-row-promoting");

				void el.offsetHeight;

				requestAnimationFrame(() => {
					el.style.transition = "transform 0.38s cubic-bezier(0.16, 1, 0.3, 1)";
					el.style.transform = "translateY(0)";

					const onEnd = () => {
						el.style.transform = "";
						el.style.transition = "";
						el.style.zIndex = "";
						el.style.willChange = "";
						el.classList.remove("session-row-promoting");
						el.removeEventListener("transitionend", onEnd);
					};
					el.addEventListener("transitionend", onEnd, { once: true });
					setTimeout(onEnd, 420);
				});
			}

			for (const [key, curr] of currentPositions.entries()) {
				if (key === promotedKey) continue;
				const prev = prevPositions.get(key);
				if (prev && !prev.isRunning && !curr.isRunning) {
					const deltaY = prev.top - curr.top;
					if (deltaY > 4 && deltaY < 80) {
						const el = curr.el;
						el.style.transform = `translateY(${deltaY}px)`;
						el.style.transition = "none";
						void el.offsetHeight;
						requestAnimationFrame(() => {
							el.style.transition = "transform 0.32s cubic-bezier(0.16, 1, 0.3, 1)";
							el.style.transform = "translateY(0)";
							const onEnd = () => {
								el.style.transform = "";
								el.style.transition = "";
							};
							el.addEventListener("transitionend", onEnd, { once: true });
							setTimeout(onEnd, 360);
						});
					}
				} else if (prev && prev.isRunning && curr.isRunning) {
					const deltaY = prev.top - curr.top;
					if (Math.abs(deltaY) > 4 && Math.abs(deltaY) < 120) {
						const el = curr.el;
						el.style.transform = `translateY(${deltaY}px)`;
						el.style.transition = "none";
						void el.offsetHeight;
						requestAnimationFrame(() => {
							el.style.transition = "transform 0.32s cubic-bezier(0.16, 1, 0.3, 1)";
							el.style.transform = "translateY(0)";
							const onEnd = () => {
								el.style.transform = "";
								el.style.transition = "";
							};
							el.addEventListener("transitionend", onEnd, { once: true });
							setTimeout(onEnd, 360);
						});
					}
				}
			}
		}

		const nextMap = new Map<string, { top: number; isRunning: boolean }>();
		for (const [key, val] of currentPositions.entries()) {
			nextMap.set(key, { top: val.top, isRunning: val.isRunning });
		}
		sessionPositionsRef.current = nextMap;
	});
}
