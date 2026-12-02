/**
 * 问卷与主输入框的轻量桥接：
 * 问卷不再自带单行「其他」输入框，而是直接复用底部 ChatInput 的文本与附件能力。
 */
export interface QuestionComposerSnapshot {
	text: string;
	attachmentSummary: string;
}

type Listener = () => void;

let snapshot: QuestionComposerSnapshot = { text: "", attachmentSummary: "" };
let consumeHandler: (() => void) | null = null;
let activeQuestionSubmit: (() => boolean) | null = null;
const listeners = new Set<Listener>();
const activeQuestionListeners = new Set<Listener>();

function emit(): void {
	for (const fn of listeners) fn();
}

export function setComposerQuestionSnapshot(next: QuestionComposerSnapshot): void {
	if (snapshot.text === next.text && snapshot.attachmentSummary === next.attachmentSummary) return;
	snapshot = next;
	emit();
}

export function registerComposerConsumer(fn: (() => void) | null): void {
	consumeHandler = fn;
}

export function registerActiveQuestionSubmit(fn: (() => boolean) | null): void {
	activeQuestionSubmit = fn;
	emit();
	for (const listener of activeQuestionListeners) listener();
}

/** 问卷是否接管输入框（用于切换 placeholder 等纯展示层状态）。 */
export function getActiveQuestionSubmitSnapshot(): boolean {
	return activeQuestionSubmit !== null;
}

export function subscribeActiveQuestionSubmit(fn: Listener): () => void {
	activeQuestionListeners.add(fn);
	return () => activeQuestionListeners.delete(fn);
}

export function getComposerQuestionText(): string {
	return [snapshot.text.trim(), snapshot.attachmentSummary.trim()].filter(Boolean).join("\n");
}

export function consumeComposerForQuestion(): void {
	consumeHandler?.();
}

export function hasActiveQuestionSubmit(): boolean {
	return activeQuestionSubmit !== null;
}

export function submitActiveQuestionFromComposer(): boolean {
	return activeQuestionSubmit ? activeQuestionSubmit() : false;
}

export function subscribeQuestionComposer(fn: Listener): () => void {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

export interface ComposerAttachmentLike {
	mode?: string;
	quote?: unknown;
	path?: string;
	lines?: { start: number; end: number } | string;
	name?: string;
}

function formatAttachmentLines(lines: ComposerAttachmentLike["lines"]): string {
	if (!lines) return "";
	if (typeof lines === "string") return `:${lines}`;
	return `:${lines.start}-${lines.end}`;
}

export function syncComposerQuestionSnapshot(
	disabled: boolean,
	text: string,
	attachments: readonly ComposerAttachmentLike[],
	attachmentLabel: string,
): void {
	if (disabled) {
		setComposerQuestionSnapshot({ text: "", attachmentSummary: "" });
		return;
	}
	const attachmentSummary = attachments
		.map((a) => {
			if (a.mode === "quote") return `> ${typeof a.quote === "string" ? a.quote : JSON.stringify(a.quote)}`;
			if (a.path) return `[${attachmentLabel}: ${a.path}${formatAttachmentLines(a.lines)}]`;
			if (a.name) return `[${attachmentLabel}: ${a.name}]`;
			return "";
		})
		.filter(Boolean)
		.join("\n");
	setComposerQuestionSnapshot({ text, attachmentSummary });
}

export function useQuestionComposerBridge(
	useEffectFn: (effect: () => void | (() => void), deps: readonly unknown[]) => void,
	opts: {
		groupDevices: boolean;
		text: string;
		attachments: readonly ComposerAttachmentLike[];
		attachmentLabel: string;
		setText: (v: string) => void;
		clearDraftAfterConsume: () => void;
		onSent: () => void;
	},
): void {
	const { groupDevices, text, attachments, attachmentLabel, setText, clearDraftAfterConsume, onSent } = opts;
	useEffectFn(() => {
		syncComposerQuestionSnapshot(groupDevices, text, attachments, attachmentLabel);
	}, [groupDevices, text, attachments, attachmentLabel]);

	useEffectFn(() => {
		if (groupDevices) return;
		registerComposerConsumer(() => {
			setText("");
			clearDraftAfterConsume();
			onSent();
		});
		return () => registerComposerConsumer(null);
	}, [groupDevices, setText, clearDraftAfterConsume, onSent]);
}
