import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** 递归展开 styles.css 及其 @import 子样式，供需要检索完整基线样式的单元测试使用。 */
export function readStylesCss(entryPath: string): string {
	const raw = readFileSync(entryPath, "utf8");
	const dir = dirname(entryPath);
	return raw.replace(/^\s*@import\s+["']([^"']+)["'](?:\s+layer\(([^)]+)\))?;\s*$/gm, (_m, rel, layerName) => {
		const childPath = resolve(dir, rel);
		const child = readStylesCss(childPath);
		return layerName ? `@layer ${layerName} {\n${child}\n}` : child;
	});
}
