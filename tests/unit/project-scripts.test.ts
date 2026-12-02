import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildProjectScriptsFrame, resolveProjectScripts } from "../../server/project-scripts.js";

describe("resolveProjectScripts", () => {
	it("reads scripts from package.json and walks up", () => {
		const root = mkdtempSync(join(tmpdir(), "proj-scripts-"));
		writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { dev: "vite", build: "tsc" } }));
		mkdirSync(join(root, "sub", "deep"), { recursive: true });
		const found = resolveProjectScripts(join(root, "sub", "deep"));
		expect(found.cwd).toBe(root);
		expect(found.scripts).toMatchObject({ dev: "vite" });
	});

	it("returns empty when no package.json", () => {
		const root = mkdtempSync(join(tmpdir(), "proj-empty-"));
		const found = resolveProjectScripts(root);
		expect(found.scripts).toEqual({});
	});
});

describe("buildProjectScriptsFrame", () => {
	it("detects pnpm/yarn/bun package managers from lockfiles", () => {
		const pnpmDir = mkdtempSync(join(tmpdir(), "proj-pnpm-"));
		writeFileSync(join(pnpmDir, "package.json"), JSON.stringify({ scripts: { dev: "vite" } }));
		writeFileSync(join(pnpmDir, "pnpm-lock.yaml"), "");
		expect(buildProjectScriptsFrame(pnpmDir)).toEqual({
			type: "project_scripts",
			cwd: pnpmDir,
			scripts: { dev: "vite" },
			packageManager: "pnpm",
		});

		const yarnDir = mkdtempSync(join(tmpdir(), "proj-yarn-"));
		writeFileSync(join(yarnDir, "package.json"), JSON.stringify({ scripts: { build: "tsc" } }));
		writeFileSync(join(yarnDir, "yarn.lock"), "");
		expect(buildProjectScriptsFrame(yarnDir).packageManager).toBe("yarn");

		const bunDir = mkdtempSync(join(tmpdir(), "proj-bun-"));
		writeFileSync(join(bunDir, "package.json"), JSON.stringify({ scripts: { test: "bun test" } }));
		writeFileSync(join(bunDir, "bun.lock"), "");
		expect(buildProjectScriptsFrame(bunDir).packageManager).toBe("bun");
	});

	it("parses Makefile, justfile, pyproject.toml, and Cargo.toml", () => {
		const root = mkdtempSync(join(tmpdir(), "proj-multi-"));
		writeFileSync(join(root, "Makefile"), ".PHONY: build\nbuild:\n\techo hi\ntest:\n\techo ok\n");
		writeFileSync(join(root, "justfile"), "lint:\n\techo lint\n");
		writeFileSync(join(root, "pyproject.toml"), '[project.scripts]\nserve = "app:main"\n[tool.pytest.ini_options]\n');
		writeFileSync(join(root, "Cargo.toml"), '[package]\nname = "demo"\n[[bin]]\nname = "demo"\n');

		const frame = buildProjectScriptsFrame(root);
		const cmds = frame.extraCommands?.map((c) => c.command) ?? [];
		expect(cmds).toContain("make build");
		expect(cmds).toContain("make test");
		expect(cmds).toContain("just lint");
		expect(cmds).toContain("serve");
		expect(cmds).toContain("pytest");
		expect(cmds).toContain("cargo run");
		expect(cmds).toContain("cargo build");
		expect(cmds).toContain("cargo test");
	});
});
