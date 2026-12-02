export const MACHINE_ROOT = "@root";

export function parentWireOf(p: string): string {
	const w = p.endsWith("/") && p !== "/" ? p.slice(0, -1) : p;
	const i = w.lastIndexOf("/");
	if (i < 0) return "";
	if (i === 0) return "/";
	return w.slice(0, i);
}

export function isProtectedRoot(p: string): boolean {
	return p === MACHINE_ROOT || p === "/" || /^[A-Za-z]:$/.test(p);
}

export function isAbsoluteWire(p: string): boolean {
	return p.startsWith("/") || /^[A-Za-z]:([/]|$)/.test(p);
}
