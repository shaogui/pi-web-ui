export interface TerminalTabIdentity {
	id: string;
	ownerKind?: string;
	conversationId?: string;
}

export function terminalTabKey(tab: TerminalTabIdentity): string {
	return JSON.stringify([
		tab.ownerKind ?? "client",
		tab.ownerKind === "conversation" ? (tab.conversationId ?? "") : "",
		tab.id,
	]);
}

export function normalizeTerminalTabOrder(order: readonly unknown[], tabs: readonly { key: string }[]): string[] {
	const keys = tabs.map((tab) => tab.key);
	const available = new Set(keys);
	const normalized: string[] = [];
	const seen = new Set<string>();
	for (const key of order) {
		if (typeof key !== "string" || !available.has(key) || seen.has(key)) continue;
		seen.add(key);
		normalized.push(key);
	}
	for (const key of keys) {
		if (seen.has(key)) continue;
		seen.add(key);
		normalized.push(key);
	}
	return normalized;
}

export function orderTerminalTabs<T extends { key: string }>(tabs: readonly T[], order: readonly unknown[]): T[] {
	const byKey = new Map(tabs.map((tab) => [tab.key, tab]));
	return normalizeTerminalTabOrder(order, tabs)
		.map((key) => byKey.get(key))
		.filter((tab): tab is T => tab !== undefined);
}

export function groupTerminalTabs<T extends { agentBash?: boolean }>(tabs: readonly T[]): T[] {
	return [...tabs.filter((tab) => !tab.agentBash), ...tabs.filter((tab) => tab.agentBash)];
}

export function moveTerminalTab(order: readonly string[], from: string, to: string, after = false): string[] {
	const next = [...order];
	const fromIndex = next.indexOf(from);
	const toIndex = next.indexOf(to);
	if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return next;
	next.splice(fromIndex, 1);
	const insertAt = next.indexOf(to) + (after ? 1 : 0);
	next.splice(insertAt, 0, from);
	return next;
}

export function cycleTerminalTab(
	order: readonly string[],
	active: string | undefined,
	direction: "previous" | "next",
): string | undefined {
	if (order.length === 0) return undefined;
	const index = active ? order.indexOf(active) : -1;
	if (index < 0) return direction === "next" ? order[0] : order[order.length - 1];
	return order[(index + (direction === "next" ? 1 : -1) + order.length) % order.length];
}
