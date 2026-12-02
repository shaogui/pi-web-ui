import {
	useEffect,
	useRef,
	useState,
	type Dispatch,
	type MutableRefObject,
	type RefObject,
	type SetStateAction,
} from "react";
import { appSend } from "../../app-globals";
import {
	mapFileHits,
	mapPageHits,
	mapSkillHits,
	matchAtToken,
	mergeAtHits,
	normalizeAtHits,
	type AtHit,
} from "../../at-mention";
import { getLastBrowserControlPages, pokeBrowserControl } from "../../browser-control";
import { mapCanvasHits, searchCanvasMentions } from "../../canvas-mentions";
import { groupConversationHits, type GroupBotConversation } from "../../device-group-messages";
import type { GroupMemberReference } from "../../group-member-reference";
import { useT } from "../../i18n";
import { getPluginComposerProvider, listPluginComposerProviders } from "../../plugin-host";
import { nextSearchReqId } from "../../search-req-id";
import { filterSlashCommands } from "../../slash-filter";
import type { FileSearchResult, SlashCommandInfo } from "../../types";

export type ComposerMenu =
	{ kind: "slash"; items: SlashCommandInfo[] } | { kind: "at"; start: number; end: number; items: AtHit[] };

export interface UseComposerMenusOptions {
	ready: boolean;
	text: string;
	setText: Dispatch<SetStateAction<string>>;
	taRef: RefObject<HTMLTextAreaElement | null>;
	allSlashCommands: SlashCommandInfo[];
	slashCommands: SlashCommandInfo[];
	slashDesc: (c: SlashCommandInfo) => string;
	slashHint: (c: SlashCommandInfo) => string;
	capabilities: { pageRef?: boolean };
	fileSearch?: { reqId: number; ok: boolean; results: FileSearchResult[] } | null;
	onSearchFiles?: (reqId: number, query: string) => void;
	onAddPathAttachment?: (a: {
		path: string;
		name: string;
		mode?: "inline" | "reference" | "lines" | "page" | "canvas";
		isDir?: boolean;
		lines?: { start: number; end: number };
		silent?: boolean;
	}) => void;
	groupDevices?: readonly GroupMemberReference["member"][];
	groupConversations: readonly GroupBotConversation[];
	selectedGroupDevices: MutableRefObject<Set<string>>;
	groupReferences: MutableRefObject<GroupMemberReference[]>;
	noteComposerEdit: (value: string) => void;
}

