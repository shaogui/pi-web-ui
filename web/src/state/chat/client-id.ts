import { randomUuid } from "../../uuid";

const CLIENT_ID_KEY = "pi-web-client-id";
const WINDOW_NAME_PREFIX = "pi-web-client-id:";
const WINDOW_NAME_PI_CID = "__PI_CID__:";

const UNKNOWN_SERVER_LOG_INTERVAL_MS = 60_000;
const unknownServerCounts = new Map<string, number>();
const unknownServerLastLogged = new Map<string, number>();

/**
 * 未处理的服务端消息类型（拼错字段 / 对端新增类型）：每个类型最多每 60s 一条 debug，
 * 不静默丢弃，也不刷屏（issue #980）。
 */
export function logUnknownServerMessage(type: string, now: number = Date.now()): void {
	const count = (unknownServerCounts.get(type) ?? 0) + 1;
	unknownServerCounts.set(type, count);
	const last = unknownServerLastLogged.get(type) ?? Number.NEGATIVE_INFINITY;
	if (now - last < UNKNOWN_SERVER_LOG_INTERVAL_MS) return;
	unknownServerLastLogged.set(type, now);
	console.debug(`[ws] 未处理的服务端消息类型「${type}」（累计 ${count} 条）`);
}

let cachedClientId: string | null = null;

function readStoredClientId(): string | null {
	try {
		if (typeof window !== "undefined") {
			const desktopId = (window as { piDesktop?: { agentClientId?: unknown } }).piDesktop?.agentClientId;
			if (typeof desktopId === "string" && desktopId.trim()) {
				return desktopId.trim();
			}
		}
	} catch {}

	try {
		if (typeof window !== "undefined" && typeof window.name === "string" && window.name) {
			const name = window.name;
			if (name.startsWith(WINDOW_NAME_PREFIX)) {
				const id = name.slice(WINDOW_NAME_PREFIX.length).trim();
				if (id) return id;
			}
			const idx = name.indexOf(WINDOW_NAME_PI_CID);
			if (idx !== -1) {
				const id = name.slice(idx + WINDOW_NAME_PI_CID.length).trim();
				if (id) return id;
			}
		}
	} catch {}

	try {
		if (typeof sessionStorage !== "undefined") {
			const id = sessionStorage.getItem(CLIENT_ID_KEY);
			if (id) return id;
		}
	} catch {}

	return null;
}

function persistClientId(id: string): void {
	try {
		if (typeof window !== "undefined") {
			const current = typeof window.name === "string" ? window.name : "";
			if (!current || current.startsWith(WINDOW_NAME_PREFIX)) {
				window.name = `${WINDOW_NAME_PREFIX}${id}`;
			} else {
				const idx = current.indexOf(WINDOW_NAME_PI_CID);
				const base = idx !== -1 ? current.slice(0, idx) : current;
				window.name = `${base}${WINDOW_NAME_PI_CID}${id}`;
			}
		}
	} catch {}

	try {
		if (typeof sessionStorage !== "undefined") {
			sessionStorage.setItem(CLIENT_ID_KEY, id);
		}
	} catch {}
}

export function getClientId(): string {
	if (cachedClientId) return cachedClientId;
	let id = readStoredClientId();
	if (!id) {
		id = randomUuid();
	}
	persistClientId(id);
	cachedClientId = id;
	return id;
}

export function _resetClientIdCacheForTest(): void {
	cachedClientId = null;
}

const LAST_CWD_KEY = "pi-web-last-cwd";

export function readLastCwd(): string | null {
	try {
		return localStorage.getItem(LAST_CWD_KEY);
	} catch {
		return null;
	}
}

export function writeLastCwd(cwd: string): void {
	try {
		localStorage.setItem(LAST_CWD_KEY, cwd);
	} catch {}
}

export function clearLastCwdIfMatches(path: string): void {
	try {
		const current = localStorage.getItem(LAST_CWD_KEY);
		if (!current) return;
		const norm = (s: string) =>
			s
				.trim()
				.replace(/[\\/]+$/, "")
				.toLowerCase();
		if (current === path || norm(current) === norm(path)) {
			localStorage.removeItem(LAST_CWD_KEY);
		}
	} catch {}
}
