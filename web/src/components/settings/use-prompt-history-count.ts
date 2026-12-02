/**
 * 设置面板「提示词历史」角标的条数：从 `SettingsModal.tsx` 切出来，只为让那个上帝组件停在体积棘轮内。
 *
 * 读取失败按 0 处理（本地存储不可用不该炸掉整个设置面板）；只在切到该标签页时刷新。
 */
import { useEffect, useState } from "react";
import { loadPromptHistory } from "../../prompt-history";

function readCount(): number {
	try {
		return loadPromptHistory().length;
	} catch {
		return 0;
	}
}

export function usePromptHistoryCount(tab: string): { count: number; refresh: () => void } {
	const [count, setCount] = useState(readCount);
	const refresh = () => setCount(readCount());
	useEffect(() => {
		if (tab === "prompt-history") refresh();
	}, [tab]);
	return { count, refresh };
}
