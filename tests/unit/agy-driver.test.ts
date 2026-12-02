import { describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgyDriver, toAgyMcpSettings } from "../../server/universal/drivers/agy.js";
import type { AgentEventSink } from "../../server/universal/driver-base.js";

function createFakeAgyExecutable(dir: string, scriptBody: string): string {
	const file = join(dir, "fake-agy.mjs");
	writeFileSync(file, `#!/usr/bin/env node\n${scriptBody}\n`, { mode: 0o755 });
	return file;
}

describe("AgyDriver legacy print transport", () => {
	it("通过临时 settings.json 注入 internal MCP，结束后删除密钥文件", async () => {
		const dir = mkdtempSync(join(tmpdir(), "agy-driver-mcp-"));
		try {
			const marker = join(dir, "captured.json");
			const script = createFakeAgyExecutable(
				dir,
				`
import fs from "node:fs";
const index = process.argv.indexOf("--settings");
const settingsPath = process.argv[index + 1];
fs.writeFileSync(${JSON.stringify(marker)}, JSON.stringify({ args: process.argv.slice(2), settingsPath, settings: JSON.parse(fs.readFileSync(settingsPath, "utf8")) }));
console.log(JSON.stringify({ event: "init", conversation_id: "conv-mcp" }));
console.log(JSON.stringify({ event: "result", result: { conversation_id: "conv-mcp", status: "SUCCESS" } }));
`,
			);
			const driver = new AgyDriver(dir, { executablePath: script });
			const endpoint = { url: "http://127.0.0.1:8900/__pi/internal-mcp", token: "secret-token" };
			driver.setInternalMcp(endpoint);
			const sink: AgentEventSink = {
				onTextDelta: vi.fn(),
				onThinkingDelta: vi.fn(),
				onToolStart: vi.fn(),
				onToolEnd: vi.fn(),
				onTurnComplete: vi.fn(),
				onError: vi.fn(),
			};
			await driver.sendPrompt("hello", undefined, sink);
			const captured = JSON.parse(readFileSync(marker, "utf8")) as {
				args: string[];
				settingsPath: string;
				settings: unknown;
			};
			expect(captured.args).not.toContain("--input-format");
			expect(driver.capabilities.nativeAskUser).not.toBe(true);
			expect(captured.settings).toEqual(toAgyMcpSettings(endpoint));
			expect(existsSync(captured.settingsPath)).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("parses init, step_update (text + tool), and result usage from stream-json", async () => {
		const dir = mkdtempSync(join(tmpdir(), "agy-driver-test-"));
		try {
			const script = createFakeAgyExecutable(
				dir,
				`
if (process.argv.includes("--version")) {
  console.log("agy 1.2.3");
  process.exit(0);
}
console.log(JSON.stringify({ event: "init", conversation_id: "conv-agy-1", init: { model: "gemini-4-hydrogen-medium" } }));
console.log(JSON.stringify({ event: "step_update", step_update: { conversation_id: "conv-agy-1", step_index: 1, state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "ls" } } } }));
console.log(JSON.stringify({ event: "step_update", step_update: { conversation_id: "conv-agy-1", step_index: 1, state: "DONE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "ls" }, output: "ok" } } }));
console.log(JSON.stringify({ event: "step_update", step_update: { conversation_id: "conv-agy-1", step_index: 2, state: "ACTIVE", step_type: "agent_response", text_delta: "done" } }));
console.log(JSON.stringify({ event: "result", result: { conversation_id: "conv-agy-1", status: "SUCCESS", usage: { input_tokens: 100, output_tokens: 20, cache_read_tokens: 30 } } }));
`,
			);
			const driver = new AgyDriver(dir, { executablePath: script });
			await driver.setModel("agy/gemini-4-hydrogen-medium");
			const started = vi.fn();
			const textDelta = vi.fn();
			const toolStart = vi.fn();
			const toolEnd = vi.fn();
			const turnComplete = vi.fn();
			const onError = vi.fn();
			const sink: AgentEventSink = {
				onSessionStarted: started,
				onTextDelta: textDelta,
				onThinkingDelta: vi.fn(),
				onToolStart: toolStart,
				onToolEnd: toolEnd,
				onTurnComplete: turnComplete,
				onError,
			};

			await driver.sendPrompt("hello", undefined, sink);

			expect(onError).not.toHaveBeenCalled();
			expect(driver.getActiveSessionId()).toBe("conv-agy-1");
			expect(started).toHaveBeenCalledWith("conv-agy-1");
			expect(toolStart).toHaveBeenCalledWith("conv-agy-1:1", "run_command", { CommandLine: "ls" });
			expect(toolEnd).toHaveBeenCalledWith("conv-agy-1:1", { output: "ok" });
			expect(textDelta).toHaveBeenCalledWith("done");
			expect(turnComplete).toHaveBeenCalledWith({
				model: "gemini-4-hydrogen-medium",
				usage: { inputTokens: 70, cacheReadTokens: 30, outputTokens: 20 },
			});
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("parses tab-separated and multi-space agy models output", async () => {
		const dir = mkdtempSync(join(tmpdir(), "agy-driver-models-"));
		try {
			const script = createFakeAgyExecutable(
				dir,
				`
if (process.argv.includes("models")) {
  console.log("Available models:");
  console.log("gemini-4-neon-high\\tGemini 4 Neon (High)");
  console.log("gemini-4-hydrogen-low" + "  " + "Gemini 4 Hydrogen (Low)");
  process.exit(0);
}
`,
			);
			const driver = new AgyDriver(dir, { executablePath: script });
			const models = await driver.listModels();
			expect(models).toEqual([
				expect.objectContaining({ id: "default", name: "Antigravity config default" }),
				expect.objectContaining({
					id: "gemini-4-neon",
					name: "Gemini 4 Neon",
					reasoning: true,
					supportedThinkingLevels: ["high"],
					defaultThinkingLevel: "high",
					thinkingVariants: { high: "gemini-4-neon-high" },
				}),
				expect.objectContaining({
					id: "gemini-4-hydrogen",
					name: "Gemini 4 Hydrogen",
					reasoning: true,
					supportedThinkingLevels: ["low"],
					defaultThinkingLevel: "low",
					thinkingVariants: { low: "gemini-4-hydrogen-low" },
				}),
			]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
