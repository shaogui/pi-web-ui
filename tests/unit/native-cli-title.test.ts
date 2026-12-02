import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nativeCliTitleFromSessionFile, nativeCliTitleFromTerminalOutput } from "../../server/native-cli-title";
import { stripAnsi } from "../../server/terminals";

describe("stripAnsi", () => {
	it("strips Kitty keyboard protocol and private CSI sequences without leaving >7u fragments", () => {
		expect(stripAnsi("\x1b[>7u───────────────\n你好\n───────────────")).toBe("───────────────\n你好\n───────────────");
		expect(stripAnsi("\x1b[>4;2mhello\x1b[<u\x1b[=5;1u")).toBe("hello");
		expect(stripAnsi("\x1b[>0c\x1b[?2026hworld\x1b[?2026l")).toBe("world");
	});

	it("strips OSC, DCS, APC, PM, and SOS sequences", () => {
		expect(stripAnsi("\x1b]0;pi\x07\x1bP1$q\x1b\\\x1b_Ga=q\x1b\\\x1b^pm\x1b\\\x1bXsos\x1b\\ok")).toBe("ok");
	});
});

describe("nativeCliTitleFromTerminalOutput", () => {
	it("ignores Kitty keyboard protocol prefix on pi border lines and extracts user input", () => {
		const raw = ["pi v1.7.0", "\x1b[>7u──────────────────────────────", "你好", "──────────────────────────────"].join(
			"\n",
		);

		expect(nativeCliTitleFromTerminalOutput(raw, { title: "pi cli", preset: "pi" })).toBe("你好");
	});

	it("extracts prompted input when other CLIs emit modifyOtherKeys or Kitty sequences", () => {
		const raw = ["\x1b[>4;2m\x1b[>7u", "> 帮我检查这个报错", "\x1b[?2026hWorking\x1b[?2026l"].join("\n");

		expect(nativeCliTitleFromTerminalOutput(raw, { title: "claude cli", preset: "claude" })).toBe("帮我检查这个报错");
	});

	it("never extracts rounded or heavy box-drawing borders as the title", () => {
		const raw = [
			"╭────────────────────────────────────────╮",
			"│ 帮我看看这个脚本 │",
			"╰────────────────────────────────────────╯",
			"╭────────────────────────────────────────",
			"╰────────────────────────────────────────",
		].join("\n");

		expect(nativeCliTitleFromTerminalOutput(raw, { title: "pi CLI", preset: "pi" })).toBe("│ 帮我看看这个脚本 │");

		const borderOnly = [
			"╭────────────────────────────────────────",
			"╰────────────────────────────────────────",
			"> ───────────────────────────────────────",
		].join("\n");
		expect(nativeCliTitleFromTerminalOutput(borderOnly, { title: "pi CLI", preset: "pi" })).toBeUndefined();
	});

	it("handles cursor-positioned pi TUI rows and skips pi TUI chrome", () => {
		const raw =
			"\x1b[15;1H\x1b[2K 你好" +
			"\x1b[18;1H\x1b[2K Error: magpie API error (404): not_found" +
			"\x1b[24;1H\x1b[2K If this looks like a pi bug, /bug sends a report to the developers." +
			"\x1b[26;1H\x1b[2K────────────────────────────────────────────────────────────" +
			"\x1b[27;1H\x1b[2K0.6%/1.0M (auto)                                                             auto/beam-free • medium" +
			"\x1b[28;1H\x1b[2K↑9.5k ↓24 0.9%/1.0M (auto)                                                   auto/beam-free • medium";

		expect(nativeCliTitleFromTerminalOutput(raw, { title: "pi CLI", preset: "pi" })).toBe("你好");
	});
});

describe("nativeCliTitleFromSessionFile", () => {
	it("extracts the first user message from pi session.jsonl when title is still default", () => {
		const dir = mkdtempSync(join(tmpdir(), "pi-cli-title-"));
		try {
			const file = join(dir, "session.jsonl");
			writeFileSync(
				file,
				[
					JSON.stringify({ type: "session", version: 3, id: "s1", cwd: "/tmp" }),
					JSON.stringify({ type: "message", id: "m1", message: { role: "system", content: "sys" } }),
					JSON.stringify({
						type: "message",
						id: "m2",
						message: { role: "user", content: [{ type: "text", text: "你好，帮我查一下日志" }] },
					}),
				].join("\n") + "\n",
				"utf8",
			);

			expect(nativeCliTitleFromSessionFile(file, { title: "pi CLI", preset: "pi" })).toBe("你好，帮我查一下日志");
			expect(nativeCliTitleFromSessionFile(file, { title: "自定义名称", preset: "pi" })).toBeUndefined();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
