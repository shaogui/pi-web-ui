import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClientMessage, FileListing, FileSearchResult } from "../../types";
import { visibleTreeEntries } from "../../file-tree-hidden";
import { MACHINE_ROOT } from "./file-path-helpers";
import type { SearchTreeNode } from "./SearchTreeRows";

interface UseFileSearchTreeParams {
	currentPath: string;
	files: FileListing | null;
	fileSearch?: { reqId: number; ok: boolean; results: FileSearchResult[]; truncated?: boolean } | null;
	showHiddenFiles: boolean;
	panelSend: (msg: ClientMessage) => boolean | void;
}

/**
 * 管理右侧文件树过滤关键词、防抖搜索请求与匹配路径树构建。
 */
export function useFileSearchTree({
	currentPath,
	files,
	fileSearch,
	showHiddenFiles,
	panelSend,
}: UseFileSearchTreeParams) {
	const [fileFilter, setFileFilter] = useState("");
	const [pathSearching, setPathSearching] = useState(false);
	const fileSearchReqRef = useRef(0);
	const [collapsedSearchDirs, setCollapsedSearchDirs] = useState<string[]>([]);
	const fileFilterQuery = fileFilter.trim();

	useEffect(() => {
		if (fileFilterQuery === "") return;
		const timer = setTimeout(() => {
			fileSearchReqRef.current += 1;
			panelSend({ type: "search_files", reqId: fileSearchReqRef.current, query: fileFilterQuery, scope: currentPath });
		}, 300);
		return () => clearTimeout(timer);
	}, [fileFilterQuery, currentPath, panelSend]);

	const scopedSearchResults = (
		fileFilterQuery !== "" && fileSearch && fileSearch.reqId === fileSearchReqRef.current ? fileSearch.results : []
	).filter(
		(r) =>
			r.path !== currentPath &&
			(currentPath === "" ||
				currentPath === MACHINE_ROOT ||
				r.path === currentPath ||
				(currentPath === "/" ? r.path.startsWith("/") : r.path.startsWith(`${currentPath}/`))),
	);

	useEffect(() => {
		setCollapsedSearchDirs([]);
	}, [fileFilterQuery, currentPath]);

	const searchTree = useMemo(() => {
		if (fileFilterQuery === "") return [];
		const root: SearchTreeNode = { name: "", path: "", type: "dir", matched: false, children: [] };
		const scopePrefix =
			currentPath !== "" && currentPath !== MACHINE_ROOT ? (currentPath === "/" ? "/" : `${currentPath}/`) : "";
		const q = fileFilterQuery.toLowerCase();
		const insertPath = (fullPath: string, leafType: "file" | "dir") => {
			const rel =
				scopePrefix !== "" && fullPath.startsWith(scopePrefix) ? fullPath.slice(scopePrefix.length) : fullPath;
			const parts = rel.split("/").filter(Boolean);
			if (parts.length === 0) return;
			let node = root;
			let acc = scopePrefix === "" ? "" : scopePrefix === "/" ? "" : scopePrefix.slice(0, -1);
			parts.forEach((part, i) => {
				const last = i === parts.length - 1;
				acc = acc === "" ? (scopePrefix === "/" ? `/${part}` : part) : `${acc}/${part}`;
				let child = node.children.find((c) => c.name === part);
				if (!child) {
					child = { name: part, path: acc, type: last ? leafType : "dir", matched: false, children: [] };
					node.children.push(child);
				} else if (last && leafType === "dir") {
					child.type = "dir";
				}
				if (last) child.matched = true;
				node = child;
			});
		};
		if (files && files.path === currentPath) {
			for (const e of visibleTreeEntries(files.entries, showHiddenFiles)) {
				if (e.type === "file" && e.name.toLowerCase().includes(q)) insertPath(e.path, e.type);
			}
		}
		for (const r of scopedSearchResults) {
			insertPath(r.path, r.type);
		}

		const sortNodes = (n: SearchTreeNode) => {
			n.children.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1));
			n.children.forEach(sortNodes);
		};
		sortNodes(root);
		return root.children;
	}, [scopedSearchResults, currentPath, files, showHiddenFiles, fileFilterQuery]);

	const toggleSearchDir = useCallback((path: string) => {
		setCollapsedSearchDirs((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]));
	}, []);

	return {
		fileFilter,
		setFileFilter,
		pathSearching,
		setPathSearching,
		collapsedSearchDirs,
		fileFilterQuery,
		searchTree,
		toggleSearchDir,
	};
}
