import { useMemo } from "react";
import { FiCopy, FiImage } from "react-icons/fi";
import { useT } from "../../i18n";
import { formatDuration } from "./toolcall-helpers";

interface CodemodeCallItem {
	id: string;
	name: string;
	args?: string;
	status: "running" | "ok" | "error" | "cancelled";
	durationMs?: number;
	error?: string;
	cost?: number;
}

export function CodemodeCard({
	code,
	options,
	details,
	output,
}: {
	code: string;
	options?: Record<string, unknown>;
	details?: unknown;
	output?: string;
}) {
	const t = useT();
	const callDetails = details as { calls?: CodemodeCallItem[]; fullOutputPath?: string } | undefined;
	const calls = Array.isArray(callDetails?.calls) ? callDetails.calls : [];
	const fullOutputPath = typeof callDetails?.fullOutputPath === "string" ? callDetails.fullOutputPath : undefined;

	const savedImages = useMemo(() => {
		if (!output) return [];
		const regex = /\[Image saved to (.*?) \((.*?)\)\]/g;
		const list: { path: string; info: string }[] = [];
		let match: RegExpExecArray | null;
		while ((match = regex.exec(output)) !== null) {
			list.push({ path: match[1], info: match[2] });
		}
		return list;
	}, [output]);

	return (
		<div className="codemode-card">
			<div className="codemode-sec">
				<div className="codemode-sec-head">
					<span className="codemode-sec-title">{t("codemodeScript")}</span>
					{options && Object.keys(options).length > 0 && (
						<span className="codemode-options-badge">{JSON.stringify(options)}</span>
					)}
				</div>
				<pre className="codemode-code">
					<code>{code}</code>
				</pre>
			</div>

			{calls.length > 0 && (
				<div className="codemode-sec codemode-calls-sec">
					<div className="codemode-sec-head">
						<span className="codemode-sec-title">{t("codemodeNestedCalls")}</span>
						<span className="codemode-count-badge">{calls.length}</span>
					</div>
					<div className="codemode-calls-list">
						{calls.map((c, idx) => (
							<div key={c.id || idx} className={`codemode-call-item status-${c.status}`}>
								<span className="codemode-call-status">
									{c.status === "ok" ? "✓" : c.status === "error" ? "✗" : c.status === "running" ? "…" : "⊘"}
								</span>
								<span className="codemode-call-name">{c.name}</span>
								{c.args && <span className="codemode-call-args">{c.args}</span>}
								{typeof c.durationMs === "number" && (
									<span className="codemode-call-duration">{formatDuration(c.durationMs)}</span>
								)}
								{c.error && <div className="codemode-call-error">{c.error}</div>}
							</div>
						))}
					</div>
				</div>
			)}

			{savedImages.length > 0 && (
				<div className="codemode-sec codemode-images-sec">
					<div className="codemode-sec-head">
						<span className="codemode-sec-title">{t("codemodeSavedImages")}</span>
						<span className="codemode-count-badge">{savedImages.length}</span>
					</div>
					<div className="codemode-images-list">
						{savedImages.map((img, idx) => (
							<div key={idx} className="codemode-image-item">
								<FiImage className="codemode-image-icon" />
								<code className="codemode-image-path" title={img.path}>
									{img.path}
								</code>
								<span className="codemode-image-info">{img.info}</span>
								<button
									type="button"
									className="btn-ghost codemode-image-copy"
									title={t("copy")}
									onClick={(e) => {
										e.stopPropagation();
										void navigator.clipboard.writeText(img.path);
									}}
								>
									<FiCopy />
								</button>
							</div>
						))}
					</div>
				</div>
			)}

			{fullOutputPath && (
				<div className="codemode-full-output">
					<span className="codemode-sec-title">{t("codemodeFullOutput")}:</span>
					<code>{fullOutputPath}</code>
				</div>
			)}
		</div>
	);
}
