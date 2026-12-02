import { describe, expect, it } from "vitest";
import {
	estimateContextStats,
	hasManualCompaction,
	requestManualCompaction,
	takeManualCompaction,
} from "../../packages/keel/src/app/manual-compaction.js";

/**
 * 模型主动压缩的排队语义（`compact_context`）：
 * - 工具在回合中间只能**登记**（真压会 abort 当前轮）；
 * - 登记立刻关压缩门（`markQueuedCompaction`），门外不许再挤投递进来；
 * - 取走是一次性的：收口路径被触发两次也只压一次。
 */
const conv = () => {
	const gates: unknown[] = [];
	return {
		gates,
		conv: {
			id: "c1",
			meta: { id: "c1", cwd: "/proj", clientId: "cli", title: "t", kind: "user" },
			setCompaction: (state: unknown) => {
				gates.push(state);
				return true;
			},
		} as never,
	};
};

describe("manual-compaction", () => {
	it("登记即关压缩门，取走只成功一次", () => {
		const { conv: c, gates } = conv();
		expect(hasManualCompaction(c)).toBe(false);
		requestManualCompaction(c, { instructions: "keep this", focus: "f", summary: "s" });
		expect(hasManualCompaction(c)).toBe(true);
		expect(gates).toHaveLength(1);
		expect(takeManualCompaction(c)).toMatchObject({ instructions: "keep this", focus: "f" });
		expect(takeManualCompaction(c)).toBeUndefined();
		expect(hasManualCompaction(c)).toBe(false);
	});

	it("体量估算是字符/4，且只算文本块", () => {
		const stats = estimateContextStats([
			{ role: "user", content: "12345" },
			{ role: "assistant", content: [{ type: "text", text: "abcdefg" }, { type: "image" }] },
			{ role: "tool", content: [{ type: "text", text: "abc" }] },
		]);
		expect(stats.messageCount).toBe(3);
		expect(stats.estimatedTokens).toBe(Math.ceil((5 + 7 + 3) / 4));
	});
});
