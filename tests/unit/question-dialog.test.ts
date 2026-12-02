// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { QuestionDialog } from "../../web/src/components/QuestionDialog.js";
import { setAppSend } from "../../web/src/app-globals.js";
import { LanguageProvider } from "../../web/src/i18n.js";
import { clearQuestionDraft } from "../../web/src/question-draft.js";
import {
	registerComposerConsumer,
	setComposerQuestionSnapshot,
	submitActiveQuestionFromComposer,
} from "../../web/src/question-composer-bridge.js";

type Question = Parameters<typeof QuestionDialog>[0]["question"];

const baseQuestion: Question = {
	id: "q1",
	questions: [
		{
			id: "c1",
			question: "Which **one**?",
			options: [{ label: "A" }, { label: "B" }],
		},
	],
};

const wizardQuestion: Question = {
	id: "q2",
	questions: [
		{ id: "c1", question: "Q1", options: [{ label: "A" }, { label: "B" }] },
		{ id: "c2", question: "Q2", options: [{ label: "X" }, { label: "Y" }] },
	],
};

let root: Root | null = null;

function mount(question: Question = baseQuestion, send: (msg: unknown) => boolean = () => true) {
	const container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	const sent: unknown[] = [];
	setAppSend((msg) => {
		sent.push(msg);
		return send(msg);
	});
	act(() => {
		root!.render(
			createElement(
				LanguageProvider,
				null,
				createElement(QuestionDialog, {
					question,
				}),
			),
		);
	});
	return { container, sent };
}

function click(container: HTMLElement, sel: string | HTMLElement) {
	const el = typeof sel === "string" ? (container.querySelector(sel) as HTMLElement) : sel;
	if (!el) throw new Error(`cannot find ${sel}`);
	act(() => {
		el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
	});
}

afterEach(() => {
	setAppSend(null);
	registerComposerConsumer(null);
	setComposerQuestionSnapshot({ text: "", attachmentSummary: "" });
	if (root) {
		act(() => root!.unmount());
		root = null;
	}
	localStorage.removeItem("pi-web:question-auto-submit-last");
	clearQuestionDraft("q1");
	clearQuestionDraft("q2");
	clearQuestionDraft("q3");
	clearQuestionDraft("q4");
	document.body.innerHTML = "";
});

describe("QuestionDialog rich rendering", () => {
	it("question 按 markdown 渲染（**粗体** → <strong>）", () => {
		const { container } = mount();
		const strong = container.querySelector(".question-head strong");
		expect(strong?.textContent).toBe("one");
	});

	it("渲染原生问卷的 header、detail、选项说明与选中预览", () => {
		const { container } = mount({
			id: "q1",
			questions: [
				{
					id: "c1",
					question: "Which one?",
					header: "Approach",
					detail: "More **detail**",
					options: [{ label: "A", description: "Simple", preview: "Preview **A**" }, { label: "B" }],
				},
			],
		});
		expect(container.querySelector(".question-header-tag")?.textContent).toBe("Approach");
		expect(container.querySelector(".question-head strong")?.textContent).toBe("detail");
		expect(container.querySelector(".set-row-desc")?.textContent).toBe("Simple");
		expect(container.querySelector(".question-preview")).toBeNull();
		click(container, ".question-option");
		expect(container.querySelector(".question-preview strong")?.textContent).toBe("A");
	});
});

