/**
 * 前端架构守卫：棘轮上限（只许变小，不许变大）。
 * 防止上帝组件 / 巨型样式继续膨胀，推动按功能域垂直切片。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** 存量巨型文件的行数棘轮上限（只许随拆分下调，禁止上调）。 */
const FILE_LINE_RATCHET: Record<string, number> = {
	// 本轮重构（后台任务通知卡 / 用量面板 / 安静模式折叠）后按实际行数重设基线，此后只许降。
	"web/src/styles.css": 6941,
	"web/src/components/SettingsModal.tsx": 661,
	"web/src/App.tsx": 799,
	"web/src/components/LeftPanel.tsx": 495,
	"web/src/use-chat.ts": 50,
	"web/src/components/ChatInput.tsx": 1493,
	"web/src/components/Message.tsx": 824,
	"web/src/components/MessageList.tsx": 1125,
	"web/src/components/RightPanel.tsx": 1120,
	"web/src/components/TopBar.tsx": 1159,
	"web/src/components/ToolInspectorModal.tsx": 130,
	"web/src/components/DirectoryBrowser.tsx": 570,
	"web/src/components/ToolCallBlock.tsx": 520,
	"web/src/components/McpServersPanel.tsx": 150,
	"web/src/components/BarItem.tsx": 510,
	"web/src/components/ModelConfigModal.tsx": 1220,
	"web/src/components/SCMPanel.tsx": 950,
};

function countLines(relPath: string): number {
	return readFileSync(join(ROOT, relPath), "utf8").split(/\r?\n/).length;
}

describe("前端架构体积棘轮守卫", () => {
	for (const [relPath, maxLines] of Object.entries(FILE_LINE_RATCHET)) {
		it(`${relPath} 行数不超过 ${maxLines}`, () => {
			expect(countLines(relPath)).toBeLessThanOrEqual(maxLines);
		});
	}
});
