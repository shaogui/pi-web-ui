import type { SubagentSnapshot } from "../subagents.js";
import { SubagentRegistry, type SubagentRecord } from "../domains/subagents/registry.js";
import {
	createSubagentToolHost,
	type SubagentSnapshotSource,
	type SubagentSpawnSpec,
	type SubagentTemplateInfo,
} from "../domains/subagents/host.js";
import { createSubagentTool } from "../adapters/tools/subagent.js";
import { modelKeyOf } from "../domains/models/project-memory.js";
import { getSubagentLedger, toLedgerEvidence } from "../subagent-ledger.js";
import { collectTranscriptFacts, verifyEvidence } from "../subagent-evidence.js";
import { conversationCommunication } from "../conversation-communication.js";
import { communicateFrom, type CommunicationHostBundle } from "./communication-host.js";
import { createSubagentNotices, type SubagentNoticeItem } from "./subagent-notices.js";
import type { Conversation } from "../kernel/conversation/index.js";
import type { ClientRuntime } from "./client-runtime.js";
import type { SessionRegistry } from "./session-registry.js";
import { createSubagentModelChoice } from "./subagent-model-choice.js";

export interface SubagentRuntimeOptions {
	runtime: ClientRuntime;
	sessions: SessionRegistry;
	now: () => number;
	fanoutMax?: number;
	depthMax?: number;
	registry?: SubagentRegistry;
	getRuntimes?: () => Iterable<ClientRuntime>;
	findRuntime?: (clientId: string) => ClientRuntime | undefined;
	/** 跨对话协作（`handoff` 走它的 send 通道）：与 `communicate` 工具同一支宿主。 */
	communication?: CommunicationHostBundle;
}

/** 账本状态与协议状态是两套词表：这里是唯一的翻译点（`canceled` 对应「被停掉」）。 */
function toWireState(state: SubagentRecord["state"] | undefined): SubagentSnapshot["state"] {
	if (state === "failed" || state === "stopped") return "canceled";
	return state ?? "running";
}
export interface SubagentRuntime {
	registry: SubagentRegistry;
	/** 给某个对话造 `subagent` 工具（工具里要带会话身份）。 */
	toolFor(conversationId: string | (() => string | undefined)): unknown;
	/** 回合结算/停止时同步账本；非子代理对话直接忽略。 */
	settle(conversationId: string, outcome: "done" | "failed" | "stopped", error?: string): void;
}

/**
 * 子代理的运行装配：账本（谁在跑）由 `domains/subagents` 给，快照（转录/输出）由会话投影给，
 * 派发/停止/steer 复用本客户端的会话持有与轮次执行——这里只做连线，不做策略。
 */
