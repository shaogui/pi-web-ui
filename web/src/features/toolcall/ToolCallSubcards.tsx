import { FiTerminal } from "react-icons/fi";
import { renderHighlightedCommand } from "../../bash-danger";
import { useT } from "../../i18n";
import type { DelegateField } from "../../tool-args";

export function TerminalCommand({ command }: { command: string }) {
	const t = useT();
	return (
		<div className="termline">
			<FiTerminal className="termline-icon" />
			<code>{renderHighlightedCommand(command, t)}</code>
		</div>
	);
}

export function ToolSearchDetails({ details }: { details?: unknown }) {
	const t = useT();
	const loaded = Array.isArray((details as { loaded?: unknown })?.loaded)
		? (details as { loaded: string[] }).loaded
		: [];
	if (loaded.length === 0) return null;
	return (
		<div className="tool-search-loaded-box">
			<span className="tool-search-loaded-label">{t("toolSearchLoaded")}:</span>
			<div className="tool-search-tags">
				{loaded.map((toolName) => (
					<span key={toolName} className="tool-search-tag">
						{toolName}
					</span>
				))}
			</div>
		</div>
	);
}

export function DelegateBrief({ args }: { args: Partial<Record<DelegateField | "agent" | "model", string>> }) {
	const t = useT();
	const sections: { field: DelegateField; label: string }[] = [
		{ field: "task", label: t("delegateSecTask") },
		{ field: "expected_outcome", label: t("delegateSecExpected") },
		{ field: "required_tools", label: t("delegateSecTools") },
		{ field: "must_do", label: t("delegateSecMustDo") },
		{ field: "must_not_do", label: t("delegateSecMustNotDo") },
		{ field: "context", label: t("delegateSecContext") },
	];
	const shown = sections.filter(({ field }) => args[field]?.trim());
	if (shown.length === 0) return null;
	return (
		<div className="delegate-brief">
			{shown.map(({ field, label }) => (
				<div className="delegate-sec" key={field}>
					<div className="delegate-sec-label">{label}</div>
					<div className="delegate-sec-text">{args[field]}</div>
				</div>
			))}
		</div>
	);
}
