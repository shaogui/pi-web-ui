// scripts/release-sums.mjs
// 给某个 Release 补 `SHA256SUMS.txt`：tag 驱动的 CI 只挂二进制资产（桌面三平台 / 扩展 / APK），
// 不出校验和，而 `npm run release:check` 要求它齐全。这里把「已有资产 → 下载 → 算 sha256 → 上传」
// 做成一件事，可反复跑（`--clobber`），source of truth 是 GitHub Release 上那份资产本身。
//
// 用法：
//   node scripts/release-sums.mjs vX.Y.Z      # 指定 tag
//   node scripts/release-sums.mjs             # 缺省 = package.json 的当前版本
//   node scripts/release-sums.mjs --dry-run   # 只打印会写出什么，不上传
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { capture, runCollect } from "./lib/npm-cli.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2).filter((arg) => arg !== "--");
const dryRun = args.includes("--dry-run");
const version = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).version;
const tag = args.find((arg) => !arg.startsWith("--")) ?? `v${version}`;
const SUMS = "SHA256SUMS.txt";

function fail(message) {
	console.error(`\n✗ ${message}`);
	process.exitCode = 1;
	throw new Error(message);
}

const gh = (argv) => ({ command: "gh", argv, shell: false, cwd: repoRoot });

const listed = await capture(gh(["release", "view", tag, "--json", "assets", "--jq", ".assets[].name"]));
if (!listed) fail(`Release ${tag} 不存在，或者里面还没有资产`);
const names = listed
	.split("\n")
	.map((name) => name.trim())
	.filter((name) => name.length > 0 && name !== SUMS);
if (names.length === 0) fail(`Release ${tag} 里没有可算校验和的资产`);

const dir = mkdtempSync(join(tmpdir(), "keel-sums-"));
// 这台机器到 GitHub CDN 的线路会偶发 EOF：每个资产重试三次再判失败。
for (const name of names) {
	let last = "";
	for (let attempt = 1; attempt <= 3; attempt += 1) {
		const download = await runCollect(gh(["release", "download", tag, "--pattern", name, "--dir", dir, "--clobber"]), {
			echo: false,
		});
		if (download.code === 0) {
			last = "";
			break;
		}
		last = download.out.trim();
		if (attempt < 3) await new Promise((done) => setTimeout(done, 1_500 * attempt));
	}
	if (last) fail(`下载 ${name} 失败：${last.slice(0, 300)}`);
	console.log(`  ↓ ${name}`);
}
const lines = names.map(
	(name) =>
		`${createHash("sha256")
			.update(readFileSync(join(dir, name)))
			.digest("hex")}  ${basename(name)}`,
);
const sumsPath = join(dir, SUMS);
writeFileSync(sumsPath, `${lines.join("\n")}\n`);
console.log(`==> ${tag}：${names.length} 个资产`);
for (const line of lines) console.log(`  ${line}`);

if (dryRun) {
	console.log(`\n(--dry-run：没有上传 ${SUMS})`);
	process.exit(0);
}

const upload = await runCollect(gh(["release", "upload", tag, sumsPath, "--clobber"]), { echo: false });
if (upload.code !== 0) fail(`上传 ${SUMS} 失败：${upload.out.trim()}`);
console.log(`\n✓ 已上传 ${SUMS} → ${tag}`);
