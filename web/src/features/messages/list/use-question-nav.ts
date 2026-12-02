import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type Dispatch,
	type MutableRefObject,
	type RefObject,
	type SetStateAction,
} from "react";
import { flushSync } from "react-dom";
import type { UiMessage } from "../../../types";
import { asText } from "../../../components/Message";
import { parseSkillBlock } from "../../../skill-block";

interface UseQuestionNavParams {
	messages: readonly UiMessage[];
	visibleCount: number;
	setVisibleCount: Dispatch<SetStateAction<number>>;
	isPagingActive: boolean;
	scrollRef: RefObject<HTMLDivElement | null>;
	stickRef: MutableRefObject<boolean>;
	escapedRef: MutableRefObject<boolean>;
	elsRef: MutableRefObject<Map<string, HTMLDivElement>>;
	expand: (id: string) => void;
	setPinned: Dispatch<SetStateAction<Set<string>>>;
}

/**
 * 维护提问导航条的问题索引、滚动高亮联动与目标消息跳转逻辑。
 */
export function useQuestionNav({
	messages,
	visibleCount,
	setVisibleCount,
	isPagingActive,
	scrollRef,
	stickRef,
	escapedRef,
	elsRef,
	expand,
	setPinned,
}: UseQuestionNavParams) {
	const questions = useMemo(() => {
		const qs: { id: string; text: string }[] = [];
		for (const m of messages) {
			if (m.role !== "user") continue;
			const joined = m.content
				.map((b) => asText(b)?.text ?? "")
				.filter(Boolean)
				.join(" ");
			const sb = parseSkillBlock(joined);
			const text = sb ? (sb.userMessage ?? `skill:${sb.name}`) : joined.trim();
			if (!text) continue;
			qs.push({ id: m.id, text });
		}
		return qs;
	}, [messages]);

	const qnIndex = useMemo(() => {
		const m = new Map<string, number>();
		questions.forEach((q, i) => m.set(q.id, i));
		return m;
	}, [questions]);

	const [activeIdx, setActiveIdx] = useState(-1);
	const activeIdxRef = useRef(-1);
	const questionsRef = useRef(questions);
	useEffect(() => {
		questionsRef.current = questions;
	}, [questions]);

	useEffect(() => {
		const el = scrollRef.current;
		if (!el || questions.length === 0) {
			if (activeIdxRef.current !== -1) {
				activeIdxRef.current = -1;
				setActiveIdx(-1);
			}
			return;
		}
		if (stickRef.current && !escapedRef.current) {
			const lastIdx = questions.length - 1;
			if (lastIdx !== activeIdxRef.current) {
				activeIdxRef.current = lastIdx;
				setActiveIdx(lastIdx);
			}
		}
		if (typeof IntersectionObserver === "undefined") return;

		const indexByNode = new WeakMap<Element, number>();
		const visibleSet = new Set<number>();
		const lastTopByIdx = new Map<number, number>();
		let lastRootTop = 0;

		const pickActive = () => {
			if (stickRef.current && !escapedRef.current) {
				const lastIdx = questionsRef.current.length - 1;
				if (lastIdx !== activeIdxRef.current) {
					activeIdxRef.current = lastIdx;
					setActiveIdx(lastIdx);
				}
				return;
			}
			const threshold = lastRootTop + 140;
			let best = -1;
			for (const idx of visibleSet) {
				const top = lastTopByIdx.get(idx);
				if (top !== undefined && top <= threshold && idx > best) {
					best = idx;
				}
			}
			if (best === -1) {
				let minVisible = Infinity;
				for (const idx of visibleSet) {
					if (idx < minVisible) minVisible = idx;
				}
				if (minVisible !== Infinity) {
					best = minVisible - 1;
				} else {
					for (const [idx, top] of lastTopByIdx) {
						if (top <= threshold && idx > best) best = idx;
					}
				}
			}
			if (best !== activeIdxRef.current) {
				activeIdxRef.current = best;
				setActiveIdx(best);
			}
		};

		const obs = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					const idx = indexByNode.get(entry.target);
					if (idx === undefined) continue;
					if (entry.rootBounds) lastRootTop = entry.rootBounds.top;
					lastTopByIdx.set(idx, entry.boundingClientRect.top);
					if (entry.isIntersecting) visibleSet.add(idx);
					else visibleSet.delete(idx);
				}
				pickActive();
			},
			{ root: el, rootMargin: "0px", threshold: 0 },
		);

		for (let i = 0; i < questions.length; i++) {
			const node =
				elsRef.current.get(questions[i].id) ?? el.querySelector<HTMLElement>(`[data-msg-id="${questions[i].id}"]`);
			if (!node) continue;
			indexByNode.set(node, i);
			obs.observe(node);
		}

		return () => obs.disconnect();
	}, [elsRef, escapedRef, questions, scrollRef, stickRef]);

	const jumpTo = useCallback(
		(id: string) => {
			if (isPagingActive) {
				const targetIdx = messages.findIndex((m) => m.id === id);
				if (targetIdx !== -1 && targetIdx < messages.length - visibleCount) {
					flushSync(() => {
						setVisibleCount(messages.length - targetIdx + 5);
					});
				}
			}
			flushSync(() => {
				expand(id);
				setPinned((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
			});
			const qIdx = questionsRef.current.findIndex((q) => q.id === id);
			activeIdxRef.current = qIdx;
			setActiveIdx(qIdx);
			requestAnimationFrame(() => {
				const el = scrollRef.current?.querySelector<HTMLElement>(`[data-msg-id="${id}"]`);
				if (el) {
					scrollRef.current?.querySelectorAll(".msg-flash").forEach((n) => n.classList.remove("msg-flash"));
					el.scrollIntoView({ block: "start" });
					el.classList.remove("msg-flash");
					void el.offsetWidth;
					el.classList.add("msg-flash");
					if (el !== scrollRef.current?.lastElementChild) {
						escapedRef.current = true;
						stickRef.current = false;
					}
				}
			});
		},
		[expand, escapedRef, isPagingActive, messages, scrollRef, setPinned, setVisibleCount, stickRef, visibleCount],
	);

	return {
		questions,
		qnIndex,
		activeIdx,
		jumpTo,
	};
}
