import { dirname, resolve as resolveFsPath } from "node:path";
import { sessionDirOfBase } from "../adapters/sdk/session-persist.js";
import { normalizePathKey } from "../projects-schema.js";
import { resolveWorkspaceSessionDir } from "../remote-workspace.js";
import { piSessionsRoot } from "../session-search.js";

/** 项目历史目录解析：按项目 cwd 隔离已学到的转录目录，避免跨项目切换时串目录；并追踪已下发给客户端的历史文件。 */
export class HistoryRoots {
	private readonly learnedRoots = new Map<string, string>();
	private readonly sentHistoryByProject = new Map<string, Set<string>>();
	private readonly sentHistoryFiles = new Set<string>();

	constructor(
		private readonly dataDir: () => string | undefined,
		private readonly cwd: () => string,
	) {}

	noteSessionFile(file: string | undefined, cwd = this.cwd()): void {
		if (!file || !cwd) return;
		this.learnedRoots.set(normalizePathKey(cwd), dirname(file));
	}

	noteSentHistoryFiles(
		cwd: string,
		files: readonly string[],
		openFiles: readonly (string | undefined)[] = [],
	): boolean {
		const projKey = normalizePathKey(cwd);
		const prev = this.sentHistoryByProject.get(projKey);
		const next = new Set(files.map((f) => normalizePathKey(f)));
		this.sentHistoryByProject.set(projKey, next);
		if (prev) {
			for (const old of prev) {
				if (!next.has(old)) this.sentHistoryFiles.delete(old);
			}
		}
		const added = new Set<string>();
		for (const file of next) {
			this.sentHistoryFiles.add(file);
			if (!prev || !prev.has(file)) added.add(file);
		}
		return openFiles.some((file) => Boolean(file && added.has(normalizePathKey(file))));
	}

	hasSentHistoryFile(file: string): boolean {
		return this.sentHistoryFiles.has(normalizePathKey(file));
	}

	root(): string | undefined {
		return this.rootFor(this.cwd());
	}

	rootFor(targetCwd: string): string | undefined {
		if (!targetCwd) return undefined;
		const learned = this.learnedRoots.get(normalizePathKey(targetCwd));
		if (learned) return learned;
		const extra = piSessionsRoot();
		if (extra && resolveFsPath(targetCwd) === resolveFsPath(this.cwd())) return extra;
		try {
			const base = resolveWorkspaceSessionDir(this.dataDir(), targetCwd);
			return sessionDirOfBase(base) ?? undefined;
		} catch {
			return undefined;
		}
	}
}