export function createSubagentRuntime(options: SubagentRuntimeOptions): SubagentRuntime {
	const { runtime, sessions } = options;
	const registry =
		options.registry ??
		new SubagentRegistry({
			now: options.now,
			...(options.fanoutMax === undefined ? {} : { fanoutMax: options.fanoutMax }),
			...(options.depthMax === undefined ? {} : { depthMax: options.depthMax }),
		});

	const isSubagent = (conv: Conversation): boolean => conv.meta.kind === "subagent";

	/** 对话的持有运行时（过户 / 跨客户端时是别人的）：找不到就退回本客户端。 */
	const ownerOf = (convId: string): ClientRuntime => {
		if (runtime.registry.has(convId)) return runtime;
		for (const other of options.getRuntimes?.() ?? []) {
			if (other.registry.has(convId)) return other;
		}
		return runtime;
	};

	/**
	 * 模板清单的单一来源：设置帧那份投影（`SettingsFramePort.subagentTemplates()`）里只留启用项。
	 * 老实现的 `listTemplates` / `isTemplateUsable` 都在同一份过滤后的表上判（`agent-service.ts:4184`）。
	 */
	const templateRows = (): readonly SubagentTemplateInfo[] =>
		(runtime.options.settingsFrame?.()?.subagentTemplates() ?? [])
			.filter((template) => template.enabled)
			.map((template) => ({
				name: template.name,
				description: template.description,
				...(template.descriptionEn ? { descriptionEn: template.descriptionEn } : {}),
				...(template.model ? { model: template.model } : {}),
				...(template.thinkingLevel ? { thinkingLevel: template.thinkingLevel } : {}),
			}));

	const sendWarning = (text: string, textEn: string): void => {
		if (runtime.options.transport.isClosed()) return;
		runtime.options.transport.send({ type: "notice", level: "warning", text, textEn });
	};

	const ledgerFor = (owner: ClientRuntime) => {
		const dataDir = owner.options.stateStore?.()?.dataDir ?? runtime.options.stateStore?.()?.dataDir;
		return dataDir ? getSubagentLedger(dataDir) : undefined;
	};

	/** 通知归属：父对话 → 它的 runtime 与已在它名下收口的 run（过户 / 跨客户端时是别人的）。 */
	const noticeOwners = new Map<string, { owner: ClientRuntime; runIds: Set<string> }>();
	const ownerForParent = (parentId: string): ClientRuntime => noticeOwners.get(parentId)?.owner ?? runtime;
	const ownerForRun = (runId: string): ClientRuntime | undefined => {
		for (const entry of noticeOwners.values()) if (entry.runIds.has(runId)) return entry.owner;
		return undefined;
	};

	// 批量投递 / 熔断顺延 / 提交点都在 `subagent-notices.ts`（单源），这里只接账本与投递口。
	const notices = createSubagentNotices({
		now: () => options.now(),
		deliver: (parentId, text) => ownerForParent(parentId).noteConversation(parentId, text),
		markNotified: (runId) => ledgerFor(ownerForRun(runId) ?? runtime)?.markNotified(runId),
		markNotifyFailed: (runId, reason) => ledgerFor(ownerForRun(runId) ?? runtime)?.markNotifyFailed(runId, reason),
		record: (item, parentId, cwd, now) => {
			ledgerFor(ownerForParent(parentId))?.upsert({
				runId: item.id,
				parentRunId: parentId,
				cwd,
				type: item.type,
				title: item.title,
				prompt: item.title,
				state: item.state,
				createdAt: now,
				updatedAt: now,
				bootId: "",
				persisted: false,
			});
		},
		warn: (text, textEn) => {
			if (runtime.options.transport.isClosed()) return;
			runtime.options.transport.send({ type: "notice", level: "warning", text, textEn });
		},
	});

	const enqueueParentNotice = (owner: ClientRuntime, parentId: string, item: SubagentNoticeItem): void => {
		const entry = noticeOwners.get(parentId) ?? { owner, runIds: new Set<string>() };
		entry.owner = owner;
		entry.runIds.add(item.id);
		noticeOwners.set(parentId, entry);
		notices.enqueue({ parentId, cwd: owner.cwd, isDisposed: () => owner.isDisposed(), item });
	};

	// 模型 / 思考强度的选择在 `subagent-model-choice.ts`（#1060 的失败语义也在那边）：这里只递现成的东西进去。
	const { applyModel, applyThinkingLevel } = createSubagentModelChoice({
		runtime,
		sessions,
		templateRows,
		sendWarning,
	});
	const snapshotOf = (conv: Conversation, owner: ClientRuntime = runtime): SubagentSnapshot => {
		const record = registry.get(conv.id);
		const opened = owner.options.sessions?.get(conv.id);
		const modelKey = modelKeyOf(opened?.session.model);
		const model = modelKey ? `${modelKey.provider}/${modelKey.id}` : undefined;
		const thinkingLevel = opened?.session.thinkingLevel;
		return {
			convId: conv.id,
			type: record?.type ?? "general",
			title: record?.title ?? conv.meta.title,
			prompt: record?.prompt ?? conv.meta.title,
			state: toWireState(record?.state),
			streaming: conv.phase === "running",
			messageCount: opened?.session.messages?.length ?? 0,
			output: opened?.session.getLastAssistantText?.() ?? "",
			parentId: record?.parentId || conv.meta.parentId || undefined,
			...(model ? { model } : {}),
			...(thinkingLevel ? { thinkingLevel } : {}),
			...(record?.error ? { error: record.error } : {}),
		};
	};

	const snapshots: SubagentSnapshotSource = {
		get: (id) => {
			const conv = runtime.registry.get(id);
			if (conv) return isSubagent(conv) ? snapshotOf(conv, runtime) : undefined;
			if (options.getRuntimes) {
				for (const other of options.getRuntimes()) {
					if (other === runtime) continue;
					const otherConv = other.registry.get(id);
					if (otherConv && isSubagent(otherConv)) return snapshotOf(otherConv, other);
				}
			}
			return undefined;
		},
		list: () => {
			const own = runtime.registry
				.list()
				.filter(isSubagent)
				.map((c) => snapshotOf(c, runtime));
			if (!options.getRuntimes) return own;
			const seen = new Set(own.map((s) => s.convId));
			for (const other of options.getRuntimes()) {
				if (other === runtime) continue;
				for (const child of other.registry.list().filter(isSubagent)) {
					if (!seen.has(child.id)) {
						seen.add(child.id);
						own.push(snapshotOf(child, other));
					}
				}
			}
			return own;
		},
	};

	const spawnChild = async (spec: SubagentSpawnSpec): Promise<string> => {
		const parentId = spec.parentId ?? runtime.activeConversationId();
		if (!parentId) throw new Error("子代理派发缺少父对话");
		registry.assertCanSpawn(parentId);

		let ownerRuntime = runtime;
		if (options.getRuntimes && !runtime.registry.has(parentId)) {
			for (const other of options.getRuntimes()) {
				if (other.registry.has(parentId)) {
					ownerRuntime = other;
					break;
				}
			}
		}

		const child = ownerRuntime.openChildConversation({
			parentId,
			title: spec.prompt.split("\n")[0]?.slice(0, 40) ?? spec.prompt.slice(0, 40),
			cwd: spec.cwd,
		});
		registry.register({ id: child.id, parentId, title: child.meta.title, type: spec.type, prompt: spec.prompt });
		ledgerFor(ownerRuntime)?.upsert({
			runId: child.id,
			parentRunId: parentId,
			cwd: child.meta.cwd,
			type: spec.type,
			title: child.meta.title,
			prompt: spec.prompt,
			state: "running",
			createdAt: options.now(),
			updatedAt: options.now(),
			bootId: "",
			persisted: Boolean(spec.persist),
		});
		try {
			const sessionRegistry = ownerRuntime.options.sessions ?? sessions;
			const opened = await sessionRegistry.ensure(child);
			// 子代理会话的模型与档位必须在第一轮之前落到 SDK 会话上：先设模型再设档位，否则跑的是 SDK 默认配置。
			await applyModel(opened.session, ownerRuntime, parentId, spec);
			applyThinkingLevel(opened.session, parentId, spec);
			void ownerRuntime.turns.start(child, opened.session, spec.prompt).then(
				() => {
					const settled = registry.get(child.id);
					if (settled?.state === "stopped") return;
					registry.settle(child.id, { state: "done" });
					const output = opened.session.getLastAssistantText?.() ?? "";
					const finishedAt = options.now();
					ledgerFor(ownerRuntime)?.upsert({
						runId: child.id,
						parentRunId: parentId,
						cwd: child.meta.cwd,
						type: spec.type,
						title: child.meta.title,
						prompt: spec.prompt,
						state: "done",
						outputTail: output,
						createdAt: finishedAt,
						finishedAt,
						updatedAt: finishedAt,
						bootId: "",
						persisted: Boolean(spec.persist),
					});
					if (spec.notifyOnDone !== false && spec.notifyOnDone !== "manual") {
						enqueueParentNotice(ownerRuntime, parentId, {
							id: child.id,
							type: spec.type,
							title: child.meta.title,
							state: "done",
							output,
						});
					}
				},
				(error: unknown) => {
					const settled = registry.get(child.id);
					if (settled?.state === "stopped") return;
					const msg = error instanceof Error ? error.message : String(error);
					registry.settle(child.id, { state: "failed", error: msg });
					const output = opened.session.getLastAssistantText?.() ?? "";
					const finishedAt = options.now();
					ledgerFor(ownerRuntime)?.upsert({
						runId: child.id,
						parentRunId: parentId,
						cwd: child.meta.cwd,
						type: spec.type,
						title: child.meta.title,
						prompt: spec.prompt,
						state: "failed",
						error: msg,
						outputTail: output,
						createdAt: finishedAt,
						finishedAt,
						updatedAt: finishedAt,
						bootId: "",
						persisted: Boolean(spec.persist),
					});
					if (spec.notifyOnDone !== false && spec.notifyOnDone !== "manual") {
						enqueueParentNotice(ownerRuntime, parentId, {
							id: child.id,
							type: spec.type,
							title: child.meta.title,
							state: "failed",
							output,
							error: msg,
						});
					}
				},
			);
		} catch (error) {
			registry.settle(child.id, { state: "failed", error: String(error) });
			throw error;
		}
		return child.id;
	};

	const host = createSubagentToolHost({
		registry,
		snapshots,
		now: options.now,
		spawn: spawnChild,
		stop: async (id) => {
			let owner = runtime;
			if (options.getRuntimes && !runtime.registry.has(id)) {
				for (const other of options.getRuntimes()) {
					if (other.registry.has(id)) {
						owner = other;
						break;
					}
				}
			}
			owner.options.sessions?.close(id);
			registry.settle(id, { state: "stopped" });
		},
		steer: async (id, message) => {
			let owner = runtime;
			let conv = runtime.registry.get(id);
			if (!conv && options.getRuntimes) {
				for (const other of options.getRuntimes()) {
					const otherConv = other.registry.get(id);
					if (otherConv) {
						owner = other;
						conv = otherConv;
						break;
					}
				}
			}
			const opened = owner.options.sessions?.get(id);
			if (!conv || !opened) throw new Error(`子代理 ${id} 没有在跑的会话`);
			await owner.turns.steer(conv, opened.session, message);
		},
		templates: () => [...templateRows()],
		selfId: () => runtime.activeConversationId(),
		/**
		 * 完成登记：证据先与本会话转录对账（`collectTranscriptFacts` + `verifyEvidence`），
		 * 硬矛盾就驳回并让子代理先修正——不接受自述（见 docs/architecture-runtime.md 的证据一节）。
		 */
		complete: async (convId, summary, evidence) => {
			const owner = ownerOf(convId);
			const opened = owner.options.sessions?.get(convId);
			const facts = collectTranscriptFacts(opened?.session.messages ?? []);
			const verdict = evidence ? verifyEvidence(evidence, facts, { now: options.now() }) : undefined;
			if (verdict && verdict.issues.length > 0) {
				return { ok: false, issues: verdict.issues, evidence: verdict };
			}
			const conv = owner.registry.get(convId);
			registry.settle(convId, { state: "done" });
			const finishedAt = options.now();
			ledgerFor(owner)?.upsert({
				runId: convId,
				parentRunId: conv?.meta.parentId ?? "",
				cwd: conv?.meta.cwd ?? "",
				type: conv?.meta.kind ?? "subagent",
				title: conv?.meta.title ?? convId,
				prompt: summary,
				state: "done",
				outputTail: summary,
				...(verdict ? { evidence: toLedgerEvidence(verdict) } : {}),
				createdAt: finishedAt,
				finishedAt,
				updatedAt: finishedAt,
				bootId: "",
				persisted: Boolean(conv?.meta.sessionFile),
			});
			if (conv?.meta.parentId) {
				enqueueParentNotice(owner, conv.meta.parentId, {
					id: convId,
					type: conv.meta.kind,
					title: conv.meta.title,
					state: "done",
					output: summary,
				});
			}
			return { ok: true, ...(verdict ? { evidence: verdict } : {}) };
		},
		ledger: {
			list: async (opts) =>
				ledgerFor(runtime)
					?.list({ live: false })
					.slice(0, opts?.limit ?? 50) ?? [],
			read: async (runId) => ledgerFor(runtime)?.read(runId),
			events: async (runId, limit) => (await ledgerFor(runtime)?.events(runId, limit ?? 8)) ?? [],
		},
		/**
		 * 请示通道：**复用跨对话协作的 request/reply 通道**（同一支单例：队列、限额、
		 * 请求环检测、升级给用户都在那里），不另造一套 pending 表。
		 */
		consult: {
			consultParent: async (selfId, questions, signal) => {
				const bundle = options.communication;
				if (!bundle) throw new Error("Parent consultation is unavailable: collaboration channel is not wired.");
				const self = runtime.registry.get(selfId);
				const parentId = self?.meta.parentId;
				if (!self || !parentId) throw new Error("Parent consultation requires a parent conversation.");
				return communicateFrom(
					bundle,
					self,
					"request",
					{ to: parentId, message: questions.map((q) => q.question).join("\n"), questions },
					signal,
				);
			},
			answerConsult: (selfId, _runId, requestId, answers, message) => {
				const bundle = options.communication;
				if (!bundle) throw new Error("Answering a consult is unavailable: collaboration channel is not wired.");
				const self = runtime.registry.get(selfId);
				if (!self) throw new Error("Consult target is no longer available.");
				return communicateFrom(bundle, self, "reply", {
					requestId,
					...(answers ? { answers } : {}),
					...(message ? { message } : {}),
				});
			},
			escalateConsult: (selfId, _runId, requestId) => {
				const bundle = options.communication;
				if (!bundle) throw new Error("Escalating a consult is unavailable: collaboration channel is not wired.");
				const self = runtime.registry.get(selfId);
				if (!self) throw new Error("Consult target is no longer available.");
				return communicateFrom(bundle, self, "escalate", { requestId });
			},
			pending: (parentId) => {
				const bundle = options.communication;
				const parent = runtime.registry.get(parentId);
				if (!bundle || !parent) return [];
				return conversationCommunication
					.incomingRequests(bundle.endpointOf(parent))
					.map((r) => ({ runId: r.runId, requestId: r.requestId, questions: r.questions }));
			},
		},
		/**
		 * 续跑：进程内子代理不落盘，所以「续跑」是**带上下文重派**（账本里的 prompt + 本次交代），
		 * 不是假装接上原转录。
		 */
		resume: async (selfId, runId, message) => {
			const rec = ledgerFor(runtime)?.read(runId);
			if (!rec) return { ok: false, error: `Run ${runId} is not in the ledger.` };
			const prompt = [rec.prompt, message?.trim()].filter((part) => part && part.trim()).join("\n\n");
			if (!prompt) return { ok: false, error: "Nothing to resume: the run has no prompt." };
			const convId = await spawnChild({
				prompt,
				type: rec.type || "general",
				cwd: rec.cwd || runtime.registry.activeConv()?.meta.cwd || "",
				parentId: selfId,
			});
			ledgerFor(runtime)?.upsert({
				...rec,
				runId: convId,
				parentRunId: selfId,
				state: "running",
				finishedAt: undefined,
				updatedAt: options.now(),
			});
			return { ok: true, runId: convId, convId, mode: "relaunch", previousState: rec.state };
		},
		/**
		 * 移出一行已结束的子代理：结算账本 → 关会话 → 退役并**从注册表摘掉**（侧栏行随之消失）。
		 * 能不能移（在跑 / 持久化 / 正在看）由工具侧先判，这里只做动作。
		 */
		dismiss: async (convId, opts) => {
			const owner = ownerOf(convId);
			const conv = owner.registry.get(convId);
			const record = registry.get(convId);
			if (!conv && !record) return { ok: false, reason: "not-found" };
			if (record?.state === "running" && !opts?.force) return { ok: false, reason: "running" };
			const finishedAt = options.now();
			ledgerFor(owner)?.upsert({
				runId: convId,
				parentRunId: conv?.meta.parentId ?? record?.parentId ?? "",
				cwd: conv?.meta.cwd ?? "",
				type: conv?.meta.kind ?? "subagent",
				title: conv?.meta.title ?? convId,
				prompt: "",
				state: "dismissed",
				createdAt: finishedAt,
				finishedAt,
				updatedAt: finishedAt,
				bootId: "",
				persisted: Boolean(conv?.meta.sessionFile),
			});
			owner.options.sessions?.close(convId);
			if (record?.state === "running") registry.settle(convId, { state: "stopped" });
			conv?.retire();
			conv?.finishRetire();
			owner.registry.remove(convId);
			return { ok: true };
		},
		handoff: async (fromRunId, toRunId, payload) => {
			const bundle = options.communication;
			if (!bundle) throw new Error("Handoff is unavailable: collaboration channel is not wired.");
			const from = runtime.registry.get(fromRunId);
			if (!from) throw new Error(`Handoff source ${fromRunId} is no longer available.`);
			await communicateFrom(bundle, from, "send", { to: toRunId, message: payload });
		},
	});

	return {
		registry,
		toolFor: (conversationId) => createSubagentTool(host, conversationId),
		settle: (conversationId, outcome, error) => {
			if (registry.get(conversationId)) {
				registry.settle(conversationId, error ? { state: outcome, error } : { state: outcome });
			}
		},
	};
}
