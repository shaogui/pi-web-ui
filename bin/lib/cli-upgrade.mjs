import { createHash, timingSafeEqual } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export const PACKAGE_NAME = "keel-agent";
export const OFFICIAL_REGISTRY = "https://registry.npmjs.org/";
export const DOWNLOAD_REGISTRIES = [
	"https://registry.npmmirror.com/",
	"https://mirrors.cloud.tencent.com/npm/",
	"https://repo.huaweicloud.com/repository/npm/",
	OFFICIAL_REGISTRY,
];
const MAX_METADATA_BYTES = 10 * 1024 * 1024;
const MAX_TARBALL_BYTES = 512 * 1024 * 1024;
const METADATA_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const NPM_TIMEOUT_MS = 10 * 60_000;
const VERSION_PATTERN =
	/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export class CliUpgradeError extends Error {
	constructor(message) {
		super(message);
		this.name = "CliUpgradeError";
	}
}

export function parseUpgradeArgs(argv) {
	let dryRun = false;
	let version = null;
	let help = false;
	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index];
		if (arg === "--help" || arg === "-h") help = true;
		else if (arg === "--dry-run") dryRun = true;
		else if (arg === "--version" || arg.startsWith("--version=")) {
			if (version !== null) throw new CliUpgradeError("Option --version may only be specified once");
			version = arg === "--version" ? argv[++index] : arg.slice("--version=".length);
			if (!version) throw new CliUpgradeError("Option --version requires a version such as 0.127.1");
		} else if (arg.startsWith("-")) {
			throw new CliUpgradeError(`Unknown upgrade option: ${arg}`);
		} else {
			throw new CliUpgradeError(`Unexpected upgrade argument: ${arg}`);
		}
	}
	if (version !== null) {
		version = version.replace(/^v/, "");
		if (!VERSION_PATTERN.test(version)) throw new CliUpgradeError(`Invalid version: ${version}`);
	}
	return { dryRun, version, help };
}

export function normalizeRegistry(value) {
	let url;
	try {
		url = new URL(String(value ?? "").trim());
	} catch {
		throw new CliUpgradeError("npm returned an invalid registry URL");
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") {
		throw new CliUpgradeError("The npm registry must use HTTP or HTTPS");
	}
	if (url.username || url.password || url.search || url.hash) {
		throw new CliUpgradeError("The npm registry URL must not contain credentials, a query, or a fragment");
	}
	return url.href.endsWith("/") ? url.href : `${url.href}/`;
}

export function registryChain(configured) {
	const result = [];
	for (const value of [configured, ...DOWNLOAD_REGISTRIES]) {
		if (!value) continue;
		const registry = normalizeRegistry(value);
		if (!result.includes(registry)) result.push(registry);
	}
	return result;
}

