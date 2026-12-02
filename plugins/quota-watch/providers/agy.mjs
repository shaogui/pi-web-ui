import { join } from "node:path";
import {
	decodeJwtPayload,
	errorText,
	expiryMs,
	isNetworkError,
	makeProvider,
	makeWindow,
	needsReauth,
	percent,
	readJson,
	requestJson,
} from "./util.mjs";

export const ID = "agy";
export const NAME = "Antigravity";

/**
 * agy（Antigravity CLI）与 IDE 共用 OAuth 客户端续期，需由环境变量提供凭据（避免硬编码入库）。
 * 未配置时直接复用现有 access_token，不发起 refresh_token 请求。
 */
function oauthClientCreds() {
	return {
		clientId: process.env.ANTIGRAVITY_OAUTH_CLIENT_ID || "",
		clientSecret: process.env.ANTIGRAVITY_OAUTH_CLIENT_SECRET || "",
	};
}

const TOKEN_URL = "https://oauth2.googleapis.com/token";

/**
 * Cloud Code（Gemini Code Assist / Antigravity 共用）的私有接口 —— IDE 与 agy 的额度都从这里来：
 * `loadCodeAssist` 给档位与 prompt 额度，`fetchAvailableModels` 给每个型号的
 * `quotaInfo { remainingFraction, resetTime }`。
 *
 * 为什么不走 antigravity-usage 的「本地语言服务器」优先：那条路要扫进程 / 端口 / csrf_token，
 * 而插件不许起子进程；云端接口与 IDE 读的是同一份数字，直接走它更省事也更准。
 */
const CLOUD_CODE_BASE = "https://cloudcode-pa.googleapis.com";
const CLOUD_CODE_METADATA = { ideType: "ANTIGRAVITY", platform: "PLATFORM_UNSPECIFIED", pluginType: "GEMINI" };

/**
 * 续期结果只留在内存：`~/.gemini/oauth_creds.json` 是 agy 自己的登录态，
 * 别的 provider 也守着同一条规矩 —— 只读，不回写。
 * @type {Map<string, { access: string, expiresAt: number }>}
 */
const tokenCache = new Map();

/**
 * agy 的登录态（Antigravity CLI / Gemini CLI 共用同一个文件）。
 * @param {string} home
 */
function readCredentials(home) {
	const files = [process.env.AGY_OAUTH_CREDS, join(home, ".gemini", "oauth_creds.json")].filter(
		(file) => typeof file === "string" && file.length > 0,
	);
	for (const file of files) {
		const data = readJson(file);
		if (!data || typeof data !== "object") continue;
		const access = String(data.access_token ?? "").trim();
		const refresh = String(data.refresh_token ?? "").trim();
		if (!access && !refresh) continue;
		return {
			file,
			access,
			refresh,
			/** 文件的 `expiry_date` 是毫秒；兼容 ISO / 秒级写法。 */
			expiresAt: expiryMs(data.expiry_date ?? data.expires_at ?? data.expiry),
			account: accountOf(data, home),
		};
	}
	return null;
}

/**
 * 账号只用于展示：优先 id_token 里的 email，其次 CLI 记下的当前账号。
 * @param {any} data
 * @param {string} home
 */
function accountOf(data, home) {
	const claims = decodeJwtPayload(data.id_token);
	const fromToken = typeof claims?.email === "string" ? claims.email.trim() : "";
	if (fromToken) return fromToken;
	const accounts = readJson(join(home, ".gemini", "google_accounts.json"));
	return typeof accounts?.active === "string" ? accounts.active.trim() : "";
}

/**
 * 拿一个可用的 access token：内存缓存 → 文件里还没过期的那把 → 用 refresh_token 续期。
 * @param {any} host
 * @param {{ file: string, access: string, refresh: string, expiresAt: number }} cred
 * @param {boolean} [force] 忽略缓存（401 之后强制换一把）
 */
async function accessToken(host, cred, force = false) {
	const cached = tokenCache.get(cred.file);
	if (!force && cached && cached.expiresAt - 60_000 > Date.now()) return cached.access;
	if (!force && cred.access && cred.expiresAt - 60_000 > Date.now()) {
		tokenCache.set(cred.file, { access: cred.access, expiresAt: cred.expiresAt });
		return cred.access;
	}
	const { clientId, clientSecret } = oauthClientCreds();
	// 没有 refresh_token 或未配置 OAuth 客户端凭据时只能拿手上这把赌一次，401 会走「登录态失效」
	if (!cred.refresh || !clientId || !clientSecret) return cred.access;

	const data = await requestJson(host, TOKEN_URL, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "refresh_token",
			client_id: clientId,
			client_secret: clientSecret,
			refresh_token: cred.refresh,
		}).toString(),
	});
	const access = String(data?.access_token ?? "");
	if (!access) throw new Error("续期没有返回 access_token");
	const expiresAt = Date.now() + (Number(data?.expires_in) || 3600) * 1000;
	tokenCache.set(cred.file, { access, expiresAt });
	return access;
}

