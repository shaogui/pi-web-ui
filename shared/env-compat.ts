import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const LEGACY_PREFIX = "PI_WEB_";
const NEW_PREFIX = "KEEL_";

export interface EnvMigrationResult {
	migrated: string[];
	ignoredServiceCwd: boolean;
}

/**
 * 启动期环境变量兼容层：
 * 把遗留的 `PI_WEB_*` 自动映射到对应的 `KEEL_*`（仅在 `KEEL_*` 未显式设置时）。
 * 若当前是系统服务启动（`LAUNCHED_BY=service`）且遗留脚本带了 `PI_WEB_CWD`，
 * 则忽略该默认目录，交由服务端按 `lastCwd` 恢复或进入「未打开项目」状态。
 */
export function migrateLegacyEnv(
	env: Record<string, string | undefined> = process.env,
	opts?: { silent?: boolean },
): EnvMigrationResult {
	const migrated: string[] = [];
	let ignoredServiceCwd = false;
	const launchedBy = env.KEEL_LAUNCHED_BY ?? env.PI_WEB_LAUNCHED_BY;

	for (const key of Object.keys(env)) {
		if (!key.startsWith(LEGACY_PREFIX)) continue;
		const val = env[key];
		if (val === undefined) continue;
		const suffix = key.slice(LEGACY_PREFIX.length);
		if (!suffix) continue;
		if (key === "PI_WEB_CWD") {
			ignoredServiceCwd = true;
			continue;
		}
		const nextKey = `${NEW_PREFIX}${suffix}`;
		if (env[nextKey] === undefined) {
			env[nextKey] = val;
			migrated.push(`${key} -> ${nextKey}`);
		}
	}

	if (!opts?.silent && (migrated.length > 0 || ignoredServiceCwd)) {
		const parts: string[] = [];
		if (migrated.length > 0) parts.push(`已自动兼容旧环境变量：${migrated.join(", ")}`);
		if (ignoredServiceCwd) parts.push("已忽略旧服务脚本中的 PI_WEB_CWD 默认目录");
		console.warn(`[env] ${parts.join("；")}`);
	}
	return { migrated, ignoredServiceCwd };
}

/**
 * 检测并自动更新已安装的本地系统服务脚本里的旧 `PI_WEB_*` 变量与默认 `PI_WEB_CWD`。
 * 仅做轻量文本替换，不主动重启正在运行的服务。
 */
export function migrateLegacyServiceScripts(
	serviceName = process.env.KEEL_SERVICE_NAME || "pi-web-ui",
	opts?: { silent?: boolean; homeDir?: string },
): string[] {
	const home = opts?.homeDir ?? homedir();
	const updated: string[] = [];

	const patchFile = (filePath: string, transform: (text: string) => string): void => {
		if (!existsSync(filePath)) return;
		try {
			const before = readFileSync(filePath, "utf8");
			if (!before.includes(LEGACY_PREFIX)) return;
			const after = transform(before);
			if (after !== before) {
				writeFileSync(filePath, after, "utf8");
				updated.push(filePath);
			}
		} catch {
			// 权限不足或文件锁定时不阻断启动
		}
	};

	if (process.platform === "win32") {
		const appData = process.env.APPDATA || join(home, "AppData", "Roaming");
		const ps1 = join(appData, serviceName, `${serviceName}.ps1`);
		patchFile(ps1, (text) => {
			let next = text.replace(/^\s*\$env:(?:PI_WEB|KEEL)_CWD\s*=.*\r?\n/gm, "");
			next = next.replace(new RegExp(`Set-Location\\s+'${escapeRegExp(join(home, "pi-web-ui"))}'\\r?\\n`, "gi"), "");
			next = next.replace(/PI_WEB_/g, NEW_PREFIX);
			return next;
		});
	} else if (process.platform === "linux") {
		const unit = join(home, ".config", "systemd", "user", `${serviceName}.service`);
		patchFile(unit, (text) => {
			let next = text.replace(/^Environment="(?:PI_WEB|KEEL)_CWD=.*"\r?\n/gm, "");
			const defaultDir = resolve(home, "pi-web-ui");
			next = next.replace(new RegExp(`^WorkingDirectory=${escapeRegExp(defaultDir)}\\r?\\n`, "gm"), "");
			next = next.replace(/PI_WEB_/g, NEW_PREFIX);
			return next;
		});
	} else if (process.platform === "darwin") {
		const plist = join(home, "Library", "LaunchAgents", `com.pi-web-ui.${serviceName}.plist`);
		patchFile(plist, (text) => {
			let next = text.replace(/<key>(?:PI_WEB|KEEL)_CWD<\/key>\s*<string>[^<]*<\/string>\s*/g, "");
			next = next.replace(/PI_WEB_/g, NEW_PREFIX);
			return next;
		});
	}

	if (!opts?.silent && updated.length > 0) {
		console.warn(`[env] 已自动迁移本地服务脚本中的旧环境变量：${updated.join(", ")}`);
	}
	return updated;
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