describe("QuestionDialog wizard", () => {
	it("多题时每次只显示一题，点选项直接进入下一题", () => {
		const c = mount(wizardQuestion);
		expect(c.container.textContent).toContain("Q1");
		expect(c.container.textContent).not.toContain("Q2");

		click(c.container, ".question-option");

		expect(c.container.textContent).toContain("Q2");
		expect(c.container.textContent).not.toContain("Q1");
		expect(c.container.querySelector(".question-progress")?.textContent).toContain("2");
		expect(c.container.textContent).toContain("2 /");
	});

	it("单选点选项即选中（标记 ●），上一步可返回并已记住选择", () => {
		const c = mount(wizardQuestion);
		click(c.container, ".question-option");

		click(c.container, ".dialog-prev");
		expect(c.container.textContent).toContain("Q1");
		const activeRows = c.container.querySelectorAll(".question-option.active").length;
		expect(activeRows).toBe(1);
	});

	it("第一题禁用「上一步」", () => {
		const c = mount(wizardQuestion);
		const prev = c.container.querySelector(".dialog-prev") as HTMLButtonElement;
		expect(prev.disabled).toBe(true);
	});

	it("开启偏好后最后一题点选自动提交全部答案", () => {
		const c = mount(wizardQuestion);
		click(c.container, ".question-auto-submit input");
		click(c.container, ".question-option");
		click(c.container, ".question-option");

		expect(c.sent).toHaveLength(1);
		const msg = c.sent[0] as { type: string; answers: unknown[]; cancelled?: boolean };
		expect(msg.type).toBe("question_answer");
		expect(msg.cancelled ?? false).toBe(false);
		expect(msg.answers).toEqual([
			{ id: "c1", selected: ["A"] },
			{ id: "c2", selected: ["X"] },
		]);
	});

	it("单题问卷默认点选不提交，点击提交后发送", () => {
		const c = mount(baseQuestion);
		click(c.container, ".question-option");
		expect(c.sent).toHaveLength(0);
		click(c.container, ".dialog-submit");
		expect(c.sent).toHaveLength(1);
		const msg = c.sent[0] as { answers: unknown[] };
		expect(msg.answers).toEqual([{ id: "c1", selected: ["A"] }]);
	});

	it("返回后再次点击已选项取消并停留，可复用主输入框提交补充说明", () => {
		const c = mount(wizardQuestion);
		const consumed = vi.fn();
		registerComposerConsumer(consumed);
		click(c.container, ".question-option");
		click(c.container, ".dialog-prev");
		click(c.container, ".question-option.active");
		expect(c.container.textContent).toContain("Q1");
		expect(c.container.querySelector(".question-option.active")).toBeNull();
		act(() => {
			setComposerQuestionSnapshot({ text: "Neither option fits", attachmentSummary: "" });
		});
		click(c.container, ".dialog-submit");
		expect(consumed).toHaveBeenCalledTimes(1);
		act(() => {
			setComposerQuestionSnapshot({ text: "", attachmentSummary: "" });
		});
		click(c.container, ".question-option");
		click(c.container, ".dialog-submit");
		expect((c.sent[0] as any).answers[0]).toEqual({ id: "c1", selected: [], custom: "Neither option fits" });
	});

	it("数字键支持选中和取消，Enter 明确提交", () => {
		const c = mount();
		const key = (value: string) =>
			act(() => {
				window.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true }));
			});
		key("1");
		expect(c.sent).toHaveLength(0);
		key("1");
		expect(c.container.querySelector(".question-option.active")).toBeNull();
		key("2");
		key("Enter");
		expect((c.sent[0] as any).answers).toEqual([{ id: "c1", selected: ["B"] }]);
	});

	it("记住自动提交偏好，打开问卷和切换开关均不触发提交", () => {
		localStorage.setItem("pi-web:question-auto-submit-last", "1");
		const c = mount();
		expect((c.container.querySelector(".question-auto-submit input") as HTMLInputElement).checked).toBe(true);
		expect(c.sent).toHaveLength(0);
		click(c.container, ".question-auto-submit input");
		click(c.container, ".question-option");
		click(c.container, ".question-auto-submit input");
		expect(c.sent).toHaveLength(0);
		expect(localStorage.getItem("pi-web:question-auto-submit-last")).toBe("1");
		click(c.container, ".question-option.active");
		expect(c.sent).toHaveLength(0);
		click(c.container, ".question-option");
		expect(c.sent).toHaveLength(1);
	});

	it("开启自动提交后数字键选中末题提交，切题仍保持快速前进", () => {
		localStorage.setItem("pi-web:question-auto-submit-last", "1");
		const c = mount(wizardQuestion);
		act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true })));
		expect(c.sent).toHaveLength(0);
		expect(c.container.textContent).toContain("Q2");
		act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true })));
		expect((c.sent[0] as any).answers).toEqual([
			{ id: "c1", selected: ["A"] },
			{ id: "c2", selected: ["Y"] },
		]);
	});

	it("底部「取消」发送 cancelled 回答", () => {
		const c = mount(wizardQuestion);
		click(c.container, ".dialog-dismiss-inline");
		expect(c.sent).toHaveLength(1);
		const msg = c.sent[0] as { cancelled?: boolean; answers: unknown[] };
		expect(msg.cancelled).toBe(true);
		expect(msg.answers).toEqual([]);
	});

	it("多选题点选项只切换勾选、不前进；下一步/提交推进", () => {
		const q: Question = {
			id: "q3",
			questions: [
				{
					id: "c1",
					question: "M1",
					multiSelect: true,
					options: [{ label: "A" }, { label: "B" }],
				},
				{ id: "c2", question: "Q2", options: [{ label: "X" }] },
			],
		};
		const c = mount(q);
		const opts = () => Array.from(c.container.querySelectorAll(".question-option")) as HTMLElement[];
		click(c.container, ".question-option");
		click(c.container, opts()[1]);
		expect(c.container.textContent).toContain("M1");
		expect(c.container.textContent).not.toContain("Q2");

		const nextBtn = c.container.querySelector(".dialog-submit") as HTMLButtonElement;
		expect(nextBtn.disabled).toBe(false);
		click(c.container, ".dialog-submit");
		expect(c.container.textContent).not.toContain("M1");
		expect(c.container.textContent).toContain("Q2");

		click(c.container, ".question-option");
		expect(c.sent).toHaveLength(0);
		click(c.container, ".dialog-submit");
		expect(c.sent).toHaveLength(1);
		const msg = c.sent[0] as { answers: { id: string; selected: string[] }[] };
		expect(msg.answers[0]).toEqual({ id: "c1", selected: ["A", "B"] });
	});

	it("无选项的自定义题：未输入文字也可提交（空提交 = 跳过）", () => {
		const q: Question = {
			id: "q4",
			questions: [{ id: "fill", question: "补充说明（可选）", options: [] }],
		};
		const c = mount(q);
		const submit = c.container.querySelector(".dialog-submit") as HTMLButtonElement;
		expect(submit.disabled).toBe(false);
		click(c.container, ".dialog-submit");
		expect(c.sent).toHaveLength(1);
		const msg = c.sent[0] as { answers: unknown[]; cancelled?: boolean };
		expect(msg.cancelled ?? false).toBe(false);
		expect(msg.answers).toEqual([{ id: "fill", selected: [] }]);
	});

	it("有选项但未选、也未填字：提交仍禁用（可选题≠可跳过）", () => {
		const c = mount(baseQuestion);
		const submit = c.container.querySelector(".dialog-submit") as HTMLButtonElement;
		expect(submit.disabled).toBe(true);
	});
});

