import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	CliUpgradeError,
	DOWNLOAD_REGISTRIES,
	OFFICIAL_REGISTRY,
	compareVersions,
	normalizeRegistry,
	parseUpgradeArgs,
	registryChain,
	runCliUpgrade,
	tarballUrlFor,
} from "../../bin/lib/cli-upgrade.mjs";
import { makeTestTmpDir } from "../helpers/tmp";

const temporaryDirectories: string[] = [];
afterEach(async () => {
	await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function fixture() {
	const root = await makeTestTmpDir("keel-cli-upgrade");
	temporaryDirectories.push(root);
	const cwd = join(root, "project");
	const downloads = join(root, "downloads");
	const globalRoot = join(root, "global", "node_modules");
	await mkdir(cwd, { recursive: true });
	await mkdir(downloads, { recursive: true });
	await writeFile(join(cwd, "package.json"), JSON.stringify({ name: "example", version: "1.0.0" }));
	return { root, cwd, downloads, globalRoot, packageRoot: join(globalRoot, "keel-agent") };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
type RunCall = { cmd: string; args: string[]; cwd?: string };

const tarball = Buffer.from("verified keel package");
const integrity = `sha512-${createHash("sha512").update(tarball).digest("base64")}`;
const metadata = (version = "0.128.0") => ({
	name: "keel-agent",
	version,
	dist: { tarball: `${OFFICIAL_REGISTRY}keel-agent/-/keel-agent-${version}.tgz`, integrity },
});
const success = (stdout = "") => ({ code: 0, stdout, stderr: "", timedOut: false, aborted: false });

function setupNpm(fixtureValue: Fixture, registry = "https://registry.npmmirror.com/", installedVersion = "0.128.0") {
	const run = vi.fn(async (options: RunCall) => {
		const args = options.args.slice(1);
		if (args[0] === "config") return success(`${registry}\n`);
		if (args[0] === "prefix") return success(`${join(fixtureValue.root, "global")}\n`);
		if (args[0] === "root") return success(`${fixtureValue.globalRoot}\n`);
		if (args[0] === "install") {
			await mkdir(fixtureValue.packageRoot, { recursive: true });
			await writeFile(join(fixtureValue.packageRoot, "package.json"), JSON.stringify(metadata(installedVersion)));
			return success("installed");
		}
		throw new Error(`Unexpected npm arguments: ${args.join(" ")}`);
	});
	return run;
}

function setupFetch({ configuredStatus = 404, target = metadata() } = {}) {
	const fetchImpl = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
		const url = String(input);
		if (url === `${OFFICIAL_REGISTRY}keel-agent/latest` || /registry\.npmjs\.org\/keel-agent\/0\./.test(url)) {
			return new Response(JSON.stringify(target), { status: 200 });
		}
		if (url.startsWith("https://registry.npmmirror.com/")) {
			return new Response("not there", { status: configuredStatus });
		}
		if (url.includes("/keel-agent/-/")) return new Response(tarball, { status: 200 });
		throw new Error(`Unexpected fetch: ${url}`);
	});
	return fetchImpl;
}

function options(
	fixtureValue: Fixture,
	overrides: Partial<{
		execPath: string;
		env: NodeJS.ProcessEnv;
		exists: (path: string) => boolean;
		tmpdir: () => string;
		runProcess: ReturnType<typeof setupNpm>;
		fetchImpl: ReturnType<typeof setupFetch>;
	}> = {},
) {
	return {
		cwd: fixtureValue.cwd,
		currentVersion: "0.127.1",
		log: vi.fn(),
		deps: {
			execPath: process.execPath,
			env: { PATH: process.env.PATH ?? "", npm_execpath: "/node/npm-cli.js" },
			exists: () => true,
			tmpdir: () => fixtureValue.downloads,
			runProcess: setupNpm(fixtureValue),
			fetchImpl: setupFetch(),
			...overrides,
		},
	};
}

describe("CLI upgrade arguments and registry planning", () => {
	it("parses dry-run and an explicit version independently of the global --version flag", () => {
		expect(parseUpgradeArgs(["--dry-run", "--version", "v0.126.0"])).toEqual({
			dryRun: true,
			version: "0.126.0",
			help: false,
		});
		expect(parseUpgradeArgs(["--version=0.127.1", "--help"]).help).toBe(true);
	});

	it.each([["--version"], ["--version", "latest"], ["--version", "../1.0.0"], ["--unknown"], ["extra"]])(
		"rejects invalid arguments %j",
		(...argv) => {
			expect(() => parseUpgradeArgs(argv)).toThrow(CliUpgradeError);
		},
	);

	it("uses the configured registry first, deduplicates mirrors, and always ends with npmjs", () => {
		expect(registryChain("https://registry.npmmirror.com")).toEqual([
			"https://registry.npmmirror.com/",
			DOWNLOAD_REGISTRIES[1],
			DOWNLOAD_REGISTRIES[2],
			OFFICIAL_REGISTRY,
		]);
	});

	it("preserves a mirror registry base path when deriving the tarball URL", () => {
		expect(tarballUrlFor("https://mirrors.cloud.tencent.com/npm/", metadata().dist.tarball)).toBe(
			"https://mirrors.cloud.tencent.com/npm/keel-agent/-/keel-agent-0.128.0.tgz",
		);
	});

	it("rejects credential-bearing registry URLs", () => {
		expect(() => normalizeRegistry("https://user:secret@registry.example/")).toThrow("must not contain credentials");
	});

	it("compares semantic versions including prereleases", () => {
		expect(compareVersions("0.128.0", "0.127.9")).toBe(1);
		expect(compareVersions("0.128.0-rc.1", "0.128.0")).toBe(-1);
		expect(compareVersions("0.128.0-rc.2", "0.128.0-rc.1")).toBe(1);
	});
});

describe("keel upgrade", () => {
	it("refuses a directory without package.json before invoking npm or the network", async () => {
		const value = await fixture();
		await rm(join(value.cwd, "package.json"));
		const opts = options(value);
		await expect(runCliUpgrade(opts)).rejects.toThrow("package.json is missing");
		expect(opts.deps.runProcess).not.toHaveBeenCalled();
		expect(opts.deps.fetchImpl).not.toHaveBeenCalled();
	});

	it("resolves latest from npmjs even when the configured mirror is behind", async () => {
		const value = await fixture();
		const opts = options(value);
		const result = await runCliUpgrade(opts);
		expect(result.version).toBe("0.128.0");
		expect(result.changed).toBe(true);
		expect(opts.deps.fetchImpl.mock.calls[0][0]).toBe(`${OFFICIAL_REGISTRY}keel-agent/latest`);
	});

	it("falls back after HTTP and integrity failures, then installs the verified exact tarball", async () => {
		const value = await fixture();
		const fetchImpl = setupFetch();
		const originalFetch = fetchImpl.getMockImplementation();
		if (!originalFetch) throw new Error("Missing fetch mock");
		fetchImpl.mockImplementation(async (input, init) => {
			const url = String(input);
			if (url.startsWith("https://registry.npmmirror.com/")) return new Response("stale", { status: 404 });
			if (url.startsWith("https://mirrors.cloud.tencent.com/")) return new Response("tampered", { status: 200 });
			return originalFetch(input, init);
		});
		const opts = options(value, { fetchImpl });
		const originalRun = opts.deps.runProcess.getMockImplementation();
		if (!originalRun) throw new Error("Missing npm runner mock");
		let installedBytes: Buffer | undefined;
		opts.deps.runProcess.mockImplementation(async (call) => {
			if (call.args.includes("install")) {
				const path = call.args.at(-1);
				if (path) installedBytes = await readFile(path);
			}
			return originalRun(call);
		});
		const result = await runCliUpgrade(opts);
		if (!("source" in result)) throw new Error("Expected a successful download source");
		expect(result.source).toBe("https://repo.huaweicloud.com/repository/npm/");
		const installCall = opts.deps.runProcess.mock.calls.find(([call]) => call.args.includes("install"));
		if (!installCall) throw new Error("Expected npm install to run");
		const install = installCall[0];
		expect(install.cmd).toBe(process.execPath);
		expect(install.cwd).toBe(value.cwd);
		expect(install.args).toContain("--include=optional");
		expect(install.args).toContain("--ignore-scripts=false");
		expect(install.args).not.toContain("keel-agent@latest");
		expect(installedBytes).toEqual(tarball);
		expect(await readdir(value.downloads)).toEqual([]);
	});

	it("does not download or install during dry-run", async () => {
		const value = await fixture();
		const opts = options(value);
		const result = await runCliUpgrade({ ...opts, dryRun: true });
		expect(result.dryRun).toBe(true);
		expect(opts.deps.fetchImpl).toHaveBeenCalledTimes(1);
		expect(opts.deps.runProcess.mock.calls.map(([call]) => call.args[1])).toEqual(["config", "prefix", "root"]);
		expect(await readdir(value.downloads)).toEqual([]);
	});

	it("fails closed when an explicitly requested version is absent from the official registry", async () => {
		const value = await fixture();
		const fetchImpl = vi.fn(async () => new Response("missing", { status: 404 }));
		const opts = options(value, { fetchImpl });
		await expect(runCliUpgrade({ ...opts, requestedVersion: "0.126.0" })).rejects.toThrow(
			"does not provide keel-agent@0.126.0",
		);
		expect(opts.deps.runProcess.mock.calls.some(([call]) => call.args.includes("install"))).toBe(false);
	});

	it("reports already up to date only after comparing with the official target", async () => {
		const value = await fixture();
		await mkdir(value.packageRoot, { recursive: true });
		await writeFile(join(value.packageRoot, "package.json"), JSON.stringify(metadata()));
		const opts = options(value);
		const result = await runCliUpgrade(opts);
		expect(result.changed).toBe(false);
		expect(opts.deps.fetchImpl).toHaveBeenCalledTimes(1);
		expect(opts.deps.runProcess.mock.calls.some(([call]) => call.args.includes("install"))).toBe(false);
	});

	it("installs an explicitly requested version confirmed by the official registry", async () => {
		const value = await fixture();
		const opts = options(value, {
			fetchImpl: setupFetch({ target: metadata("0.126.0") }),
			runProcess: setupNpm(value, "https://registry.npmmirror.com/", "0.126.0"),
		});
		const result = await runCliUpgrade({ ...opts, requestedVersion: "0.126.0" });
		expect(result.version).toBe("0.126.0");
		expect(opts.deps.fetchImpl.mock.calls[0][0]).toBe(`${OFFICIAL_REGISTRY}keel-agent/0.126.0`);
	});

	it("reports npm installation failures instead of claiming an upgrade", async () => {
		const value = await fixture();
		await mkdir(value.packageRoot, { recursive: true });
		await writeFile(join(value.packageRoot, "package.json"), JSON.stringify(metadata("0.127.1")));
		const opts = options(value);
		const originalRun = opts.deps.runProcess.getMockImplementation();
		if (!originalRun) throw new Error("Missing npm runner mock");
		opts.deps.runProcess.mockImplementation(async (call) => {
			if (call.args.includes("install")) return { ...success(), code: 1, stderr: "EPERM: install denied" };
			return originalRun(call);
		});
		await expect(runCliUpgrade(opts)).rejects.toThrow("npm install failed");
		expect(JSON.parse(await readFile(join(value.packageRoot, "package.json"), "utf8")).version).toBe("0.127.1");
	});

	it("explains overlapping aliases left by the legacy pi-web-ui package", async () => {
		const value = await fixture();
		const opts = options(value);
		const originalRun = opts.deps.runProcess.getMockImplementation();
		if (!originalRun) throw new Error("Missing npm runner mock");
		opts.deps.runProcess.mockImplementation(async (call) => {
			if (call.args.includes("install")) {
				return { ...success(), code: 1, stderr: "EEXIST: file already exists C:/bin/pwu.cmd" };
			}
			return originalRun(call);
		});
		await expect(runCliUpgrade(opts)).rejects.toThrow("npm uninstall -g pi-web-ui");
	});

	it("does not install when every mirror fails integrity verification", async () => {
		const value = await fixture();
		await mkdir(value.packageRoot, { recursive: true });
		await writeFile(join(value.packageRoot, "package.json"), JSON.stringify(metadata("0.127.1")));
		const fetchImpl = setupFetch();
		const originalFetch = fetchImpl.getMockImplementation();
		if (!originalFetch) throw new Error("Missing fetch mock");
		fetchImpl.mockImplementation(async (input, init) => {
			const url = String(input);
			if (url.includes("/keel-agent/-/")) return new Response("tampered", { status: 200 });
			return originalFetch(input, init);
		});
		const opts = options(value, { fetchImpl });
		await expect(runCliUpgrade(opts)).rejects.toThrow("All download sources failed");
		expect(opts.deps.runProcess.mock.calls.some(([call]) => call.args.includes("install"))).toBe(false);
		expect(JSON.parse(await readFile(join(value.packageRoot, "package.json"), "utf8")).version).toBe("0.127.1");
	});

	it("never forwards a credential-bearing configured registry to public mirrors", async () => {
		const value = await fixture();
		const opts = options(value);
		opts.deps.runProcess = setupNpm(value, "https://user:secret@registry.example/");
		const result = await runCliUpgrade(opts);
		expect(result.sources).toEqual(DOWNLOAD_REGISTRIES);
		expect(opts.log.mock.calls.flat().join("\n")).not.toContain("user:secret");
	});
});