export function tarballUrlFor(registry, officialTarball) {
	const official = new URL(officialTarball);
	if (official.protocol !== "https:" || official.hostname !== "registry.npmjs.org") {
		throw new CliUpgradeError("Official npm metadata contains an untrusted tarball URL");
	}
	return new URL(official.pathname.replace(/^\//, ""), registry).href;
}

export function npmCliCandidates(nodePath = process.execPath, npmExecPath = process.env.npm_execpath) {
	const candidates = [];
	if (npmExecPath?.endsWith(".js")) candidates.push(npmExecPath);
	candidates.push(
		join(dirname(nodePath), "node_modules/npm/bin/npm-cli.js"),
		join(dirname(nodePath), "../lib/node_modules/npm/bin/npm-cli.js"),
	);
	return candidates;
}

export function resolveNpmCli(nodePath, exists, npmExecPath) {
	const path = npmCliCandidates(nodePath, npmExecPath).find((candidate) => exists(candidate));
	if (!path) throw new CliUpgradeError("Cannot find npm beside Node; install Node with npm and retry");
	return path;
}

export async function assertUpgradeDirectory(cwd) {
	let info;
	try {
		info = await stat(join(cwd, "package.json"));
	} catch {
		throw new CliUpgradeError(
			`Refusing to upgrade from ${cwd}: package.json is missing. Run keel upgrade from a project directory.`,
		);
	}
	if (!info.isFile()) throw new CliUpgradeError(`Refusing to upgrade from ${cwd}: package.json is not a file`);
}

export function compareVersions(left, right) {
	const parse = (value) => {
		const match = VERSION_PATTERN.exec(value);
		if (!match) throw new CliUpgradeError(`Invalid semantic version: ${value}`);
		const prerelease = match[4]?.slice(1).split(".") ?? [];
		return { core: match.slice(1, 4).map(Number), prerelease };
	};
	const a = parse(left);
	const b = parse(right);
	for (let index = 0; index < 3; index++) {
		if (a.core[index] !== b.core[index]) return a.core[index] > b.core[index] ? 1 : -1;
	}
	if (a.prerelease.length === 0 || b.prerelease.length === 0) {
		return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length ? -1 : 1;
	}
	for (let index = 0; index < Math.max(a.prerelease.length, b.prerelease.length); index++) {
		const x = a.prerelease[index];
		const y = b.prerelease[index];
		if (x === undefined) return -1;
		if (y === undefined) return 1;
		if (x === y) continue;
		const xNumber = /^\d+$/.test(x);
		const yNumber = /^\d+$/.test(y);
		if (xNumber && yNumber) return Number(x) > Number(y) ? 1 : -1;
		if (xNumber !== yNumber) return xNumber ? -1 : 1;
		return x > y ? 1 : -1;
	}
	return 0;
}

async function fetchMetadata(requestedVersion, fetchImpl, timeoutMs) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const suffix = requestedVersion ? encodeURIComponent(requestedVersion) : "latest";
		const url = `${OFFICIAL_REGISTRY}${PACKAGE_NAME}/${suffix}`;
		const response = await fetchImpl(url, {
			signal: controller.signal,
			redirect: "error",
			headers: { accept: "application/json", "user-agent": "keel-cli-upgrade/1" },
		});
		if (!response.ok) {
			throw new CliUpgradeError(
				requestedVersion
					? `Official npm registry does not provide ${PACKAGE_NAME}@${requestedVersion} (HTTP ${response.status})`
					: `Official npm registry lookup failed (HTTP ${response.status})`,
			);
		}
		const raw = await response.text();
		if (Buffer.byteLength(raw) > MAX_METADATA_BYTES) throw new CliUpgradeError("Official npm metadata is too large");
		const metadata = JSON.parse(raw);
		if (metadata?.name !== PACKAGE_NAME || !VERSION_PATTERN.test(metadata?.version ?? "")) {
			throw new CliUpgradeError("Official npm metadata has an invalid package identity or version");
		}
		if (requestedVersion && metadata.version !== requestedVersion) {
			throw new CliUpgradeError(`Official npm registry returned ${metadata.version}, not ${requestedVersion}`);
		}
		if (typeof metadata.dist?.tarball !== "string" || typeof metadata.dist?.integrity !== "string") {
			throw new CliUpgradeError("Official npm metadata is missing tarball integrity information");
		}
		tarballUrlFor(OFFICIAL_REGISTRY, metadata.dist.tarball);
		return { version: metadata.version, tarball: metadata.dist.tarball, integrity: metadata.dist.integrity, url };
	} catch (error) {
		if (error instanceof CliUpgradeError) throw error;
		throw new CliUpgradeError(`Cannot resolve the version from the official npm registry: ${error.message}`);
	} finally {
		clearTimeout(timer);
	}
}

function integrityAlgorithm(integrity) {
	const priority = ["sha512", "sha384", "sha256"];
	const algorithms = new Set(
		integrity
			.split(/\s+/)
			.map((token) => token.split("-")[0])
			.filter((algorithm) => priority.includes(algorithm)),
	);
	const algorithm = priority.find((candidate) => algorithms.has(candidate));
	if (!algorithm) throw new CliUpgradeError("Official npm metadata uses an unsupported integrity algorithm");
	return algorithm;
}