describe("QuestionDialog 对话名字展示", () => {
	it("当 question 携带 conversationTitle 时在头部展示", () => {
		const q: Question = {
			...baseQuestion,
			conversationTitle: "测试对话名字",
		};
		const { container } = mount(q);
		const titleEl = container.querySelector(".question-conv-title");
		expect(titleEl).not.toBeNull();
		expect(titleEl?.textContent?.trim()).toBe("测试对话名字");
		expect(titleEl?.getAttribute("title")).toBe("测试对话名字");
	});

	it("当未提供 conversationTitle 时不渲染对话名字元素", () => {
		const { container } = mount(baseQuestion);
		const titleEl = container.querySelector(".question-conv-title");
		expect(titleEl).toBeNull();
	});

	it("当通过 conversationTitle prop 提供时在头部展示（兜底场景）", () => {
		const container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		setAppSend(() => true);
		act(() => {
			root!.render(
				createElement(
					LanguageProvider,
					null,
					createElement(QuestionDialog, {
						question: baseQuestion,
						conversationTitle: "兜底对话名字",
					}),
				),
			);
		});
		const titleEl = container.querySelector(".question-conv-title");
		expect(titleEl).not.toBeNull();
		expect(titleEl?.textContent?.trim()).toBe("兜底对话名字");
	});
});

