export const OFFICIAL_PLUGINS_REPO_URL = "https://github.com/xing-shuyin/pi-web-ui-plugins";
export const OFFICIAL_PLUGIN_CATALOG_URL = "https://xing-shuyin.github.io/pi-web-ui-plugins/catalog.json";

export function pluginOfficialUrl(entry?: { homepage?: string; source?: string } | null): string | null {
	if (entry?.homepage && /^https?:\/\//i.test(entry.homepage)) {
		return entry.homepage;
	}
	const src = entry?.source?.trim();
	if (!src) return null;
	if (/^https?:\/\//i.test(src)) return src;
	if (src.startsWith("git@github.com:")) {
		return `https://github.com/${src.slice("git@github.com:".length).replace(/\.git$/, "")}`;
	}
	const parts = src.split("/");
	if (parts.length === 2 && !parts[0].includes(":") && !parts[1].includes(":")) {
		return `https://github.com/${parts[0]}/${parts[1]}`;
	}
	if (parts.length > 2 && !src.includes(":")) {
		return `https://github.com/${parts[0]}/${parts[1]}/tree/main/${parts.slice(2).join("/")}`;
	}
	return null;
}
