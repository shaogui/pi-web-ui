import { FiCheck, FiExternalLink, FiGlobe, FiSearch, FiShare2, FiX } from "react-icons/fi";
import { isZhLocale, useI18n, useT } from "../../i18n";
import { MCP_MARKETS, type McpMarketItem } from "../../mcp-catalog";
import type { McpMarketCategoryFilter } from "./mcp-presets";

interface McpMarketTabProps {
	marketSearch: string;
	marketCategory: McpMarketCategoryFilter;
	filteredMcpMarkets: McpMarketItem[];
	copiedMarketId: string | null;
	onSearchChange: (value: string) => void;
	onCategoryChange: (category: McpMarketCategoryFilter) => void;
	onCopyMarketUrl: (id: string, url: string) => void;
}

export function McpMarketTab({
	marketSearch,
	marketCategory,
	filteredMcpMarkets,
	copiedMarketId,
	onSearchChange,
	onCategoryChange,
	onCopyMarketUrl,
}: McpMarketTabProps) {
	const t = useT();
	const { locale } = useI18n();

	const categories: Array<{ id: McpMarketCategoryFilter; label: string }> = [
		{ id: "all", label: `${t("mcpCatAll")} (${MCP_MARKETS.length})` },
		{
			id: "cn",
			label: `${t("mcpCatCn")} (${MCP_MARKETS.filter((m) => m.region === "cn").length})`,
		},
		{
			id: "marketplace",
			label: `${t("mcpCatMarketplace")} (${MCP_MARKETS.filter((m) => m.category === "marketplace").length})`,
		},
		{
			id: "community",
			label: `${t("mcpCatCommunity")} (${MCP_MARKETS.filter((m) => m.category === "community").length})`,
		},
		{
			id: "official",
			label: `${t("mcpCatOfficial")} (${MCP_MARKETS.filter((m) => m.category === "official" || m.category === "directory").length})`,
		},
	];

	return (
		<div className="mcp-market-view skill-market-view">
			<div className="mcp-market-toolbar">
				<div className="mcp-search-wrap">
					<FiSearch className="mcp-search-icon" />
					<input
						type="text"
						className="set-input mcp-search-input"
						placeholder={t("mcpMarketSearchPlaceholder")}
						value={marketSearch}
						onChange={(e) => onSearchChange(e.target.value)}
					/>
					{marketSearch && (
						<button type="button" className="mcp-search-clear" onClick={() => onSearchChange("")}>
							<FiX />
						</button>
					)}
				</div>
				<div className="mcp-category-chips">
					{categories.map((cat) => (
						<button
							key={cat.id}
							type="button"
							className={`mcp-cat-chip${marketCategory === cat.id ? " active" : ""}`}
							onClick={() => onCategoryChange(cat.id)}
						>
							{cat.label}
						</button>
					))}
				</div>
			</div>

			{filteredMcpMarkets.length === 0 ? (
				<div className="mcp-empty-card">
					<div className="mcp-empty-icon">
						<FiSearch />
					</div>
					<div className="mcp-empty-title">{t("mcpMarketEmpty")}</div>
					<button
						type="button"
						className="mcp-mini-btn"
						onClick={() => {
							onSearchChange("");
							onCategoryChange("all");
						}}
					>
						{t("mcpMarketEmptyClear")}
					</button>
				</div>
			) : (
				<div className="mcp-market-grid">
					{filteredMcpMarkets.map((market) => {
						const descText = isZhLocale(locale) ? market.descriptionZh : market.description;
						const badgeText = isZhLocale(locale) ? market.badgeZh || market.badge : market.badge || market.badgeZh;

						return (
							<div key={market.id} className="mcp-market-card skill-market-card">
								<div className="mcp-market-card-head">
									<div className="mcp-market-title-wrap">
										<span className="mcp-market-name">{market.name}</span>
										{isZhLocale(locale) && market.nameZh !== market.name && (
											<span className="mcp-market-subname">({market.nameZh})</span>
										)}
									</div>
									{badgeText && <span className="mcp-badge-official">{badgeText}</span>}
								</div>

								<p className="mcp-market-desc">{descText}</p>

								<div className="skill-market-url-row" title={market.url}>
									<FiGlobe className="skill-market-url-icon" />
									<span className="skill-market-url-text">{market.url}</span>
								</div>

								{market.tags && market.tags.length > 0 && (
									<div className="skill-market-tags">
										{market.tags.map((tag) => (
											<span key={tag} className="skill-market-tag-chip">
												#{tag}
											</span>
										))}
									</div>
								)}

								<div className="skill-market-card-actions">
									<button
										type="button"
										className="skill-market-copy-btn"
										title={market.url}
										onClick={() => onCopyMarketUrl(market.id, market.url)}
									>
										{copiedMarketId === market.id ? (
											<>
												<FiCheck />
												<span>{t("mcpMarketCopied")}</span>
											</>
										) : (
											<>
												<FiShare2 />
												<span>{t("mcpMarketCopyLink")}</span>
											</>
										)}
									</button>
									<a
										href={market.url}
										target="_blank"
										rel="noopener noreferrer"
										className="skill-market-open-btn"
										title={t("mcpMarketVisit")}
									>
										<span>{t("mcpMarketVisit")}</span>
										<FiExternalLink />
									</a>
								</div>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
}
