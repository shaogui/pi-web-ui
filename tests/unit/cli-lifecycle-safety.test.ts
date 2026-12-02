import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("../../bin/keel.mjs", import.meta.url), "utf8");

function functionSource(name: string) {
	const start = source.indexOf(`function ${name}(`);
	const end = source.indexOf("\n}", start);
	if (start < 0 || end < 0) throw new Error(`Missing CLI function: ${name}`);
	return source.slice(start, end + 2);
}

function processCheck({
	image = "node.exe",
	commandLine = "node C:/keel/dist/server/index.js",
	name,
}: { image?: string; commandLine?: string; name?: string } = {}) {
	return runInNewContext(`${functionSource("isWinServiceProcess")}\nisWinServiceProcess(42, name)`, {
		name,
		SERVER_ENTRY: "C:/keel/dist/server/index.js",
		SDK_HOOK: "C:/keel/dist/server/resolve-global-sdk.js",
		WIN_SERVICE_IMAGE_RE: /^(powershell|pwsh|node)\.exe$/i,
		winPidImageName: () => image,
		winPidCommandLine: () => commandLine,
		winPs1Path: (value: string) => `C:/Users/test/AppData/Roaming/pi-web-ui/${value}.ps1`,
	}) as boolean;
}

describe("CLI lifecycle safety", () => {
	it("accepts a Windows process only when its command line belongs to this installation", () => {
		expect(processCheck()).toBe(true);
		expect(processCheck({ commandLine: "node C:/other/server.js" })).toBe(false);
		expect(
			processCheck({ commandLine: "node --import C:/keel/dist/server/resolve-global-sdk.js C:/other/server.js" }),
		).toBe(false);
		expect(processCheck({ commandLine: "" })).toBe(false);
		expect(processCheck({ image: "python.exe" })).toBe(false);
	});

	it("recognizes the watchdog script for the selected service name", () => {
		expect(
			processCheck({
				image: "powershell.exe",
				commandLine: "powershell -File C:/Users/test/AppData/Roaming/pi-web-ui/custom.ps1",
				name: "custom",
			}),
		).toBe(true);
		expect(
			processCheck({
				image: "powershell.exe",
				commandLine: "powershell -File C:/Users/test/AppData/Roaming/pi-web-ui/custom.ps1",
				name: "other",
			}),
		).toBe(false);
	});

	it.each(["abc", "0", "65536", "12.5"])("rejects invalid lifecycle port %s", (port) => {
		const fail = vi.fn((message: string) => {
			throw new Error(message);
		});
		expect(() =>
			runInNewContext(`${functionSource("resolvedServicePort")}\nresolvedServicePort({ port })`, {
				port,
				process: { env: {} },
				readInstalledServiceEnv: () => ({}),
				fail,
				ZH: false,
			}),
		).toThrow("Invalid port");
	});

	it("stops stray watchdogs before the port fallback so they cannot respawn the server", () => {
		const body = functionSource("stopWinInstance");
		expect(body.indexOf("stopStrayWindowsWatchdogs(name)")).toBeLessThan(body.indexOf("winListeningPidsOnPort(port)"));
		expect(body).toContain("killWinServicePid(lpid)");
	});
});
