import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { BackgroundPort } from "../packages/keel/src/contracts/background.js";
import type { ServerLang } from "./i18n.js";
import { createAskQuestionTool, type AskUserPort } from "../packages/keel/src/adapters/tools/ask-question.js";
import { makeAgentBotTool } from "./device-center/bot-creation-tool.js";
import { makeBgTaskTool } from "../packages/keel/src/adapters/tools/bg-task.js";
import { makeBrowserPageTool, type PageCallRequest, type PageCallResult } from "./browser-page-tool.js";
import { makeBrowserScriptTool } from "./browser-script-tool.js";
import { makeBrowserDesignTool } from "./browser-design-tool.js";
import { makeLspTool } from "./lsp-tool.js";
import { makePatchTool } from "./patch-tool.js";
import { makePresentFilesTool } from "./present-files-tool.js";
import { makeScheduleTool } from "./schedule-agent-tool.js";
import { makeSkillTool, type SkillCatalogEntry } from "./skill-tool.js";
import type { SchedulerStore } from "./scheduler-tasks.js";
import { makeClaimFilesTool } from "./claim-files-tool.js";
import type { ClaimStore } from "./claim-store.js";
import { makeCanvasTool } from "./canvas/canvas-agent-tool.js";
import { makePersistentTerminalTools, type PersistentTerminalToolsOptions, type TerminalManager } from "./terminals.js";
import { makeWorktreeTool } from "./worktree-tool.js";
import { makeSandboxTool, type SandboxToolHost } from "./sandbox-tool.js";
import { makeMcpManageTool, type McpManageToolHost } from "./mcp-agent-tool.js";
import { makePhoneTool } from "./phone-tool.js";
import type { PhoneCallFn } from "../packages/keel/src/contracts/phone.js";

export interface KeelHostToolsOptions {
	cwd: string;
	ownerId: string;
	conversationId?: string;
	getLang: () => ServerLang;
	pageCall: (req: PageCallRequest, signal: { aborted?: boolean }, conversationId?: string) => Promise<PageCallResult>;
	background?: () => BackgroundPort | undefined;
	askUser?: AskUserPort;
	terminals?: TerminalManager;
	terminalOptions?: PersistentTerminalToolsOptions;
	/** 定时任务调度存储（宿主单源 `SchedulerStore`）；缺省 = 不注册 `schedule`。 */
	schedule?: { store: () => SchedulerStore | undefined };
	/** 技能目录（宿主发现：`.pi/skills` 等）；缺省 = 不注册 `skill`。 */
	skills?: () => SkillCatalogEntry[];
	/** 并行认领表（全局单源，与标准引擎共用）；缺省 = 不注册 `claim_files`。 */
	claimFiles?: { store: () => ClaimStore | undefined; title?: (conversationId?: string) => string };
	/** 画布流水线编辑（只读 dataDir）；缺省 = 不注册 `canvas`。 */
	canvas?: { dataDir: string };
	/** Git 工作树（切工作树 = 换工作区，由本引擎会话落地）；缺省 = 不注册 `worktree`。 */
	worktree?: { getCwd: () => string; setCwd: (path: string) => Promise<void>; onChanged?: () => Promise<void> };
	/** 受管沙盒（注册表 / diff / 写回全在宿主）；缺省 = 不注册 `sandbox`。 */
	sandbox?: SandboxToolHost;
	/** MCP 配置（pi / DSH 各管各的，Claude/Codex 由 CLI 管 → 不传）；缺省 = 不注册 `mcp_manage`。 */
	mcpManage?: McpManageToolHost;
	/** 手机操控的发起端（会话自己的挂起表）；缺省 = 不注册 `phone`。 */
	phoneCall?: PhoneCallFn;
}

export function buildKeelHostTools(options: KeelHostToolsOptions): ToolDefinition[] {
	const pageClient = {
		pageCall: (req: PageCallRequest, signal: { aborted?: boolean }, convId?: string) =>
			options.pageCall(req, signal, convId ?? options.conversationId),
	};
	return [
		...(options.askUser
			? [createAskQuestionTool({ waiter: options.askUser, conversationId: options.conversationId })]
			: []),
		...(options.terminals
			? makePersistentTerminalTools(options.terminals, options.cwd, options.getLang, options.terminalOptions)
			: []),
		makeBrowserPageTool(pageClient, options.conversationId),
		makeBrowserScriptTool(pageClient, options.conversationId),
		makeBrowserDesignTool(pageClient, options.conversationId),
		makePresentFilesTool(options.cwd, { getLang: options.getLang }),
		...(options.skills ? [makeSkillTool({ listSkills: options.skills }, options.getLang)] : []),
		makeLspTool({ cwd: options.cwd, ownerId: options.ownerId, lang: options.getLang }),
		makePatchTool({ cwd: options.cwd, ownerId: options.ownerId, lang: options.getLang }),
		makeAgentBotTool(),
		makeBgTaskTool({ background: options.background ?? (() => undefined) }),
		...(options.claimFiles
			? [
					makeClaimFilesTool(
						{
							cwd: () => options.cwd,
							self: () => ({
								convId: options.conversationId ?? "",
								title: options.claimFiles?.title?.(options.conversationId) ?? "",
							}),
							store: options.claimFiles.store,
						},
						options.getLang,
					),
				]
			: []),
		...(options.canvas
			? [makeCanvasTool({ dataDir: options.canvas.dataDir, getCwd: () => options.cwd }, options.getLang)]
			: []),
		// 引擎无关的宿主工具：工作树 / 沙盒（两件都要，标准引擎走同一支端口）。
		...(options.worktree
			? [
					makeWorktreeTool(
						{
							getCwd: options.worktree.getCwd,
							setCwd: options.worktree.setCwd,
							...(options.worktree.onChanged ? { onWorktreeChanged: options.worktree.onChanged } : {}),
						},
						options.getLang,
					),
				]
			: []),
		...(options.sandbox ? [makeSandboxTool(options.sandbox, options.getLang)] : []),
		// MCP 配置按引擎各接一份（pi / DSH）；Claude/Codex 不传，工具就不出现。
		...(options.mcpManage ? [makeMcpManageTool(options.mcpManage, options.getLang)] : []),
		...(options.phoneCall ? [makePhoneTool({ phoneCall: options.phoneCall }, options.conversationId)] : []),
		/**
		 * 定时任务：调度器只有一个（宿主 `SchedulerStore`），所以 `list` / `cancel` 与标准引擎看到的是
		 * 同一批任务；但这些引擎**不能唤醒自己的对话**，创建出来的任务只能无头执行，
		 * 因此 `delivery: "panel"`（报告进面板历史，不谎报投回本对话）。
		 */
		...(options.schedule
			? [
					makeScheduleTool(
						{
							store: options.schedule.store,
							cwd: () => options.cwd,
							activeConversationId: () => "",
							delivery: "panel",
						},
						undefined,
						options.getLang,
					),
				]
			: []),
	];
}
