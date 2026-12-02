import type { ProjectSummary } from "../../types";
import { normalizeSessionPathKey } from "./session-cache";

const RECENT_PROJECTS_KEY = "pi-web-recent-projects";
const REMOVED_PROJECTS_KEY = "pi-web-removed-projects";
const pendingRemovalProjectKeys = new Set<string>();

export function readRemovedProjectKeys(): Set<string> {
	try {
		const raw = localStorage.getItem(REMOVED_PROJECTS_KEY);
		if (!raw) return new Set();
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === "string")) : new Set();
	} catch {
		return new Set();
	}
}

function writeRemovedProjectKeys(keys: Set<string>): void {
	try {
		if (keys.size === 0) localStorage.removeItem(REMOVED_PROJECTS_KEY);
		else localStorage.setItem(REMOVED_PROJECTS_KEY, JSON.stringify([...keys].slice(-50)));
	} catch {}
}

export function markProjectRemoved(path: string): void {
	const key = normalizeSessionPathKey(path);
	if (!key) return;
	pendingRemovalProjectKeys.add(key);
	const keys = readRemovedProjectKeys();
	keys.add(key);
	writeRemovedProjectKeys(keys);
}

export function unmarkProjectRemoved(path: string): void {
	const key = normalizeSessionPathKey(path);
	if (!key) return;
	pendingRemovalProjectKeys.delete(key);
	const keys = readRemovedProjectKeys();
	if (keys.delete(key)) writeRemovedProjectKeys(keys);
}

export function isProjectPendingRemoval(path: string): boolean {
	const key = normalizeSessionPathKey(path);
	return Boolean(key && pendingRemovalProjectKeys.has(key));
}

export function reconcileRemovedProjects(projects: readonly ProjectSummary[]): void {
	const present = new Set(projects.map((p) => normalizeSessionPathKey(p.path)).filter(Boolean));
	for (const key of pendingRemovalProjectKeys) {
		if (!present.has(key)) pendingRemovalProjectKeys.delete(key);
	}
	const keys = readRemovedProjectKeys();
	let changed = false;
	for (const key of present) {
		if (!pendingRemovalProjectKeys.has(key) && keys.delete(key)) changed = true;
	}
	if (changed) writeRemovedProjectKeys(keys);
}

export function readCachedProjects(): ProjectSummary[] {
	try {
		const raw = localStorage.getItem(RECENT_PROJECTS_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}

export function writeCachedProjects(projects: ProjectSummary[]): void {
	try {
		localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(projects.slice(0, 20)));
	} catch {}
}

export function clearCachedProject(path: string): void {
	try {
		const current = readCachedProjects();
		const norm = (s: string) =>
			s
				.trim()
				.replace(/[\\/]+$/, "")
				.toLowerCase();
		const target = norm(path);
		const filtered = current.filter((p) => norm(p.path) !== target);
		writeCachedProjects(filtered);
	} catch {}
}
