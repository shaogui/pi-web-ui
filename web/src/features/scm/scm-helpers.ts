/** `scm_status` 的兜底等待上限：服务端不回包时不能让刷新按钮一直转（issue #980）。 */
export const SCM_BUSY_TIMEOUT_MS = 8_000;

/** 收掉 busy 看门狗定时器：不握 hooks，供回调里无 hooks 依赖地调用。 */
export function clearBusyTimer(ref: { current: ReturnType<typeof setTimeout> | null }): void {
	if (ref.current) clearTimeout(ref.current);
	ref.current = null;
}

export interface ScmFile {
	path: string;
	x: string;
	y: string;
}

export interface ScmStatus {
	branch: string;
	detached: boolean;
	upstream: string | null;
	ahead: number;
	behind: number;
	upstreamGone: boolean;
	files: ScmFile[];
}

export interface ScmBranch {
	name: string;
	current: boolean;
	remote?: string | boolean;
}

export interface ScmCommit {
	hash: string;
	shortHash: string;
	author: string;
	date: string;
	subject: string;
	decorations: string;
	graph: string;
}

export interface StatInfo {
	add: number;
	del: number;
}

export function isDiffMetaLine(ln: string): boolean {
	return (
		ln.startsWith("diff --git") ||
		ln.startsWith("index ") ||
		ln.startsWith("new file") ||
		ln.startsWith("deleted file") ||
		ln.startsWith("old mode") ||
		ln.startsWith("new mode") ||
		ln.startsWith("similarity index") ||
		ln.startsWith("rename ") ||
		ln.startsWith("copy ") ||
		ln.startsWith("Binary files") ||
		ln.startsWith("---") ||
		ln.startsWith("+++")
	);
}

export function estimateDiffStats(text: string): { add: number; del: number; hunks: number } {
	let add = 0;
	let del = 0;
	let hunks = 0;
	for (const ln of text.split("\n")) {
		if (ln.startsWith("@@")) {
			hunks += 1;
		} else if (ln.startsWith("+++") || ln.startsWith("---")) {
			continue;
		} else if (ln.startsWith("+")) {
			add += 1;
		} else if (ln.startsWith("-")) {
			del += 1;
		}
	}
	return { add, del, hunks };
}

export function estimateMultiDiffStats(texts: string[]): { add: number; del: number; hunks: number } {
	let add = 0;
	let del = 0;
	let hunks = 0;
	for (const text of texts) {
		if (!text) continue;
		const s = estimateDiffStats(text);
		add += s.add;
		del += s.del;
		hunks += s.hunks;
	}
	return { add, del, hunks };
}

export interface ScmStashEntry {
	ref: string;
	message: string;
}

export interface ScmBlameLine {
	hash: string;
	shortHash: string;
	author: string;
	date: string;
	lineNo: number;
	content: string;
}

export function stripAnsiForScm(s: string): string {
	return (
		s
			.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "")
			.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "")
			.replace(/\x1b\(B/g, "")
			// bash/readline 会在行首插 DEC 双字符序列（\x1b> = DECKPNM、\x1b= = DECKPAM），
			// 它们会跟着 git 输出一起进缓冲：不去掉的话 marker 行永远配不上（追溯/储藏列表解析不出东西）。
			.replace(/\x1b[=>NO78c]/g, "")
			.replace(/\x1b/g, "")
			.replace(/\r/g, "")
	);
}

export function parseStashListText(text: string): ScmStashEntry[] {
	const out: ScmStashEntry[] = [];
	for (const raw of stripAnsiForScm(text).split("\n")) {
		const ln = raw.trim();
		if (!ln) continue;
		const m = /^(stash@\{\d+\}):\s*(.*)$/.exec(ln);
		if (m) out.push({ ref: m[1], message: m[2] });
	}
	return out;
}

export function formatBlameDate(authorTimeSec: number): string {
	if (!Number.isFinite(authorTimeSec) || authorTimeSec <= 0) return "";
	try {
		return new Date(authorTimeSec * 1000).toISOString().slice(0, 10);
	} catch {
		return "";
	}
}

