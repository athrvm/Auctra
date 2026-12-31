import { RiArrowLeftLine, RiUser3Line } from "@remixicon/react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { useApi } from "@/lib/useApi";
import { AuctionResults, objectId } from "./Catalogue";
import { LotImage } from "./Discover";

export function CatalogueBack() {
  return <Link className="text-action" to="/explore"><RiArrowLeftLine aria-hidden="true" /> Explore auctions</Link>;
}

export function LotGallery({ lot, product, children, caption }) {
  const [selected, select] = useState(null);
  const images = product?.images ?? [];
  const active = images.find(image => image.id === (selected ?? lot.thumbnailId)) ?? images[0];
  const shown = active ? { ...lot, image: active.url } : lot;
  return (
    <figure className="room-media">
      <div className="room-photo">
        <LotImage key={shown.image ?? shown.thumbnailUrl} lot={shown}
          alt={active ? lot.title + ", photo " + (images.indexOf(active) + 1) : lot.title} />
        {children}
      </div>
      {images.length > 1 && (
        <ul className="gallery-thumbnails" aria-label="Lot photographs">
          {images.map((image, index) => (
            <li key={image.id}>
              <Button className="gallery-thumbnail" variant="secondary" aria-label={"View photo " + (index + 1)}
                aria-pressed={image.id === active?.id} onClick={() => select(image.id)}>
                <img src={image.thumbnail} alt="" loading="lazy" width="80" height="56" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

export function ProductFacts({ product }) {
  const facts = [
    ["Condition", product.condition?.replace("-", " ")],
    ["Brand", product.brand],
    ["Shipping", product.shipping],
    ...(product.specifications ?? []).map(({ name, value }) => [name, value]),
  ].filter(([, value]) => value);

  if (!facts.length) return null;
  return <dl className="product-facts">
    {facts.map(([name, value], index) => <div key={index}><dt>{name}</dt><dd>{value}</dd></div>)}
  </dl>;
}

function DetailState({ loading, unavailable }) {
  return (
    <div className="frame catalogue">
      <CatalogueBack />
      <h1>{loading ? "Loading details…" : unavailable}</h1>
    </div>
  );
}

export function ProductPage() {
  const { id } = useParams();
  const { data, loading } = useApi(objectId.test(id) ? "/products/" + id : null);
  const product = data?.product;
  if (!product) return <DetailState loading={loading} unavailable="Product unavailable" />;

  return (
    <div className="frame room">
      <CatalogueBack />
      <div className="room-heading"><h1>{product.title}</h1></div>
      <div className="room-grid product-grid">
        <LotGallery key={id} lot={product} product={product} />
        <section className="product-panel">
          <h2>Product details</h2>
          {product.description && <p>{product.description}</p>}
          <ProductFacts product={product} />
          <Link className="text-action" to={"/sellers/" + product.seller}>View seller profile</Link>
        </section>
      </div>
    </div>
  );
}

export function SellerPage() {
  const { id } = useParams();
  const { data, loading } = useApi(objectId.test(id) ? "/users/" + id : null);
  const seller = data?.user;
  const [brokenAvatar, setBrokenAvatar] = useState(null);
  if (seller?.role !== "seller") return <DetailState loading={loading} unavailable="Seller unavailable" />;

  return (
    <div className="frame catalogue">
      <CatalogueBack />
      <header className="seller-profile">
        {seller.avatarUrl && brokenAvatar !== seller.avatarUrl
          ? <img className="seller-avatar" src={seller.avatarUrl} alt="" width="72" height="72" onError={() => setBrokenAvatar(seller.avatarUrl)} />
          : <span className="seller-avatar" aria-hidden="true"><RiUser3Line size={28} /></span>}
        <div>
          <h1>{seller.name}</h1>
          {seller.bio && <p>{seller.bio}</p>}
        </div>
      </header>
      <AuctionResults key={id} endpoint="/auctions" title="Auctions from this seller" seller={seller.id}
        emptyMessage="This seller has no live or upcoming public auctions." />
    </div>
  );
}

export function AuctionHelp() {
  return (
    <article className="frame catalogue auction-help">
      <h1>How auctions work</h1>
      <section><h2>Find a lot</h2><p>Use <Link to="/explore">Explore auctions</Link> to search live and upcoming lots. Open a lot to check its photographs, condition, shipping details and timing.</p></section>
      <section><h2>Keep track</h2><p>Sign in to add a live or upcoming lot to your <Link to="/watchlist">watchlist</Link>. Saving a lot is separate from bidding.</p></section>
      <section><h2>Understand the price</h2><p>The starting bid is the opening price. Once bids come in, the lot shows its current bid and the minimum increment for the next bid. Shipping may cost extra.</p></section>
      <section><h2>Bid and pay</h2><p>Sign in to place a bid or set a private maximum while the auction is live. The room updates when a bid is accepted and tells you if you win. Auctra’s checkout uses simulated payments.</p></section>
    </article>
  );
}
