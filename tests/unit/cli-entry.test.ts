import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(new URL("../../bin/keel.mjs", import.meta.url), "utf8");
const root = fileURLToPath(new URL("../../", import.meta.url));

function functionSource(name: string): string {
	const start = source.indexOf(`function ${name}(`);
	const end = source.indexOf("\n}", start);
	if (start < 0 || end < 0) throw new Error(`Missing CLI function: ${name}`);
	return source.slice(start, end + 2);
}

function harness(argv: string[]) {
	const startForeground = vi.fn();
	const serverCmd = vi.fn();
	const upgradeCmd = vi.fn();
	const log = vi.fn();
	const main = runInNewContext(
		`${functionSource("parseFlags")}\n${functionSource("resolveStartOptions")}\nasync ${functionSource("main")}\nmain`,
		{
			process: { argv: ["node", "pwu", ...argv], cwd: () => "/repo" },
			checkNodeVersion: vi.fn(),
			startForeground,
			serverCmd,
			upgradeCmd,
			resolve: (...parts: string[]) => resolve(root, ...parts),
			statSync,
			ZH: false,
			HELP: "CLI help",
			pkg: { version: "test-version" },
			console: { log },
			fail: (message: string) => {
				throw new Error(message);
			},
		},
	) as () => Promise<void>;
	return { main, startForeground, serverCmd, upgradeCmd, log };
}

describe("CLI entry", () => {
	it("publishes all command aliases through the same entry point", () => {
		const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
		const lock = JSON.parse(readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8"));
		for (const alias of ["keel", "pwu", "piwebui", "pi-web-ui"]) {
			expect(pkg.bin[alias]).toBe("bin/keel.mjs");
			expect(lock.packages[""].bin[alias]).toBe(pkg.bin[alias]);
		}
	});

	it.each([".", "./bin", "./server/device-center", root])("starts in directory %s", async (directory) => {
		const { main, startForeground } = harness([directory]);
		await main();
		expect(startForeground).toHaveBeenCalledWith(expect.objectContaining({ cwd: resolve(root, directory) }));
	});

	it.each([
		[".", "--port", "9000", "--no-browser"],
		["--port=9000", "--no-browser", "."],
	])("accepts options with a directory: %j", async (...argv) => {
		const { main, startForeground } = harness(argv);
		await main();
		expect(startForeground).toHaveBeenCalledWith(
			expect.objectContaining({ cwd: resolve(root), port: "9000", noBrowser: true }),
		);
	});

	it.each(["./package.json", "./nonexistent-cli-test-directory"])("rejects non-directory %s", async (directory) => {
		const { main, startForeground } = harness([directory]);
		await expect(main()).rejects.toThrow("Directory does not exist or is inaccessible");
		expect(startForeground).not.toHaveBeenCalled();
	});

	it("explains a mistyped bare command instead of treating it as a directory", async () => {
		const { main, startForeground } = harness(["stpo"]);
		const result = main();
		await expect(result).rejects.toThrow("Unknown command: stpo");
		await expect(result).rejects.toThrow("./stpo");
		expect(startForeground).not.toHaveBeenCalled();
	});

	it("rejects multiple directory arguments", async () => {
		const { main, startForeground } = harness([".", "./bin"]);
		await expect(main()).rejects.toThrow("Unknown command");
		expect(startForeground).not.toHaveBeenCalled();
	});

	it("rejects combining a directory with --cwd", async () => {
		const { main, startForeground } = harness([".", "--cwd", "./bin"]);
		await expect(main()).rejects.toThrow("Cannot combine");
		expect(startForeground).not.toHaveBeenCalled();
	});

	it("preserves launching without arguments", async () => {
		const { main, startForeground } = harness([]);
		await main();
		// 无目录参数 = 「就在当前目录跑」：服务端只认 --cwd / 上次打开的项目
		expect(startForeground).toHaveBeenCalledWith({ cwd: "/repo" });
	});

	it("preserves --cwd", async () => {
		const { main, startForeground } = harness(["--cwd", "./bin"]);
		await main();
		expect(startForeground).toHaveBeenCalledWith(expect.objectContaining({ cwd: "./bin" }));
	});

	it("dispatches existing subcommands", async () => {
		const { main, startForeground, serverCmd } = harness(["server", "status"]);
		await main();
		expect(serverCmd).toHaveBeenCalledWith(["status"]);
		expect(startForeground).not.toHaveBeenCalled();
	});

	it.each([
		["start", "."],
		["start", "--cwd", "./bin"],
		["start", "--port", "9000", "."],
	])("dispatches foreground start: %j", async (...argv) => {
		const { main, startForeground, serverCmd } = harness(argv);
		await main();
		expect(startForeground).toHaveBeenCalledOnce();
		expect(serverCmd).not.toHaveBeenCalled();
	});

	it.each(["stop", "restart", "status"])("keeps %s as a service alias", async (action) => {
		const { main, startForeground, serverCmd } = harness([action, "--port", "9000"]);
		await main();
		expect(serverCmd).toHaveBeenCalledWith([action, "--port", "9000"]);
		expect(startForeground).not.toHaveBeenCalled();
	});

	it.each(["upgrade", "update"])("dispatches %s without parsing --version globally", async (command) => {
		const { main, startForeground, upgradeCmd, log } = harness([command, "--version", "0.126.0", "--dry-run"]);
		await main();
		expect(upgradeCmd).toHaveBeenCalledWith(["--version", "0.126.0", "--dry-run"]);
		expect(startForeground).not.toHaveBeenCalled();
		expect(log).not.toHaveBeenCalled();
	});

	it("prints the canonical command name with the local version", async () => {
		const { main, log } = harness(["--version"]);
		await main();
		expect(log).toHaveBeenCalledWith("keel test-version");
	});

	it.each([["--help"], [".", "--help"]])("shows help without launching: %j", async (...argv) => {
		const { main, startForeground, log } = harness(argv);
		await main();
		expect(log).toHaveBeenCalledWith("CLI help");
		expect(startForeground).not.toHaveBeenCalled();
	});
});