export function useComposerMenus({
	ready,
	text,
	setText,
	taRef,
	allSlashCommands,
	slashCommands,
	slashDesc,
	slashHint,
	capabilities,
	fileSearch,
	onSearchFiles,
	onAddPathAttachment,
	groupDevices,
	groupConversations,
	selectedGroupDevices,
	groupReferences,
	noteComposerEdit,
}: UseComposerMenusOptions) {
	const t = useT();
	const [menu, setMenu] = useState<ComposerMenu | null>(null);
	const [menuIndex, setMenuIndex] = useState(0);
	const atReqRef = useRef(0);
	const fileWaiters = useRef(new Map<number, (v: unknown) => void>());
	const menuTextRef = useRef("");
	const menuRef = useRef<HTMLDivElement>(null);

	const SOURCE_LABEL: Record<SlashCommandInfo["source"], string> = {
		builtin: t("slashBuiltin"),
		extension: t("slashExtension"),
		prompt: t("slashPrompt"),
		skill: t("slashSkill"),
		plugin: t("slashPlugin"),
	};

	const searchBuiltinFiles = (query: string): Promise<unknown> => {
		if (typeof onSearchFiles !== "function") return Promise.resolve([]);
		const reqId = nextSearchReqId();
		return new Promise((resolve) => {
			fileWaiters.current.set(reqId, resolve);
			try {
				onSearchFiles(reqId, query);
			} catch {
				fileWaiters.current.delete(reqId);
				resolve([]);
				return;
			}
			setTimeout(() => {
				if (fileWaiters.current.get(reqId) === resolve) {
					fileWaiters.current.delete(reqId);
					resolve([]);
				}
			}, 3000);
		});
	};

	useEffect(() => {
		if (!fileSearch || !fileSearch.ok) return;
		const resolve = fileWaiters.current.get(fileSearch.reqId);
		if (!resolve) return;
		fileWaiters.current.delete(fileSearch.reqId);
		resolve(fileSearch.results ?? []);
	}, [fileSearch]);

	useEffect(() => {
		const el = menuRef.current?.querySelector(".slash-item.active");
		el?.scrollIntoView({ block: "nearest" });
	}, [menuIndex, menu]);

	const refreshMenus = (value: string, cursor: number | null) => {
		menuTextRef.current = value;
		const m = value.match(/^\/([^\s]*)$/);
		if (m && ready && !groupDevices) {
			const prefix = m[1].toLowerCase();
			const matches = filterSlashCommands(allSlashCommands, prefix);
			setMenu(matches.length > 0 ? { kind: "slash", items: matches } : null);
			setMenuIndex(0);
			return;
		}
		if (cursor === null || !ready) {
			setMenu(null);
			return;
		}
		const tok = matchAtToken(value, cursor);
		if (!tok) {
			setMenu(null);
			return;
		}
		if (groupDevices) {
			const items = groupConversationHits(groupDevices, groupConversations, tok.query, t);
			setMenu(items.length ? { kind: "at", start: tok.start, end: cursor, items } : null);
			setMenuIndex(0);
			return;
		}
		let ids: { id: string; label: string }[] = [];
		try {
			ids = listPluginComposerProviders();
		} catch {
			ids = [];
		}
		const req = ++atReqRef.current;
		const snapshot = value;
		const start = tok.start;
		const query = tok.query;
		const end = start + 1 + query.length;
		const jobs: { id: string; label: string; run: () => Promise<unknown> }[] = ids.map((p) => ({
			id: p.id,
			label: p.label,
			run: () => {
				let search: ((q: string) => Promise<unknown>) | undefined;
				try {
					search = getPluginComposerProvider(p.id)?.search as ((q: string) => Promise<unknown>) | undefined;
				} catch {
					search = undefined;
				}
				if (typeof search !== "function") return Promise.resolve([]);
				return search(query);
			},
		}));
		jobs.push({
			id: "host:canvases",
			label: t("canvasTab"),
			run: async () =>
				mapCanvasHits(await searchCanvasMentions(() => appSend({ type: "canvas_list" })), query, t("canvasTab")),
		});
		if (query && typeof onSearchFiles === "function") {
			jobs.push({ id: "host:files", label: t("openFiles"), run: () => searchBuiltinFiles(query) });
		}
		let immediatePages: AtHit[] = [];
		if (capabilities.pageRef) {
			pokeBrowserControl(t);
			immediatePages = mapPageHits(t("browserControl"), getLastBrowserControlPages(), query);
			jobs.push({
				id: "host:pages",
				label: t("browserControl"),
				run: () => Promise.resolve(immediatePages),
			});
		}
		if (jobs.length === 0) {
			setMenu(null);
			return;
		}
		const skillItems = mapSkillHits(t("slashSkill"), slashCommands, query, 15, slashDesc);
		const eagerItems = mergeAtHits({ pages: immediatePages, skills: skillItems }, query, 30);
		let eagerRendered = false;
		if (eagerItems.length > 0) {
			eagerRendered = true;
			setMenu({ kind: "at", start, end, items: eagerItems });
			setMenuIndex(0);
		}
		void Promise.allSettled(
			jobs.map((j) =>
				Promise.race([
					j.run(),
					new Promise<never>((_, reject) => setTimeout(() => reject(new Error("at-mention timeout")), 2000)),
				]),
			),
		).then((results) => {
			if (atReqRef.current !== req || menuTextRef.current !== snapshot) return;
			const canvasItems: AtHit[] = [];
			const pageItems: AtHit[] = [];
			const fileItems: AtHit[] = [];
			const pluginItems: AtHit[] = [];
			results.forEach((r, i) => {
				if (r.status !== "fulfilled") return;
				if (jobs[i].id === "host:pages" && Array.isArray(r.value)) pageItems.push(...(r.value as AtHit[]));
				else if (jobs[i].id === "host:canvases" && Array.isArray(r.value)) canvasItems.push(...(r.value as AtHit[]));
				else if (jobs[i].id === "host:files") fileItems.push(...mapFileHits(jobs[i].label, r.value));
				else pluginItems.push(...normalizeAtHits(jobs[i].id, jobs[i].label, r.value));
			});
			const items = mergeAtHits(
				{ canvases: canvasItems, pages: pageItems, skills: skillItems, files: fileItems, plugins: pluginItems },
				query,
				30,
			);
			setMenu(items.length > 0 ? { kind: "at", start, end, items } : null);
			if (!eagerRendered && items.length > 0) {
				setMenuIndex(0);
			}
		});
	};

	const updateCompletions = (value: string) => refreshMenus(value, null);

	const acceptSlash = (cmd?: SlashCommandInfo) => {
		const list = menu?.kind === "slash" ? menu.items : [];
		const pick = cmd ?? list[menuIndex % Math.max(list.length, 1)];
		if (!pick) {
			setMenu(null);
			return;
		}
		const m = text.match(/^\/([^\s]*)([\s\S]*)$/);
		const rest = m ? m[2] : "";
		const next = `/${pick.name} ${rest}`;
		menuTextRef.current = next;
		setText(next);
		noteComposerEdit(next);
		setMenu(null);
		taRef.current?.focus();
	};

	const acceptAt = (hit?: AtHit, start?: number) => {
		const cur = menu?.kind === "at" ? menu : null;
		const list = cur?.items ?? [];
		const pick = hit ?? list[menuIndex % Math.max(list.length, 1)];
		const at = start ?? cur?.start;
		if (!pick || at === undefined) {
			setMenu(null);
			return;
		}
		const ta = taRef.current;
		const cursor = ta ? (ta.selectionStart ?? text.length) : text.length;
		const replaceEnd = cur?.end !== undefined && cur.end >= at ? cur.end : cursor;
		const atts = pick.attachments ?? [];
		const conversation =
			pick.providerId === "host:group-conversations"
				? groupConversations.find((item) => item.id === pick.hint)
				: undefined;
		const groupMember = groupDevices?.find((member) =>
			pick.providerId === "host:group-devices" ? member.id === pick.hint : member.id === conversation?.botId,
		);
		const rawText = pick.text ?? (groupMember ? `@${groupMember.name}` : pick.title);
		if (groupDevices && pick.providerId === "host:group-devices" && pick.hint)
			selectedGroupDevices.current.add(pick.hint);
		const insert = atts.length > 0 && !rawText.startsWith("@") ? `@${rawText} ` : `${rawText} `;
		const next = `${text.slice(0, at)}${insert}${text.slice(replaceEnd)}`;
		menuTextRef.current = next;
		setText(next);
		noteComposerEdit(next);
		if (groupMember)
			groupReferences.current.push({
				start: at,
				end: at + rawText.length,
				member: groupMember,
				conversationId: conversation?.id,
			});
		setMenu(null);
		for (const a of atts) {
			try {
				onAddPathAttachment?.({
					path: a.path,
					name: a.name ?? a.path.split("/").pop() ?? a.path,
					...(a.mode ? { mode: a.mode } : { mode: "reference" as const }),
					...(typeof a.isDir === "boolean" ? { isDir: a.isDir } : {}),
					...(a.lines ? { lines: a.lines } : {}),
					silent: true,
				});
			} catch {}
		}
		requestAnimationFrame(() => {
			const el = taRef.current;
			if (!el) return;
			el.focus();
			el.selectionStart = el.selectionEnd = at + insert.length;
		});
	};

	const acceptMenu = (item?: SlashCommandInfo | AtHit) => {
		if (!menu) return;
		if (menu.kind === "slash") acceptSlash(item as SlashCommandInfo | undefined);
		else acceptAt(item as AtHit | undefined, menu.start);
	};

	const renderSlashRows = () => {
		if (menu?.kind !== "slash") return null;
		return menu.items.map((c, i) => (
			<button
				type="button"
				key={c.name}
				className={`slash-item${i === menuIndex ? " active" : ""}`}
				onMouseEnter={() => setMenuIndex(i)}
				onClick={() => acceptMenu(c)}
			>
				<span className="slash-name">/{c.name}</span>
				<span className={`slash-source ${c.source}`}>{SOURCE_LABEL[c.source]}</span>
				<span className="slash-desc">
					{slashDesc(c)}
					{c.argumentHint && <span className="slash-hint">{slashHint(c)}</span>}
				</span>
			</button>
		));
	};

	const renderAtRows = () => {
		if (menu?.kind !== "at") return null;
		return menu.items.map((h, i) => (
			<button
				type="button"
				key={`${h.providerId}:${h.title}:${i}`}
				className={`slash-item${i === menuIndex ? " active" : ""}`}
				onMouseEnter={() => setMenuIndex(i)}
				onClick={() => acceptMenu(h)}
				title={groupDevices ? h.title : (h.hint ?? h.title)}
			>
				<span className="slash-name">@{h.title}</span>
				<span className={`slash-source ${h.providerId === "host:skills" ? "skill" : "plugin"}`}>{h.providerLabel}</span>
				{h.hint && !groupDevices && <span className="slash-desc">{h.hint}</span>}
			</button>
		));
	};

	return {
		menu,
		setMenu,
		menuIndex,
		setMenuIndex,
		menuTextRef,
		menuRef,
		refreshMenus,
		updateCompletions,
		acceptSlash,
		acceptAt,
		acceptMenu,
		renderSlashRows,
		renderAtRows,
	};
}
