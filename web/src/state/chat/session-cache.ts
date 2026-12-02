import { withToken } from "../../auth-token";
import { appWsUrl } from "../../base-url";
import { normalizeSessionPathKey } from "../../path-key";
import type { ConversationSummary, ElsewhereRunning, SessionSummary } from "../../types";
import { readLastCwd } from "./client-id";

export { normalizeSessionPathKey };

const RECENT_SESSIONS_PREFIX = "pi-web-recent-sessions:";

export function sessionsStorageKey(cwd?: string | null, engine?: string): string {
	const eng = engine ?? "pi";
	if (!cwd) return `pi-web-recent-sessions:${eng}:default`;
	return `${RECENT_SESSIONS_PREFIX}${eng}:${normalizeSessionPathKey(cwd)}`;
}

export function readCachedSessions(cwd?: string | null, engine?: string): SessionSummary[] {
	try {
		const targetCwd = cwd ?? readLastCwd();
		if (engine) {
			const primaryKey = sessionsStorageKey(targetCwd, engine);
			const raw = localStorage.getItem(primaryKey);
			if (raw) {
				const parsed = JSON.parse(raw);
				if (Array.isArray(parsed)) return parsed;
			}
		} else {
			// 未指定 engine 时优先读取服务端统一写入的 "all" 缓存，避免被旧 ":pi" 缓存遮蔽
			for (const preferredEng of ["all", "pi"]) {
				const raw = localStorage.getItem(sessionsStorageKey(targetCwd, preferredEng));
				if (raw) {
					const parsed = JSON.parse(raw);
					if (Array.isArray(parsed) && (preferredEng !== "all" || parsed.length > 0)) return parsed;
				}
			}
		}

		if (targetCwd) {
			for (const fallbackEng of ["all", "pi", "default"]) {
				if (fallbackEng === (engine ?? "pi")) continue;
				const fbKey = sessionsStorageKey(targetCwd, fallbackEng);
				const fbRaw = localStorage.getItem(fbKey);
				if (fbRaw) {
					const parsed = JSON.parse(fbRaw);
					if (Array.isArray(parsed) && parsed.length > 0) return parsed;
				}
			}

			const normCwd = normalizeSessionPathKey(targetCwd);
			const suffix = `:${normCwd}`;
			for (let i = 0; i < localStorage.length; i++) {
				const k = localStorage.key(i);
				if (k && k.startsWith(RECENT_SESSIONS_PREFIX) && k.endsWith(suffix)) {
					const anyRaw = localStorage.getItem(k);
					if (anyRaw) {
						const parsed = JSON.parse(anyRaw);
						if (Array.isArray(parsed) && parsed.length > 0) return parsed;
					}
				}
			}
		}

		return [];
	} catch {
		return [];
	}
}

interface ProjectMatcher {
	normP: string;
	sdkSlug1: string;
	sdkSlugRoot: string;
	sdkSlug2: string;
}

const projectMatcherCache = new Map<string, ProjectMatcher>();
function projectMatcher(projectPath: string): ProjectMatcher {
	let m = projectMatcherCache.get(projectPath);
	if (m) return m;
	const normP = projectPath.toLowerCase().replace(/\\/g, "/").replace(/\/+$/, "");
	const cleanP = normP.replace(/^\/+/, "");
	const sdkSlug1 = `--${cleanP.replace(/[/:]/g, "-")}--`;
	const sdkSlugRoot = cleanP.endsWith(":") ? `--${cleanP.replace(/[/:]/g, "-")}----` : "";
	const sdkSlug2 = `--${cleanP.replace(/[^a-zA-Z0-9]/g, "-")}--`;
	m = { normP, sdkSlug1, sdkSlugRoot, sdkSlug2 };
	if (projectMatcherCache.size >= 256) projectMatcherCache.clear();
	projectMatcherCache.set(projectPath, m);
	return m;
}

