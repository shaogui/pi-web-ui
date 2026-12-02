/**
 * 后台任务的**启动目标解析**（单源）：一行命令 → 用哪个 shell、带什么 argv。
 *
 * 改造自 `pi-background-tasks` v2.6.10（ISC）的 `src/core/shell-policy.ts`，收敛到 keel 既有口径：
 * Windows 优先真 Git Bash（模型写的 `&&` / POSIX 路径 / 管道才不会被 cmd.exe 认错），POSIX 用 bash/sh。
 * 这段原来住在 `server/job-runner.ts`，换芯时上移到这里 —— `job-runner` 反过来 import，避免两份实现。
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

const BASH_LIKE_SHELL = /(?:^|[\\/])(?:bash|sh|zsh|dash)(?:\.exe)?$/i;

/** Windows 下优先真 Git Bash：模型写的 `&&` / POSIX 路径 / 管道才不会被 cmd.exe 认错。 */
export function pickJobShell(): string {
	if (process.platform !== "win32") return existsSync("/bin/bash") ? "/bin/bash" : "sh";
	const candidates = [
		process.env.KEEL_SHELL,
		process.env.EXEPATH && join(process.env.EXEPATH, "usr", "bin", "bash.exe"),
		"C:\\Program Files\\Git\\bin\\bash.exe",
		"C:\\Program Files (x86)\\Git\\bin\\bash.exe",
	];
	for (const candidate of candidates) {
		if (candidate && BASH_LIKE_SHELL.test(candidate) && existsSync(candidate)) return candidate;
	}
	return process.env.ComSpec ?? "cmd.exe";
}

/** 整行命令 → spawn 目标。bash 类 shell 用 `-c`；cmd.exe 用 `/d /s /c`（不经 Node 的 shell:true，引号可预期）。 */
export function bootCommand(command: string, shell = pickJobShell()): { file: string; args: string[] } {
	if (process.platform !== "win32" || BASH_LIKE_SHELL.test(shell)) return { file: shell, args: ["-c", command] };
	return { file: shell, args: ["/d", "/s", "/c", command] };
}
