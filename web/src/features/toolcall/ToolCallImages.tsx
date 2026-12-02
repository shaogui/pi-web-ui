import { appResourceCrossOrigin, appResourceUrl } from "../../base-url";
import { useT } from "../../i18n";
import { openImageLightbox } from "../../image-lightbox-bridge";
import type { UiImageBlock } from "../../types";

export function ToolCallImages({ images }: { images: UiImageBlock[] }) {
	const t = useT();
	if (images.length === 0) return null;

	return (
		<div className="toolcall-images">
			{images.map((img, i) => {
				const src = (img.dataUrl as string).startsWith("/")
					? appResourceUrl(img.dataUrl as string)
					: (img.dataUrl as string);
				return (
					<button
						key={i}
						type="button"
						className="toolcall-image"
						title={t("toolImageZoom")}
						aria-label={t("toolImageZoom")}
						onClick={(e) => {
							e.stopPropagation();
							openImageLightbox({ src, alt: `tool result image ${i + 1}` });
						}}
					>
						<img
							crossOrigin={appResourceCrossOrigin(src)}
							src={src}
							loading="lazy"
							decoding="async"
							alt={`tool result image ${i + 1}`}
						/>
					</button>
				);
			})}
		</div>
	);
}
