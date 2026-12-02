import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { REQUIRED_TOPBAR_ITEM_IDS, type UiSlotEntry } from "../../ui-slots";
import { fitTopbar, MOBILE_ASIDE_TOPBAR_IDS } from "../../topbar-fit";
import { isDesktopShell } from "../../desktop";

export interface TopbarFlowItem {
	id: string;
	entry: UiSlotEntry | null;
	node: ReactNode;
}

interface UseTopbarMeasureParams {
	flowItems: TopbarFlowItem[];
	isMobile: boolean;
	view: string;
	tabs?: readonly string[];
}

const zoneOf = (it: { entry: UiSlotEntry | null }): "start" | "center" | "end" => it.entry?.align ?? "start";

/**
 * 测量顶栏条目实际宽度并按可用宽度自适应收敛到溢出菜单，同时为靠左条目设置 tooltip 右展开标记。
 */
export function useTopbarMeasure({ flowItems, isMobile, view, tabs }: UseTopbarMeasureParams) {
	const [droppedIds, setDroppedIds] = useState<ReadonlySet<string>>(() => new Set<string>());
	const flowRef = useRef<HTMLDivElement>(null);
	const widthCacheRef = useRef(new Map<string, number>());

	const keptItems = flowItems.filter((it) => !droppedIds.has(it.id));
	const mobileAsideItems = isMobile ? keptItems.filter((it) => MOBILE_ASIDE_TOPBAR_IDS.has(it.id)) : [];
	const flowKeptItems = isMobile ? keptItems.filter((it) => !MOBILE_ASIDE_TOPBAR_IDS.has(it.id)) : keptItems;
	const fitBase = isMobile ? flowItems.filter((it) => !MOBILE_ASIDE_TOPBAR_IDS.has(it.id)) : flowItems;
	const visualAll = [
		...fitBase.filter((it) => zoneOf(it) === "start"),
		...fitBase.filter((it) => zoneOf(it) === "center"),
		...fitBase.filter((it) => zoneOf(it) === "end"),
	];
	const keptVisual = visualAll.filter((it) => !droppedIds.has(it.id));
	const dragTagKey = keptVisual.map((it) => it.id).join(",");
	const visualAllRef = useRef(visualAll);
	const keptVisualRef = useRef(keptVisual);

	useLayoutEffect(() => {
		visualAllRef.current = visualAll;
		keptVisualRef.current = keptVisual;
	});

	const measure = () => {
		const flow = flowRef.current;
		if (!flow || typeof ResizeObserver === "undefined") return;
		const kids = Array.from(flow.children).filter((el) => !el.classList.contains("tb-spacer"));
		const kept = keptVisualRef.current;
		if (kids.length === kept.length) {
			kept.forEach((it, i) => widthCacheRef.current.set(it.id, (kids[i] as HTMLElement).offsetWidth));
		}
		for (const child of kids) {
			const el = child as HTMLElement;
			if (
				el.offsetWidth > 0 &&
				flow.clientWidth > 0 &&
				el.offsetLeft + el.offsetWidth / 2 < Math.min(220, flow.clientWidth / 2)
			) {
				el.setAttribute("data-tip-align", "right");
			} else {
				el.removeAttribute("data-tip-align");
			}
		}
		const gap = Number.parseFloat(getComputedStyle(flow).columnGap) || 0;
		const fitInput = visualAllRef.current;
		const next = fitTopbar(
			fitInput.map((it) => ({ id: it.id, width: it.entry ? (widthCacheRef.current.get(it.id) ?? 0) : 0 })),
			flow.clientWidth,
			gap,
			0,
			new Set([...REQUIRED_TOPBAR_ITEM_IDS, "host:worktrees", ...(isDesktopShell() ? ["host:browser"] : [])]),
		);
		setDroppedIds((prev) => (prev.size === next.size && [...next].every((id) => prev.has(id)) ? prev : next));
	};

	const measureKey = `${keptItems.map((it) => `${it.id}:${it.entry?.label ?? ""}`).join("|")}|${view}|${(
		tabs ?? []
	).join(",")}|${isMobile ? "m" : "d"}`;

	useLayoutEffect(measure, [measureKey]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		const flow = flowRef.current;
		if (!flow || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(() => measure());
		ro.observe(flow);
		return () => ro.disconnect();
	}, [measureKey]); // eslint-disable-line react-hooks/exhaustive-deps

	return {
		flowRef,
		droppedIds,
		mobileAsideItems,
		segStart: flowKeptItems.filter((it) => zoneOf(it) === "start"),
		segCenter: flowKeptItems.filter((it) => zoneOf(it) === "center"),
		segEnd: flowKeptItems.filter((it) => zoneOf(it) === "end"),
		keptVisualRef,
		dragTagKey,
	};
}
