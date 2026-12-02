import { useEffect, useState } from "react";
import { FiAlertCircle, FiAlertTriangle, FiInfo, FiX } from "react-icons/fi";
import { isZhLocale, useI18n, useT } from "../i18n";
import { getNoticeDurationMs } from "../notice-policy";
import type { Notice } from "../use-chat";

export function NoticeToast({ notice, onDismiss }: { notice: Notice; onDismiss: (id: number) => void }) {
	const t = useT();
	const { locale } = useI18n();
	const text = !isZhLocale(locale) && notice.textEn ? notice.textEn : notice.text;
	const [paused, setPaused] = useState(false);
	useEffect(() => {
		if (paused) return;
		const timer = setTimeout(() => onDismiss(notice.id), getNoticeDurationMs(notice.level));
		return () => clearTimeout(timer);
	}, [paused, notice.id, notice.level, onDismiss]);
	const Icon = notice.level === "error" ? FiAlertCircle : notice.level === "warning" ? FiAlertTriangle : FiInfo;
	return (
		<div
			className={`notice notice-${notice.level}${paused ? " paused" : ""}`}
			role="status"
			onMouseEnter={() => setPaused(true)}
			onMouseLeave={() => setPaused(false)}
			onClick={() => {
				if (window.getSelection?.()?.toString()) return;
				onDismiss(notice.id);
			}}
		>
			<Icon className="notice-icon" />
			<span className="notice-text">{text}</span>
			<button
				type="button"
				className="notice-close"
				title={t("close")}
				onClick={(e) => {
					e.stopPropagation();
					onDismiss(notice.id);
				}}
			>
				<FiX />
			</button>
		</div>
	);
}
