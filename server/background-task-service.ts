import type { DispatchSession } from "./engine-service.js";
import { bgJobRow } from "../packages/keel/src/bg-job-row.js";
import {
	jobExitNotice,
	jobProgressNotice,
	jobStartNotice,
	type BgJobNotice,
} from "../packages/keel/src/bg-job-notice.js";
import {
	ClientJobs,
	JOB_TASK_PREFIX,
	backgroundTaskHost,
	toJobSnapshot,
	type JobSnapshotCompat,
} from "./bg-tasks/index.js";
import { buildProjectScriptsFrame, resolveProjectScripts } from "./project-scripts.js";
import type { BgJobRow, ClientMessage, ServerMessage } from "./protocol.js";

/**
 * 后台 job 在面板里的统一形状；端口行与插件行仍由各引擎的端口追踪器补充。
 *
 * **不要在这里另写字段映射**：投影单源是 `packages/keel/src/bg-job-row.ts`（内核与宿主共用），
 * 这里只是给宿主侧留一个熟悉的旧名字。
 */
export function backgroundJobRow(job: JobSnapshotCompat): BgJobRow {
	return bgJobRow(job);
}

const SCRIPT_NAME_OK = /^[A-Za-z0-9 _.:-]+$/;
const SCRIPT_NAME_MAX = 80;

/**
 * 引擎无关的后台任务宿主服务。
 *
 * `package.json` 脚本、任务注册表、日志、停止/重启都属于这里；引擎只提供当前 cwd/会话 id，
 * 以及把自己的端口行与这里的 job 行合并后投影到面板。切引擎不会换掉任务注册表。
 *
 * **一个 dataDir 一份真值**：注册表走 `backgroundTaskHost(dataDir)` 单例，按客户端只是过滤视图
 * （`ClientJobs`）。旧实现是每客户端一份 `JobRegistry`，两份实例会对同一目录互相重启对账。
 */
export class BackgroundTaskService {
	private readonly views = new Map<string, ClientJobs>();

	constructor(
		private readonly options: {
			dataDir: string;
			getSession(clientId: string): DispatchSession | undefined;
		},
	) {}

	/** 该客户端的任务视图（共享注册表 + `clientId` 过滤）。 */
	registryFor(clientId: string): ClientJobs {
		const existing = this.views.get(clientId);
		if (existing) return existing;
		const registry = backgroundTaskHost(this.options.dataDir, {
			onChange: () => this.refreshAll(),
			// 终态 / 进度只报给发起它的那个客户端（`clientId` 由注册表记在快照上）。
			onTerminal: (task, tail) => {
				if (task.clientId) this.notifyExit(task.clientId, { ...toJobSnapshot(task), tail });
			},
			onProgress: (task, tail) => {
				if (task.clientId) this.notifyProgress(task.clientId, { ...toJobSnapshot(task), tail });
			},
		});
		const view = new ClientJobs(registry, clientId);
		this.views.set(clientId, view);
		return view;
	}

	/** 注册表变化时刷新所有在线客户端的面板（任务归属由各自的视图隔离）。 */
	private refreshAll(): void {
		for (const clientId of this.views.keys()) this.refresh(clientId);
	}

	/** 该客户端的任务行（运行中 + 保留的终态：面板要能回看“刚才跑完的是什么”）。 */
	rows(clientId: string): BgJobRow[] {
		return this.registryFor(clientId)
			.listAll()
			.map((job) => backgroundJobRow(job));
	}

	killAllJobs(clientId: string): string[] {
		return this.registryFor(clientId).killAll();
	}