async function downloadVerifiedTarball({ url, integrity, directory, fetchImpl, timeoutMs, maxBytes }) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const file = join(directory, `${PACKAGE_NAME}.tgz`);
	let size = 0;
	try {
		const response = await fetchImpl(url, {
			signal: controller.signal,
			headers: { accept: "application/octet-stream", "user-agent": "keel-cli-upgrade/1" },
		});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const declaredSize = Number(response.headers.get("content-length"));
		if (Number.isFinite(declaredSize) && declaredSize > maxBytes) throw new Error("package exceeds the size limit");
		if (!response.body) throw new Error("empty response body");
		const algorithm = integrityAlgorithm(integrity);
		const expected = integrity
			.split(/\s+/)
			.find((token) => token.startsWith(`${algorithm}-`))
			.slice(algorithm.length + 1);
		const hash = createHash(algorithm);
		const guard = new Transform({
			transform(chunk, _encoding, callback) {
				size += chunk.length;
				if (size > maxBytes) {
					callback(new Error("package exceeds the size limit"));
					return;
				}
				hash.update(chunk);
				callback(null, chunk);
			},
		});
		await pipeline(Readable.fromWeb(response.body), guard, createWriteStream(file, { flags: "wx", mode: 0o600 }));
		const actual = hash.digest("base64");
		const expectedBuffer = Buffer.from(expected, "base64");
		const actualBuffer = Buffer.from(actual, "base64");
		if (expectedBuffer.length === 0 || !timingSafeEqual(expectedBuffer, actualBuffer)) {
			throw new Error("integrity verification failed");
		}
		return file;
	} finally {
		clearTimeout(timer);
	}
}

async function defaultRunProcess(options) {
	const { runProcess } = await import("../../dist/server/run-process.js");
	return runProcess(options);
}

function isLegacyBinConflict(result) {
	const output = `${result.stdout}\n${result.stderr}`;
	return /\bEEXIST\b/.test(output) && /(?:^|[\\/ ])(?:pi-web-ui|piwebui|pwu)(?:\.cmd|\.ps1)?(?:\s|$)/m.test(output);
}

function commandError(label, result) {
	const detail = result.spawnError || result.stderr.trim() || result.stdout.trim() || "no output";
	return new CliUpgradeError(`${label} failed: ${detail.split(/\r?\n/).slice(-4).join("\n")}`);
}

async function npmValue(runProcessImpl, npmCli, args, cwd, execPath, env) {
	const result = await runProcessImpl({
		cmd: execPath,
		args: [npmCli, ...args],
		cwd,
		env,
		timeoutMs: 30_000,
		maxBytes: 1024 * 1024,
	});
	if (result.code !== 0 || result.spawnError || result.timedOut) throw commandError(`npm ${args.join(" ")}`, result);
	return result.stdout.trim();
}

async function readInstalledPackage(packageRoot) {
	try {
		const metadata = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8"));
		return metadata?.name === PACKAGE_NAME && VERSION_PATTERN.test(metadata?.version ?? "") ? metadata : null;
	} catch {
		return null;
	}
}

