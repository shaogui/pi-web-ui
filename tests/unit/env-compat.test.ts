import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrateLegacyEnv, migrateLegacyServiceScripts } from "../../shared/env-compat.js";

describe("env-compat", () => {
	it("migrates PI_WEB_* to KEEL_* without overwriting explicit KEEL_*", () => {
		const env: Record<string, string | undefined> = {
			PI_WEB_PORT: "9000",
			PI_WEB_TOKEN: "old-token",
			KEEL_TOKEN: "new-token",
		};
		const res = migrateLegacyEnv(env, { silent: true });
		expect(env.KEEL_PORT).toBe("9000");
		expect(env.KEEL_TOKEN).toBe("new-token");
		expect(res.migrated).toEqual(["PI_WEB_PORT -> KEEL_PORT"]);
		expect(res.ignoredServiceCwd).toBe(false);
	});

	it("ignores PI_WEB_CWD when launched by service", () => {
		const env: Record<string, string | undefined> = {
			PI_WEB_LAUNCHED_BY: "service",
			PI_WEB_CWD: "C:\\Users\\c\\pi-web-ui",
			PI_WEB_PORT: "8790",
		};
		const res = migrateLegacyEnv(env, { silent: true });
		expect(env.KEEL_CWD).toBeUndefined();
		expect(env.KEEL_PORT).toBe("8790");
		expect(res.ignoredServiceCwd).toBe(true);
	});

	it("migrates legacy Windows service script when on win32", () => {
		if (process.platform !== "win32") return;
		const home = mkdtempSync(join(tmpdir(), "keel-env-compat-"));
		const prevAppData = process.env.APPDATA;
		try {
			const appData = join(home, "AppData", "Roaming");
			const svcDir = join(appData, "pi-web-ui");
			mkdirSync(svcDir, { recursive: true });
			const ps1 = join(svcDir, "pi-web-ui.ps1");
			writeFileSync(
				ps1,
				[
					"$env:PI_WEB_PORT = '8790'",
					"$env:PI_WEB_CWD = 'C:\\Users\\c\\pi-web-ui'",
					"$env:PI_WEB_LAUNCHED_BY = 'service'",
					`Set-Location '${join(home, "pi-web-ui")}'`,
				].join("\r\n") + "\r\n",
				"utf8",
			);
			process.env.APPDATA = appData;
			const updated = migrateLegacyServiceScripts("pi-web-ui", { silent: true, homeDir: home });
			expect(updated).toEqual([ps1]);
			const next = readFileSync(ps1, "utf8");
			expect(next).toContain("$env:KEEL_PORT = '8790'");
			expect(next).toContain("$env:KEEL_LAUNCHED_BY = 'service'");
			expect(next).not.toContain("PI_WEB_");
			expect(next).not.toContain("KEEL_CWD");
		} finally {
			if (prevAppData === undefined) delete process.env.APPDATA;
			else process.env.APPDATA = prevAppData;
			rmSync(home, { recursive: true, force: true });
		}
	});
});