	listProjectScripts(clientId: string, cwd: string | undefined, send: (msg: ServerMessage) => void): void {
		const session = this.options.getSession(clientId);
		const base = (typeof cwd === "string" && cwd.trim()) || session?.cwd || this.options.dataDir;
		try {
			send(buildProjectScriptsFrame(base));
		} catch (error) {
			send({
				type: "project_scripts",
				cwd: base,
				scripts: {},
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	startScript(clientId: string, script: string, cwd?: string): void {
		const name = String(script ?? "").trim();
		if (!SCRIPT_NAME_OK.test(name) || name.length > SCRIPT_NAME_MAX) {
			this.notice(clientId, "warning", `启动脚本名不合法：「${name}」`, `Invalid script name: "${name}"`);
			return;
		}
		const session = this.options.getSession(clientId);
		const dir = (typeof cwd === "string" && cwd.trim()) || session?.cwd || this.options.dataDir;
		const found = resolveProjectScripts(dir);
		if (!found.scripts[name]) {
			this.notice(
				clientId,
				"warning",
				`package.json 里没有脚本「${name}」`,
				`package.json has no script named "${name}"`,
			);
			return;
		}
		try {
			const job = this.registryFor(clientId).start({
				command: `npm run ${name}`,
				cwd: found.cwd,
				label: name,
				origin: session?.activeConversationId?.(),
			});
			// 起的当场就落一条证据：否则「本对话的后台任务」要等下一次状态变化才知道它存在。
			this.noteTranscript(job, jobStartNotice(job));
		} catch (error) {
			this.notice(
				clientId,
				"warning",
				`启动失败：${(error as Error).message}`,
				`Failed to start: ${(error as Error).message}`,
			);
		}
		this.refresh(clientId);
	}

	restartJob(clientId: string, taskId: string): void {
		const id = String(taskId ?? "");
		if (!id.startsWith(JOB_TASK_PREFIX)) return;
		const jobs = this.registryFor(clientId);
		const snapshot = jobs.get(id.slice(JOB_TASK_PREFIX.length));
		if (!snapshot) {
			this.notice(
				clientId,
				"info",
				`后台任务「${id}」不存在或已结束`,
				`Background job "${id}" does not exist or has ended`,
			);
			return;
		}
		jobs.kill(snapshot.id);
		try {
			const restarted = jobs.start({
				command: snapshot.command,
				cwd: snapshot.cwd,
				label: snapshot.label,
				origin: snapshot.origin ?? this.options.getSession(clientId)?.activeConversationId?.(),
			});
			this.noteTranscript(restarted, jobStartNotice(restarted));
		} catch (error) {
			this.notice(
				clientId,
				"warning",
				`重启失败：${(error as Error).message}`,
				`Failed to restart: ${(error as Error).message}`,
			);
		}
		this.refresh(clientId);
	}

	/** 清掉一条已结束的任务记录（只对终态生效；运行中的请走 `killJob`）。 */
	forgetJob(clientId: string, taskId: string): void {
		const id = String(taskId ?? "");
		if (!id.startsWith(JOB_TASK_PREFIX)) return;
		const jobs = this.registryFor(clientId);
		if (!jobs.forget(id.slice(JOB_TASK_PREFIX.length))) {
			this.notice(
				clientId,
				"info",
				`后台任务「${id}」还在运行或已不存在`,
				`Background job "${id}" is still running or missing`,
			);
		}
		this.refresh(clientId);
	}

	async killJob(clientId: string, taskId: string): Promise<boolean> {
		const id = taskId.slice(JOB_TASK_PREFIX.length);
		const jobs = this.registryFor(clientId);
		const result = await jobs.killAndWait(id);
		if (!result.ok) {
			this.notice(
				clientId,
				"info",
				`后台任务「${taskId}」不存在或已结束`,
				`Background job "${taskId}" does not exist or has ended`,
			);
			await this.noteMissingOrEndedJob(clientId, jobs, id);
		}
		if (result.timedOut) {
			this.notice(
				clientId,
				"warning",
				`后台任务「${taskId}」停止超时，已强制从列表移除；若进程仍在请手动 kill`,
				`Background job "${taskId}" stop timed out, force-removed; kill manually if it is still alive`,
			);
		}
		this.refresh(clientId);
		return result.ok;
	}

	/**
	 * 当用户停止一个已不在运行（不存在或已先一步结束）的任务时，
	 * 往当前对话转录补写一条终态 `background-task-notification`：
	 * 面板的「本对话的后台任务」只从转录派生，不补写的话任务会永远卡在 `running`。
	 */
	private async noteMissingOrEndedJob(clientId: string, jobs: ClientJobs, id: string): Promise<void> {
		const session = this.options.getSession(clientId);
		if (!session?.noteStructured) return;
		const snapshot = jobs.get(id);
		const origin = snapshot?.origin ?? session.activeConversationId?.();
		if (!origin) return;
		const notice = snapshot
			? jobExitNotice({ ...snapshot, origin }, jobs.tail(id, 40) || undefined)
			: jobExitNotice({
					id,
					command: id,
					origin,
					status: "killed",
					reason: "killed",
					endTime: Date.now(),
					error: "Background job does not exist or has ended",
				});
		try {
			await session.noteStructured(origin, notice);
		} catch {}
	}

	disposeAll(): void {
		// 视图不持有注册表：这里只清视图。注册表的收场归 `disposeBackgroundTaskHost()`（进程退出一次）。
		this.views.clear();
	}

	private refresh(clientId: string): void {
		try {
			void this.options
				.getSession(clientId)
				?.listBgServers()
				?.catch(() => {});
		} catch {}
	}

	private notice(clientId: string, level: "info" | "warning" | "error", text: string, textEn: string): void {
		this.options.getSession(clientId)?.emitNotice(level, text, textEn);
	}

	private notifyExit(clientId: string, job: JobSnapshotCompat): void {
		const reason = job.reason ?? "exit";
		this.notice(
			clientId,
			reason === "spawn-error" ? "error" : "info",
			`后台任务 ${job.id} 已结束（${reason}，退出码 ${job.exitCode ?? "null"}）：${job.command}`,
			`Background job ${job.id} finished (${reason}, exit=${job.exitCode ?? "null"}): ${job.command}`,
		);
		this.noteTranscript(job, jobExitNotice(job, job.tail));
	}

	private notifyProgress(clientId: string, job: JobSnapshotCompat): void {
		const elapsed = Math.max(1, Math.round((Date.now() - job.since) / 1000));
		this.notice(
			clientId,
			"info",
			`后台任务 ${job.id} 已运行 ${elapsed} 秒：${job.command}`,
			`Background job ${job.id} has been running for ${elapsed}s: ${job.command}`,
		);
		this.noteTranscript(job, jobProgressNotice(job, elapsed, job.tail));
	}

	/**
	 * 把状态通知**也落进转录**（不只是一条飘过的 notice）。
	 *
	 * 面板的「本对话的后台任务」只从转录派生（`collectBgTasks`）：notice 帧它读不出来，
	 * 于是任务永远停在 running。所以终态/进度必须是一条带 `details.job` 的 custom 消息。
	 * 引擎不支持结构化旁述（`noteStructured` 缺省）时只发 notice，不假装成功。
	 */
	private noteTranscript(job: JobSnapshotCompat, notice: BgJobNotice): void {
		const origin = job.origin;
		if (!origin) return;
		const session = this.options.getSession(job.clientId ?? "");
		if (!session?.noteStructured) return;
		try {
			void session.noteStructured(origin, notice).catch(() => {});
		} catch {}
	}
}

/** 这些消息由宿主直接处理，不能进入引擎的可选实现，否则换引擎就会失效。 */
export function handleHostBackgroundTaskMessage(
	msg: ClientMessage,
	clientId: string,
	send: (msg: ServerMessage) => void,
	service: BackgroundTaskService,
): boolean {
	switch (msg.type) {
		case "project_scripts":
			service.listProjectScripts(clientId, msg.cwd, send);
			return true;
		case "start_bg_script":
			service.startScript(clientId, msg.script, msg.cwd);
			return true;
		case "restart_bg_job":
			service.restartJob(clientId, msg.taskId);
			return true;
		case "forget_bg_job":
			service.forgetJob(clientId, msg.taskId);
			return true;
		case "kill_background_server":
			if (msg.taskId?.startsWith(JOB_TASK_PREFIX)) {
				void service.killJob(clientId, msg.taskId);
				return true;
			}
			return false;
		default:
			return false;
	}
}
