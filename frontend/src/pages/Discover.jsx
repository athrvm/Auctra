import { ArrowRight, CameraOff, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { RouteButton } from "@/components/RouteButton";
import { useApi } from "@/lib/useApi";
import { currentPrice, dueTime, money, previews, statusText } from "@/lib/auctions";

export default function Discover() {
  const { data, error, loading } = useApi("/auctions?limit=12");
  const fallback = Boolean(error || (data && data.auctions.length === 0));
  const lots = fallback ? previews : data?.auctions ?? [];
  const featured = lots.find(lot => lot.status === "LIVE") ?? lots[0];

  return (
    <div className="frame">
      <section className="discover-hero" aria-labelledby="discover-title">
        {featured ? (
          <Link to={`/auctions/${featured._id}`} className="featured-lot">
            <div className="featured-photo">
              <LotImage key={featured._id} lot={featured} alt="" />
              <AuctionStatus lot={featured} preview={fallback} />
            </div>
            <div className="featured-caption">
              <div>
                <span className="featured-label">Featured lot</span>
                <strong>{featured.title}</strong>
              </div>
              <ChevronRight aria-hidden="true" size={19} />
            </div>
          </Link>
        ) : <div className="featured-placeholder" aria-hidden="true" />}
        <div className="hero-copy">
          <span className="featured-label">{featured ? (fallback ? "Auction preview" : "Featured auction") : "Discover Auctra"}</span>
          <h1 id="discover-title">{featured?.title || "Find your next lot."}</h1>
          <p>{featured?.description || "Explore live auctions, discover upcoming lots and find something worth bidding for."}</p>
          {featured && <div className="hero-price"><span>{featured.totalBids ? "Current bid" : "Starting bid"}</span><strong>{money(currentPrice(featured), featured.currency)}</strong></div>}
          <RouteButton to={featured ? `/auctions/${featured._id}` : "/explore"} className="action" trailingIcon={ArrowRight}>
            {featured?.status === "LIVE" ? (fallback ? "View room preview" : "Watch live") : "View auction"}
          </RouteButton>
        </div>
      </section>

      <section className="lot-section" id="lots" aria-labelledby="lots-title" aria-busy={loading || undefined}>
        <div className="section-heading">
          <div>
            <h2 id="lots-title">Explore auctions</h2>
            {loading && <p role="status">Loading auctions…</p>}
            {fallback && (
              <p>{error ? "Auction service unavailable." : "No auctions in this view yet."} Showing sample lots.</p>
            )}
          </div>
          <Link className="text-action" to="/live">Browse live auctions <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
        {lots.length > 0 && <LotGrid lots={lots} preview={fallback} heading="h3" />}
      </section>
    </div>
  );
}

export function LotGrid({ lots, preview, renderAction, heading: Heading = "h2" }) {
  return (
    <ul className="lot-grid">
      {lots.map(lot => (
        <li key={lot._id}>
          <Link className="lot-card" to={`/auctions/${lot._id}`}>
            <div className="lot-photo">
              <LotImage lot={lot} lazy alt="" />
              <AuctionStatus lot={lot} preview={preview} />
            </div>
            <div className="lot-caption">
              {lot.category && <span className="lot-category">{lot.category}</span>}
              <Heading>{lot.title}</Heading>
              <div className="card-price">
                <span>{lot.status === "SCHEDULED" || !lot.totalBids ? "Starting bid" : "Current bid"}</span>
                <strong>{money(currentPrice(lot), lot.currency)}</strong>
              </div>
              {lot.status === "SCHEDULED" && lot.startTime && <p>Starts {dueTime(lot.startTime)}</p>}
            </div>
          </Link>
          {renderAction?.(lot)}
        </li>
      ))}
    </ul>
  );
}

export function AuctionStatus({ lot, preview }) {
  return <span className="lot-status" data-live={lot.status === "LIVE"}>{statusText(lot, preview)}</span>;
}

export function LotImage({ lot, lazy = false, alt = lot.title }) {
  const source = lot.image || lot.thumbnailUrl;
  const [unavailable, setUnavailable] = useState(null);
  return source && source !== unavailable ? (
    <img src={source} alt={alt} loading={lazy ? "lazy" : "eager"}
      width="768" height="512" onError={() => setUnavailable(source)} />
  ) : <CameraOff className="image-fallback" aria-hidden="true" />;
}
