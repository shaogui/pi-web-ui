/** 归一化会话/项目路径键（去空白、统一正斜杠、去末尾斜杠、转小写），用于跨引擎/跨格式路径等价比较。 */
export const normalizeSessionPathKey = (p?: string | null): string => {
	if (!p) return "";
	return p.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
};
