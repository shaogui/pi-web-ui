import { buildSideRows, isDiffMetaLine, type SideCell } from "./scm-helpers";

export function renderDiff(text: string) {
	const lines = text.split("\n");
	return (
		<pre className="scm-diff-pre">
			{lines.map((ln, i) => {
				let cls = "";
				if (isDiffMetaLine(ln)) {
					cls = "hdr";
				} else if (ln.startsWith("@@")) {
					cls = "hunk";
				} else if (ln.startsWith("+")) {
					cls = "add";
				} else if (ln.startsWith("-")) {
					cls = "del";
				}
				return (
					<div key={i} className={`scm-diff-line ${cls}`}>
						{ln || " "}
					</div>
				);
			})}
		</pre>
	);
}

function renderSideCell(cell: SideCell, showNos: boolean, key: string | number) {
	if (cell.kind === "empty") {
		return <div key={key} style={{ flex: 1, minWidth: 0 }} />;
	}
	const bg = cell.kind === "del" ? "var(--red-soft)" : cell.kind === "add" ? "var(--green-soft)" : "transparent";
	const fg = cell.kind === "del" ? "var(--red)" : cell.kind === "add" ? "var(--green)" : "var(--text-dim)";
	const sign = cell.kind === "del" ? "-" : cell.kind === "add" ? "+" : " ";
	return (
		<div
			key={key}
			style={{
				flex: 1,
				minWidth: 0,
				display: "flex",
				gap: 6,
				padding: "0 6px",
				borderRadius: 4,
				background: bg,
				color: fg,
				fontFamily: "var(--mono)",
				fontSize: "12.5px",
				lineHeight: 1.55,
			}}
		>
			{showNos && (
				<span
					style={{
						flexShrink: 0,
						width: 30,
						textAlign: "right",
						color: "var(--text-faint)",
						userSelect: "none",
					}}
				>
					{cell.no ?? ""}
				</span>
			)}
			<span style={{ flex: 1, minWidth: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
				{`${sign}${cell.text}` || " "}
			</span>
		</div>
	);
}

export function renderSideBySide(text: string, showNos: boolean) {
	const rows = buildSideRows(text);
	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 2, paddingBottom: 8 }}>
			{rows.map((row, i) => {
				if (row.kind !== "pair") {
					return (
						<div key={i} className={`scm-diff-line ${row.kind === "hunk" ? "hunk" : "hdr"}`}>
							{row.text || " "}
						</div>
					);
				}
				return (
					<div key={i} style={{ display: "flex", gap: 8, padding: "0 14px" }}>
						{renderSideCell(row.left, showNos, `l${i}`)}
						{renderSideCell(row.right, showNos, `r${i}`)}
					</div>
				);
			})}
		</div>
	);
}