export async function runCliUpgrade(options = {}) {
	const {
		cwd = process.cwd(),
		currentVersion = null,
		deps = {},
		dryRun = false,
		log = (message) => console.log(message),
		requestedVersion = null,
	} = options;
	const fetchImpl = deps.fetchImpl ?? fetch;
	const runProcessImpl = deps.runProcess ?? defaultRunProcess;
	const execPath = deps.execPath ?? process.execPath;
	const env = { ...(deps.env ?? process.env) };
	const nodeDir = dirname(execPath);
	env.PATH = `${nodeDir}${delimiter}${env.PATH ?? env.Path ?? ""}`;
	const exists = deps.exists ?? existsSync;
	const temporaryRoot = deps.tmpdir ?? tmpdir;
	const timeoutMs = deps.timeoutMs ?? METADATA_TIMEOUT_MS;

	await assertUpgradeDirectory(cwd);
	const npmCli = resolveNpmCli(execPath, exists, env.npm_execpath);
	let configuredRegistry = null;
	try {
		configuredRegistry = normalizeRegistry(
			await npmValue(runProcessImpl, npmCli, ["config", "get", "registry"], cwd, execPath, env),
		);
	} catch (error) {
		log(`Warning: ${error.message}; falling back to the official registry for downloads.`);
	}
	const prefix = await npmValue(runProcessImpl, npmCli, ["prefix", "-g"], cwd, execPath, env);
	const globalRoot = await npmValue(runProcessImpl, npmCli, ["root", "-g"], cwd, execPath, env);
	if (!isAbsolute(prefix) || !isAbsolute(globalRoot))
		throw new CliUpgradeError("npm returned a non-absolute global path");
	const packageRoot = join(globalRoot, PACKAGE_NAME);
	const installed = await readInstalledPackage(packageRoot);
	const effectiveCurrent = installed?.version ?? currentVersion;
	const metadata = await fetchMetadata(requestedVersion, fetchImpl, timeoutMs);
	const sources = registryChain(configuredRegistry);
	const command = `npm install --global --prefix ${JSON.stringify(prefix)} ${PACKAGE_NAME}@${metadata.version}`;

	log(`Current version: ${effectiveCurrent ?? "not installed globally"}`);
	log(`Official target:   ${metadata.version} (${metadata.url})`);
	log(`Global prefix:     ${prefix}`);
	log("Download sources:");
	for (const source of sources) log(`  ${source}`);
	log(`Install command:   ${command} <official-integrity-verified.tgz>`);
	if (dryRun) {
		log("Dry run: no package was downloaded or installed.");
		return {
			dryRun: true,
			changed: false,
			currentVersion: effectiveCurrent,
			...metadata,
			sources,
			prefix,
			packageRoot,
		};
	}
	if (installed?.version === metadata.version) {
		log(`Already up to date: ${PACKAGE_NAME}@${metadata.version}.`);
		return {
			dryRun: false,
			changed: false,
			currentVersion: effectiveCurrent,
			...metadata,
			sources,
			prefix,
			packageRoot,
		};
	}
	if (effectiveCurrent && compareVersions(metadata.version, effectiveCurrent) < 0) {
		log(`Warning: the requested version ${metadata.version} is older than ${effectiveCurrent}.`);
	}

	const temporaryDirectories = [];
	try {
		for (const source of sources) {
			const directory = await mkdtemp(join(temporaryRoot(), "keel-upgrade-"));
			temporaryDirectories.push(directory);
			const url = tarballUrlFor(source, metadata.tarball);
			log(`Downloading from ${source} ...`);
			let tarball;
			try {
				tarball = await downloadVerifiedTarball({
					url,
					integrity: metadata.integrity,
					directory,
					fetchImpl,
					timeoutMs: deps.downloadTimeoutMs ?? DOWNLOAD_TIMEOUT_MS,
					maxBytes: deps.maxTarballBytes ?? MAX_TARBALL_BYTES,
				});
			} catch (error) {
				log(`  unavailable: ${error.message}`);
				continue;
			}
			log("Integrity verified. Installing ...");
			const result = await runProcessImpl({
				cmd: execPath,
				args: [
					npmCli,
					"install",
					"--global",
					"--prefix",
					prefix,
					"--registry",
					source,
					"--no-audit",
					"--no-fund",
					"--package-lock=false",
					"--include=optional",
					"--ignore-scripts=false",
					"--allow-scripts=node-pty",
					tarball,
				],
				cwd,
				env,
				timeoutMs: deps.npmTimeoutMs ?? NPM_TIMEOUT_MS,
				maxBytes: 4 * 1024 * 1024,
				onLine: (line) => log(line),
				onStderrLine: (line) => log(line),
			});
			if (result.code !== 0 || result.spawnError || result.timedOut || result.unstopped) {
				if (isLegacyBinConflict(result)) {
					throw new CliUpgradeError(
						"The legacy pi-web-ui package still owns overlapping command aliases. " +
							"Run npm uninstall -g pi-web-ui, then retry keel upgrade. Your keel data directory is not removed.",
					);
				}
				throw commandError("npm install", result);
			}
			const verified = await readInstalledPackage(packageRoot);
			if (verified?.version !== metadata.version) {
				throw new CliUpgradeError(
					`Installed package verification failed: expected ${PACKAGE_NAME}@${metadata.version}`,
				);
			}
			log(`Upgraded ${PACKAGE_NAME} to ${metadata.version}. Run keel restart to restart a running instance.`);
			return {
				dryRun: false,
				changed: true,
				currentVersion: effectiveCurrent,
				...metadata,
				sources,
				prefix,
				packageRoot,
				source,
			};
		}
	} finally {
		await Promise.all(temporaryDirectories.map((directory) => rm(directory, { recursive: true, force: true })));
	}
	throw new CliUpgradeError("All download sources failed; the existing installation was not replaced");
}