describe("QuestionDialog 折叠与展开", () => {
	it("默认处于展开状态，显示题目与操作栏", () => {
		const { container } = mount(baseQuestion);
		const inline = container.querySelector(".dialog-inline");
		expect(inline?.classList.contains("collapsed")).toBe(false);
		expect(container.querySelector(".set-section")).not.toBeNull();
		expect(container.querySelector(".dialog-nav")).not.toBeNull();
		expect(container.querySelector(".question-collapsed-preview")).toBeNull();

		const toggleBtn = container.querySelector(".dialog-toggle-collapse") as HTMLButtonElement;
		expect(toggleBtn).not.toBeNull();
		expect(["折叠", "Collapse"]).toContain(toggleBtn.getAttribute("title"));
	});

	it("点击折叠按钮后进入收起态，隐藏题目主体并展示头部简要", () => {
		const { container } = mount(baseQuestion);
		click(container, ".dialog-toggle-collapse");

		const inline = container.querySelector(".dialog-inline");
		expect(inline?.classList.contains("collapsed")).toBe(true);
		expect(container.querySelector(".set-section")).toBeNull();
		expect(container.querySelector(".dialog-nav")).toBeNull();

		const preview = container.querySelector(".question-collapsed-preview");
		expect(preview).not.toBeNull();
		expect(preview?.textContent).toContain("Which **one**?");

		const toggleBtn = container.querySelector(".dialog-toggle-collapse") as HTMLButtonElement;
		expect(["展开", "Expand"]).toContain(toggleBtn.getAttribute("title"));
	});

	it("在收起态点击展开按钮可恢复完整题目面板", () => {
		const { container } = mount(baseQuestion);
		click(container, ".dialog-toggle-collapse");
		expect(container.querySelector(".dialog-inline")?.classList.contains("collapsed")).toBe(true);

		click(container, ".dialog-toggle-collapse");
		expect(container.querySelector(".dialog-inline")?.classList.contains("collapsed")).toBe(false);
		expect(container.querySelector(".set-section")).not.toBeNull();
		expect(container.querySelector(".dialog-nav")).not.toBeNull();
	});

	it("在收起态点击头部整行可直接展开", () => {
		const { container } = mount(baseQuestion);
		click(container, ".dialog-toggle-collapse");
		expect(container.querySelector(".dialog-inline")?.classList.contains("collapsed")).toBe(true);

		const head = container.querySelector(".dialog-head") as HTMLElement;
		click(container, head);
		expect(container.querySelector(".dialog-inline")?.classList.contains("collapsed")).toBe(false);
		expect(container.querySelector(".set-section")).not.toBeNull();
	});

	it("折叠并重新展开后，选项勾选状态完整保留", () => {
		const { container } = mount(baseQuestion);
		const optA = container.querySelector(".question-option") as HTMLElement;
		click(container, optA);
		expect(optA.classList.contains("active")).toBe(true);

		click(container, ".dialog-toggle-collapse");
		expect(container.querySelector(".set-section")).toBeNull();

		click(container, ".dialog-toggle-collapse");
		const optAReopened = container.querySelector(".question-option") as HTMLElement;
		expect(optAReopened.classList.contains("active")).toBe(true);
	});

	it("新提问到来时自动重置为展开状态", () => {
		const container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		setAppSend(() => true);

		act(() => {
			root!.render(
				createElement(
					LanguageProvider,
					null,
					createElement(QuestionDialog, {
						question: baseQuestion,
					}),
				),
			);
		});

		click(container, ".dialog-toggle-collapse");
		expect(container.querySelector(".dialog-inline")?.classList.contains("collapsed")).toBe(true);

		const nextQuestion: Question = {
			id: "q_next",
			questions: [{ id: "step1", question: "Next question?" }],
		};
		act(() => {
			root!.render(
				createElement(
					LanguageProvider,
					null,
					createElement(QuestionDialog, {
						question: nextQuestion,
					}),
				),
			);
		});

		expect(container.querySelector(".dialog-inline")?.classList.contains("collapsed")).toBe(false);
		expect(container.querySelector(".set-section")).not.toBeNull();
	});
});

describe("QuestionDialog 复用主输入框提交补充说明", () => {
	it("从主输入框直接发送时，合并当前选项与输入文本提交问卷并清空输入框", () => {
		const { container, sent } = mount(baseQuestion);
		const consumed = vi.fn();
		registerComposerConsumer(consumed);
		click(container, ".question-option");
		act(() => {
			setComposerQuestionSnapshot({ text: "补充说明", attachmentSummary: "[附件: README.md]" });
		});

		let handled = false;
		act(() => {
			handled = submitActiveQuestionFromComposer();
		});
		expect(handled).toBe(true);
		expect(consumed).toHaveBeenCalledTimes(1);
		expect(sent).toHaveLength(1);
		expect((sent[0] as any).answers).toEqual([{ id: "c1", selected: ["A"], custom: "补充说明\n[附件: README.md]" }]);
	});
});

describe("QuestionDialog AJY 交互优化", () => {
	it("单题点击 Skip 直接以空选择提交", () => {
		const { container, sent } = mount(baseQuestion);
		click(container, ".question-option");
		click(container, ".question-skip");
		expect(sent).toHaveLength(1);
		const msg = sent[0] as { cancelled?: boolean; answers: unknown[] };
		expect(msg.cancelled ?? false).toBe(false);
		expect(msg.answers).toEqual([{ id: "c1", selected: [] }]);
	});

	it("多题点击 Skip 跳过当前题并进入下一题，头部箭头可前后切换", () => {
		const { container, sent } = mount(wizardQuestion);
		click(container, ".question-skip");
		expect(sent).toHaveLength(0);
		expect(container.textContent).toContain("Q2");
		expect(container.querySelector(".question-progress")?.textContent).toBe("2 / 2");

		click(container, ".dialog-prev");
		expect(container.textContent).toContain("Q1");
		expect(container.querySelector(".question-progress")?.textContent).toBe("1 / 2");
	});
});
