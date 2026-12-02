export const MACHINE_ROOT = "@root";

export const browseQuery = (p: string) => (p.endsWith("/") ? p : p + "/");

export function joinProjectPath(parent: string, name: string): string {
	const trimmedName = name.trim();
	const normParent = parent.replace(/\\/g, "/");
	if (normParent.endsWith("/")) {
		return normParent + trimmedName;
	}
	if (/^[A-Za-z]:$/.test(normParent)) {
		return normParent + "/" + trimmedName;
	}
	return normParent + "/" + trimmedName;
}

export function isValidProjectName(name: string): boolean {
	const trimmed = name.trim();
	if (!trimmed) return false;
	if (trimmed === "." || trimmed === "..") return false;
	if (trimmed.includes("/") || trimmed.includes("\\")) return false;
	return true;
}

export const parentOf = (p: string): string | null => {
	const s = p.endsWith("/") && p !== "/" ? p.slice(0, -1) : p;
	if (s === MACHINE_ROOT || s === "/") return null;
	const i = s.lastIndexOf("/");
	if (i < 0) {
		return /^[A-Za-z]:$/.test(s) ? MACHINE_ROOT : null;
	}
	if (i === 0) return "/";
	const parent = s.slice(0, i);
	return /^[A-Za-z]:$/.test(parent) ? parent + "/" : parent;
};

export const PROJECT_PICKER_TAB_KEY = "pi-web-ui:project-picker-tab";

export function readStoredProjectPickerTab(): "local" | "remote" | null {
	try {
		const v = localStorage.getItem(PROJECT_PICKER_TAB_KEY);
		return v === "local" || v === "remote" ? v : null;
	} catch {
		return null;
	}
}