export function parseBlamePorcelainText(text: string): ScmBlameLine[] {
	const clean = stripAnsiForScm(text);
	const lines = clean.split("\n");
	const out: ScmBlameLine[] = [];
	let hash = "";
	let author = "";
	let authorTime = 0;
	let finalStart = 0;
	let blockCount = 0;
	let inBlock = false;
	const flushContent = (content: string) => {
		if (!inBlock || blockCount <= 0) return;
		const lineNo = finalStart + blockCountConsumedRef.value;
		out.push({
			hash,
			shortHash: /^[0]+$/.test(hash) ? "0000000" : hash.slice(0, 7),
			author: author || "?",
			date: formatBlameDate(authorTime),
			lineNo,
			content,
		});
		blockCountConsumedRef.value += 1;
	};
	const blockCountConsumedRef = { value: 0 };
	for (const raw of lines) {
		const ln = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
		const hm = /^([0-9a-f]{40}|0{40}) \d+ (\d+) (\d+)$/.exec(ln);
		if (hm) {
			hash = hm[1];
			author = "";
			authorTime = 0;
			finalStart = Number(hm[2]);
			blockCount = Number(hm[3]);
			blockCountConsumedRef.value = 0;
			inBlock = true;
			continue;
		}
		if (!inBlock) continue;
		if (ln.startsWith("author ") && !ln.startsWith("author-mail") && !ln.startsWith("author-time")) {
			author = ln.slice("author ".length);
			continue;
		}
		if (ln.startsWith("author-time ")) {
			authorTime = Number(ln.slice("author-time ".length).trim());
			continue;
		}
		if (ln.startsWith("\t")) {
			flushContent(ln.slice(1));
			if (blockCountConsumedRef.value >= blockCount) {
				inBlock = false;
			}
			continue;
		}
		if (ln.startsWith("filename ")) continue;
		if (ln.startsWith("boundary")) continue;
	}
	return out.slice(0, 3000);
}

export function isValidBranchName(name: string): boolean {
	if (!name || name.length > 200) return false;
	if (/\s/.test(name)) return false;
	if (name.includes("..")) return false;
	if (/[~^:?*\\[\]]/.test(name)) return false;
	if (name.startsWith("/") || name.endsWith("/")) return false;
	if (name.includes("//")) return false;
	if (name.endsWith(".lock") || name.endsWith(".")) return false;
	if (name.startsWith("-") || name.includes("@{")) return false;
	return /^[A-Za-z0-9._/-]+$/.test(name);
}

export function parseHunkHeader(ln: string): { oldStart: number; newStart: number } | null {
	const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(ln);
	if (!m) return null;
	return { oldStart: Number(m[1]), newStart: Number(m[2]) };
}

export type SideCell = { no: number | null; text: string; kind: "ctx" | "add" | "del" | "empty" };
export type SideRow = { kind: "hdr" | "hunk"; text: string } | { kind: "pair"; left: SideCell; right: SideCell };

export function buildSideRows(text: string): SideRow[] {
	const rows: SideRow[] = [];
	let oldLine = 0;
	let newLine = 0;
	let haveNos = false;
	let pendingDel: { no: number | null; text: string }[] = [];
	let pendingAdd: { no: number | null; text: string }[] = [];
	const flush = () => {
		const n = Math.max(pendingDel.length, pendingAdd.length);
		for (let i = 0; i < n; i++) {
			const d = pendingDel[i];
			const a = pendingAdd[i];
			rows.push({
				kind: "pair",
				left: d ? { no: d.no, text: d.text, kind: "del" } : { no: null, text: "", kind: "empty" },
				right: a ? { no: a.no, text: a.text, kind: "add" } : { no: null, text: "", kind: "empty" },
			});
		}
		pendingDel = [];
		pendingAdd = [];
	};
	for (const ln of text.split("\n")) {
		if (ln.startsWith("@@")) {
			flush();
			const p = parseHunkHeader(ln);
			if (p) {
				oldLine = p.oldStart;
				newLine = p.newStart;
				haveNos = true;
			}
			rows.push({ kind: "hunk", text: ln });
			continue;
		}
		if (isDiffMetaLine(ln) || ln.startsWith("\\ ")) {
			flush();
			rows.push({ kind: "hdr", text: ln });
			continue;
		}
		if (ln.startsWith("+")) {
			pendingAdd.push({ no: haveNos ? newLine : null, text: ln.slice(1) });
			if (haveNos) newLine += 1;
			continue;
		}
		if (ln.startsWith("-")) {
			pendingDel.push({ no: haveNos ? oldLine : null, text: ln.slice(1) });
			if (haveNos) oldLine += 1;
			continue;
		}
		flush();
		const ctx = ln.startsWith(" ") ? ln.slice(1) : ln;
		rows.push({
			kind: "pair",
			left: { no: haveNos ? oldLine : null, text: ctx, kind: "ctx" },
			right: { no: haveNos ? newLine : null, text: ctx, kind: "ctx" },
		});
		if (haveNos) {
			oldLine += 1;
			newLine += 1;
		}
	}
	flush();
	return rows;
}
