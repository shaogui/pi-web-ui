import type {
	AgentEngineCapabilities,
	PlanState,
	QueuedPromptItem,
	SandboxInfo,
	UiMessage,
	UiModelInfo,
	UiState,
	UiToolApproval,
	WorktreeInfo,
} from "../protocol.js";
import type { SnapshotAgentPresetView } from "./presets.js";

/** 出帧时与「当前对话」无关的进程级信息。 */
export interface SnapshotEnvView {
	clientId: string;
	cwd: string;
	workspaceRoots?: readonly string[];
	homeDir?: string;
	desktopDir?: string;
	settingsVersion: number;
	piConfigured: boolean;
	piAgentInstalled: boolean;
	capabilities?: AgentEngineCapabilities;
	/** 沙盒 / Git 工作树的全貌：进程级（跟着 cwd 走，不跟对话），由宿主端口刷。 */
	sandbox?: SandboxInfo | null;
	worktree?: WorktreeInfo | null;
}

/** 出帧时「当前对话」的可见面。域逐步接上，缺省项由构建器补安全值。 */
export interface SnapshotConversationView {
	conversationId: string;
	sessionId: string;
	sessionFile?: string;
	/** 临时对话（会话在内存里，不落 `.jsonl`）：出帧时恒给布尔值。 */
	isEphemeral?: boolean;
	/**
	 * 会话统计（`UiState["stats"]`）：出帧只做投影，计数由会话 / 宿主给。
	 * 不给就不写，组帧回落 `EMPTY_STATS`（不编数）。
	 */
	stats?: UiState["stats"];
	messages: readonly UiMessage[];
	streamingMessage: UiMessage | null;
	isStreaming: boolean;
	model: UiModelInfo | null;
	thinkingLevel: string;
	availableThinkingLevels: readonly string[];
	tools: readonly string[];
	steering: readonly string[];
	followUp: readonly string[];
	queueEntries?: { steering: QueuedPromptItem[]; followUp: QueuedPromptItem[] };
	errorMessage?: string;
	/** 当前会话的 agent 预设（id / 本地化名 / 是否已锁）；缺省不出键。 */
	agentPreset?: SnapshotAgentPresetView | null;
	permission?: string | null;
	/**
	 * 计划看板（`PlanStore` 的投影）：**必须进快照**。
	 * 只靠 `plan_updated` 帧不够——帧是「变了一下」的通知，而任何一帧快照都会整体替换客户端的
	 * `state`（`reducer/snapshots.ts` 的 `snapshot` 分支），快照里没有 `plan` 就等于把看板抹掉：
	 * 模型调完 `plan_update`，看板亮不到一帧就消失（表现为「工具调了但没效果」）。
	 */
	plan?: PlanState | null;
	planMode?: boolean;
	delegateMode?: boolean;
	delegateConvId?: string | null;
	draft?: { text: string; ts: number } | null;
	pendingApprovals?: UiToolApproval[];
	pendingQuestion?: import("../protocol.js").UiPendingQuestion | null;
	/**
	 * 正在压缩上下文（#1042）：`compaction_start..compaction_end` 之间非空。
	 * 出帧时只在非空才写键（旧帧形状不变）。
	 */
	compaction?: { reason: string; startedAt: number } | null;
	bot?: { id: string; name: string } | null;
	nativeCli?: import("../protocol.js").NativeCliConversation;
}

export interface SnapshotView {
	env: SnapshotEnvView;
	conversation: SnapshotConversationView | null;
}