/**
 * 调一个 Cloud Code 接口。UA 必须是 `antigravity`：后端按它认客户端形态。
 * @param {any} host
 * @param {string} access
 * @param {string} method
 * @param {Record<string, unknown>} body
 */
function cloudCode(host, access, method, body) {
	return requestJson(host, `${CLOUD_CODE_BASE}/v1internal:${method}`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${access}`,
			"content-type": "application/json",
			"user-agent": "antigravity",
		},
		body: JSON.stringify(body),
	});
}

/**
 * 一次调用 + 401/403 时强制续期再试一次（access token 可能刚被别处作废）。
 * @param {any} host
 * @param {any} cred
 * @param {(access: string) => Promise<any>} run
 */
async function withAuth(host, cred, run) {
	let access = await accessToken(host, cred);
	try {
		return await run(access);
	} catch (error) {
		const status = Number(/** @type {any} */ (error)?.status);
		if (status !== 401 && status !== 403) throw error;
		access = await accessToken(host, cred, true);
		return run(access);
	}
}

/**
 * `cloudaicompanionProject` 可能是字符串，也可能是 `{id}`（两种形状都出现过）。
 * @param {any} codeAssist
 */
function projectOf(codeAssist) {
	const raw = codeAssist?.cloudaicompanionProject;
	if (typeof raw === "string") return raw.trim();
	if (raw && typeof raw === "object" && typeof raw.id === "string") return raw.id.trim();
	return "";
}

/**
 * 档位名：付费档优先。免费档的 name 就是 "Antigravity"（与 provider 名重复），
 * 这种时候不占卡片上的档位位，省得写两遍同样的字。
 * @param {any} codeAssist
 */
function planOf(codeAssist) {
	for (const tier of [codeAssist?.paidTier, codeAssist?.currentTier]) {
		const name = tier && typeof tier === "object" && typeof tier.name === "string" ? tier.name.trim() : "";
		if (name && name !== NAME) return name;
	}
	return "";
}

/**
 * 付费档的 prompt 额度窗口（免费档只有周期窗口，这两个字段根本不存在）。
 * @param {any} codeAssist
 */
function creditWindow(codeAssist) {
	const total = Number(codeAssist?.planInfo?.monthlyPromptCredits);
	const left = Number(codeAssist?.availablePromptCredits);
	if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(left)) return null;
	const available = Math.min(total, Math.max(0, left));
	return makeWindow({
		id: "prompt-credits",
		label: `Prompt 额度 ${available}/${total}`,
		labelEn: `Prompt credits ${available}/${total}`,
		usedPercent: ((total - available) / total) * 100,
		remainingPercent: (available / total) * 100,
	});
}

/** 补全 / tab 这类内部端点的 id：额度与主模型共用，列出来只是噪音。 */
const INTERNAL_MODEL_ID = /^(chat_|tab_)/;
const INTERNAL_MODEL_LISTS = ["tabModelIds", "audioTranscriptionModelIds"];

/**
 * @param {string} modelId
 * @param {any} response
 */
function isInternalModel(modelId, response) {
	if (!modelId || INTERNAL_MODEL_ID.test(modelId)) return true;
	return INTERNAL_MODEL_LISTS.some(
		(key) => Array.isArray(response?.[key]) && response[key].some((id) => String(id) === modelId),
	);
}

/**
 * 型号归属的额度家族 —— Antigravity 按家族发额度（Claude / Gemini / GPT-OSS）。
 * 认不出的型号就用它自己的展示名。
 * @param {string} modelId
 * @param {string} fallback
 */
function familyOf(modelId, fallback) {
	if (/^claude/i.test(modelId)) return "Claude";
	if (/^gemini/i.test(modelId)) return "Gemini";
	if (/^(gpt|oss)/i.test(modelId)) return "GPT-OSS";
	if (/^o\d/i.test(modelId)) return "OpenAI";
	return fallback;
}

/**
 * 型号表 → 额度窗口。
 *
 * 同一份「剩余比例 + 重置时间」的型号共用一条额度池：`gemini-2.5-flash` /
 * `gemini-3.5-flash-lite` / `gemini-2.5-flash-thinking` 在免费档就是同一行，
 * 挨个列出来只会得到一屏一模一样的 100%。所以按池聚：
 * 池里只有一个型号就用型号名，多个同家族用家族名，跨家族全列上（`Claude / Gemini / GPT-OSS`）。
 * @param {any} response fetchAvailableModels 的回包
 */
function modelWindows(response) {
	const models = response?.models && typeof response.models === "object" ? response.models : {};
	/** @type {Map<string, { remaining: number, resetAt: string, labels: string[], families: string[] }>} */
	const pools = new Map();
	for (const [modelId, raw] of Object.entries(models)) {
		if (!raw || typeof raw !== "object") continue;
		if (isInternalModel(modelId, response)) continue;
		const info = /** @type {any} */ (raw);
		const quota = info.quotaInfo;
		if (!quota || typeof quota !== "object") continue;
		const exhausted = quota.isExhausted === true;
		const left = percent(quota.remainingFraction ?? quota.remaining_fraction, { fraction: true });
		if (left === null && !exhausted) continue;
		const remaining = exhausted ? 0 : /** @type {number} */ (left);
		const resetAt = String(quota.resetTime ?? "");
		const label = String(info.displayName ?? "").trim() || modelId;
		const key = `${remaining}|${resetAt}`;
		const pool = pools.get(key) ?? { remaining, resetAt, labels: [], families: [] };
		if (!pool.labels.includes(label)) pool.labels.push(label);
		const family = familyOf(modelId, label);
		if (!pool.families.includes(family)) pool.families.push(family);
		pools.set(key, pool);
	}

	const windows = [];
	for (const pool of pools.values()) {
		const families = [...pool.families].sort((a, b) => a.localeCompare(b));
		const label =
			pool.labels.length === 1 ? pool.labels[0] : families.length === 1 ? families[0] : families.join(" / ");
		windows.push(
			makeWindow({
				id: `pool:${pool.remaining}:${pool.resetAt}`,
				label,
				labelEn: label,
				usedPercent: 100 - pool.remaining,
				remainingPercent: pool.remaining,
				resetAt: pool.resetAt,
				note: pool.labels.join(", "),
			}),
		);
	}
	// 快用完的排前面：打开卡片第一眼就该看到最紧的那条
	windows.sort((a, b) => (a.remainingPercent ?? 101) - (b.remainingPercent ?? 101) || a.label.localeCompare(b.label));
	return windows;
}

/**
 * @param {{ host: any, home: string }} ctx
 */
export async function collect({ host, home }) {
	const cred = readCredentials(home);
	if (!cred) {
		return makeProvider(ID, {
			name: NAME,
			status: "signed-out",
			hint: "未检测到 Antigravity 登录态（~/.gemini/oauth_creds.json）。在终端跑一次 agy 并登录后即可自动出现。",
			hintEn: "No Antigravity login found (~/.gemini/oauth_creds.json). Run agy once in a terminal and sign in.",
		});
	}

	try {
		const data = await withAuth(host, cred, async (access) => {
			const codeAssist = await cloudCode(host, access, "loadCodeAssist", { metadata: CLOUD_CODE_METADATA });
			const project = projectOf(codeAssist);
			let models = {};
			try {
				models = await cloudCode(host, access, "fetchAvailableModels", project ? { project } : {});
			} catch (error) {
				// 型号表读不到时，档位和 prompt 额度仍然值得显示；两样都没有才算真失败
				if (!creditWindow(codeAssist)) throw error;
			}
			return { codeAssist, models };
		});

		const credits = creditWindow(data.codeAssist);
		const windows = [...(credits ? [credits] : []), ...modelWindows(data.models)];
		return makeProvider(ID, {
			name: NAME,
			status: windows.length ? "ok" : "empty",
			account: cred.account,
			plan: planOf(data.codeAssist),
			source: cred.file,
			windows,
			hint: windows.length ? "" : "这个账号没有可用的额度窗口（可能没开通 Antigravity 套餐）。",
			hintEn: windows.length ? "" : "No quota windows for this account (no Antigravity plan on it?).",
		});
	} catch (error) {
		const message = errorText(error);
		const network = isNetworkError(error);
		const expired = !network && needsReauth(error);
		return makeProvider(ID, {
			name: NAME,
			status: network ? "network" : expired ? "expired" : "error",
			account: cred.account,
			source: cred.file,
			error: message,
			hint: network
				? "连不上 Google（网络不可达），开代理/VPN 后点刷新。"
				: expired
					? "登录态已失效，在终端跑一次 agy 重新登录。"
					: "查询额度失败，稍后重试。",
			hintEn: network
				? "Cannot reach Google (network unreachable). Turn on your proxy/VPN and refresh."
				: expired
					? "Login expired. Run agy once in a terminal to sign in again."
					: "Failed to query quota; retry later.",
		});
	}
}