export function isSessionMatchingProject(
	sessionOrPath?: SessionSummary | string | null,
	projectPath?: string | null,
): boolean {
	if (!sessionOrPath || !projectPath) return true;

	if (typeof sessionOrPath === "object" && sessionOrPath.cwd) {
		return normalizeSessionPathKey(sessionOrPath.cwd) === normalizeSessionPathKey(projectPath);
	}

	const sessionPath = typeof sessionOrPath === "object" ? sessionOrPath.path : sessionOrPath;
	if (!sessionPath) return true;
	if (sessionPath.startsWith("conv:") || sessionPath.startsWith("virtual:")) return true;

	const normS = sessionPath.toLowerCase().replace(/\\/g, "/");
	const { sdkSlug1, sdkSlugRoot, sdkSlug2 } = projectMatcher(projectPath);

	if (!normS.includes("/")) return true;

	// The per-project slug dir is authoritative. Check it before the path-prefix rule: the agent's
	// sessions dir usually lives under the home directory, so a project opened at `~` would otherwise
	// claim every project's transcripts.
	const segments = normS.split("/").filter(Boolean);
	const dirSegments = segments.slice(0, -1);
	const sessionSlugSeg = dirSegments.find((seg) => seg.startsWith("--") && seg.endsWith("--"));

	if (sessionSlugSeg) {
		return (
			sessionSlugSeg === sdkSlug1 ||
			(Boolean(sdkSlugRoot) && sessionSlugSeg === sdkSlugRoot) ||
			sessionSlugSeg === sdkSlug2
		);
	}

	// No slug dir (custom session dir): there is no reliable owner signal in the path; keep it.
	return true;
}

export function writeCachedSessions(cwd: string | undefined | null, sessions: SessionSummary[], engine?: string): void {
	try {
		const safeCwd = cwd ?? readLastCwd();
		const valid = safeCwd ? sessions.filter((s) => isSessionMatchingProject(s, safeCwd)) : sessions;
		const key = sessionsStorageKey(safeCwd, engine);
		localStorage.setItem(key, JSON.stringify(valid.slice(0, 50)));
		if (engine === "all") {
			for (const legacyEng of ["pi", "default"]) {
				localStorage.removeItem(sessionsStorageKey(safeCwd, legacyEng));
			}
		}
	} catch {}
}

export function clearCachedSession(path: string, cwd?: string | null, engine?: string): void {
	try {
		const target = normalizeSessionPathKey(path);
		if (!target) return;
		const pruneKey = (key: string): void => {
			const raw = localStorage.getItem(key);
			if (!raw) return;
			const parsed = JSON.parse(raw);
			if (!Array.isArray(parsed)) return;
			const filtered = parsed.filter((s: SessionSummary) => normalizeSessionPathKey(s?.path) !== target);
			if (filtered.length !== parsed.length) {
				localStorage.setItem(key, JSON.stringify(filtered.slice(0, 50)));
			}
		};
		if (engine && engine !== "all") {
			pruneKey(sessionsStorageKey(cwd ?? readLastCwd(), engine));
			return;
		}
		const targetCwd = cwd ?? readLastCwd();
		const normCwd = targetCwd ? normalizeSessionPathKey(targetCwd) : "";
		const suffix = normCwd ? `:${normCwd}` : "";
		for (let i = 0; i < localStorage.length; i++) {
			const k = localStorage.key(i);
			if (!k || !k.startsWith(RECENT_SESSIONS_PREFIX)) continue;
			if (!suffix || k.endsWith(suffix)) pruneKey(k);
		}
	} catch {}
}

export function clearCachedSessionsForProject(cwd: string): void {
	try {
		const normCwd = normalizeSessionPathKey(cwd);
		if (!normCwd) return;
		const suffix = `:${normCwd}`;
		for (let i = localStorage.length - 1; i >= 0; i--) {
			const k = localStorage.key(i);
			if (k && k.startsWith(RECENT_SESSIONS_PREFIX) && k.endsWith(suffix)) {
				localStorage.removeItem(k);
			}
		}
	} catch {}
}

const RECENT_CONVERSATIONS_KEY = "pi-web-recent-conversations:v1";

export interface CachedConversationsSnapshot {
	conversations: ConversationSummary[];
	elsewhere: ElsewhereRunning[];
	activeConversationId: string;
}

export function readCachedConversations(): CachedConversationsSnapshot {
	try {
		const raw = localStorage.getItem(RECENT_CONVERSATIONS_KEY);
		if (!raw) return { conversations: [], elsewhere: [], activeConversationId: "" };
		const parsed = JSON.parse(raw) as Partial<CachedConversationsSnapshot>;
		return {
			conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
			elsewhere: Array.isArray(parsed.elsewhere) ? parsed.elsewhere : [],
			activeConversationId: typeof parsed.activeConversationId === "string" ? parsed.activeConversationId : "",
		};
	} catch {
		return { conversations: [], elsewhere: [], activeConversationId: "" };
	}
}

export function writeCachedConversations(snapshot: CachedConversationsSnapshot): void {
	try {
		localStorage.setItem(
			RECENT_CONVERSATIONS_KEY,
			JSON.stringify({
				conversations: snapshot.conversations.slice(0, 100),
				elsewhere: snapshot.elsewhere.slice(0, 50),
				activeConversationId: snapshot.activeConversationId,
			}),
		);
	} catch {}
}

export function wsUrl(): string {
	return withToken(appWsUrl());
}
