import { useState } from "react";
import { Form } from "react-aria-components";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { RouteButton } from "@/components/RouteButton";
import { Input } from "@/components/base/input/input";
import { ActionFeedback, useAction } from "@/account/forms";
import { accountRequest, useSession } from "@/account/session";
import { currentPrice, dueTime, money } from "@/lib/auctions";
import { currentPage, Pagination } from "@/pages/Catalogue";
import { BidHistory } from "@/room/RoomBids";
import { mergeLot, useAuctionRoom } from "@/room/useAuctionRoom";
import { AuctionForm } from "./AuctionForm";
import { auctionPath, listingPath, SellerBack, SellerLoad, SellerStatus, sellerHome, useSellerData, validId } from "./sellerControls";

const auctionsPath = sellerHome + "/auctions";
const canUseProduct = product => product && ["published", "in-auction"].includes(product.status) &&
  product.available > 0 && product.images.length > 0;

export function SellerAuctions() {
  const [params] = useSearchParams();
  const result = useSellerData("/auctions/me?page=" + currentPage(params) + "&limit=10");
  const auctions = result.data?.auctions;
  return (
    <>
      <header className="seller-heading">
        <h1>Auctions</h1>
        <RouteButton to={sellerHome} className="action" variant="secondary">Choose a listing</RouteButton>
      </header>
      {auctions ? (
        <>
          {auctions.length ? (
            <ul className="seller-records">
              {auctions.map(auction => (
                <li key={auction._id}>
                  <Link className="seller-auction-row" to={auctionPath(auction._id)}>
                    <span className="seller-row-title">
                      <strong>{auction.title}</strong>
                      <span>{auction.startTime ? dueTime(auction.startTime) : money(auction.startingPrice, auction.currency) + " starting bid"}</span>
                    </span>
                    <SellerStatus value={auction.status} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="seller-state" role="status">{result.data.page > 1 ? "There are no auctions on this page." : "Choose a published listing with available stock to create an auction."}</p>}
          <Pagination {...result.data} params={params} />
        </>
      ) : <SellerLoad result={result} loading="Loading your auctions…" />}
    </>
  );
}

export function NewAuction() {
  const { productId } = useParams();
  const { user } = useSession();
  const result = useSellerData(validId.test(productId) ? "/products/" + productId : null);
  const product = result.data?.product;
  const action = useAction();
  const navigate = useNavigate();
  if (product?.seller !== user.id) {
    return <><SellerBack /><SellerLoad result={result} loading="Loading the listing…" missing="Listing unavailable." /></>;
  }

  return (
    <>
      <SellerBack to={listingPath(product.id)}>Back to listing</SellerBack>
      <header className="seller-heading"><h1>New auction</h1></header>
      {canUseProduct(product) ? (
        <AuctionForm product={product} action={action} onSave={data => action.run(async () => {
          const { auction } = await accountRequest("/auctions", { method: "POST", data: { ...data, productId: product.id } });
          navigate(auctionPath(auction._id), { replace: true });
        })} />
      ) : <p className="seller-state">Choose a published listing with photos and available stock.</p>}
    </>
  );
}

function localDateTime(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function AuctionActions({ auction, dirty, locked, canStart, onChange }) {
  const [intent, setIntent] = useState(null);
  const [localError, setLocalError] = useState("");
  const draft = auction.status === "DRAFT";
  const scheduled = auction.status === "SCHEDULED";

  function submitSchedule(event) {
    event.preventDefault();
    const time = new Date(new FormData(event.currentTarget).get("startTime"));
    if (!Number.isFinite(time.getTime()) || time <= new Date()) {
      setLocalError("Choose a future start time.");
      return;
    }
    setLocalError("");
    onChange("schedule", { startTime: time.toISOString() });
  }

  function submitCancel(event) {
    event.preventDefault();
    const reason = new FormData(event.currentTarget).get("reason").trim();
    onChange("cancel", reason ? { reason } : {});
  }

  if (!draft && !scheduled) return null;

  return (
    <section className="seller-section" aria-labelledby="seller-auction-timing">
      <h2 id="seller-auction-timing">Auction timing</h2>
      {dirty && <p>Save your auction settings before scheduling or starting.</p>}
      {draft && canStart && (
        <>
          <Form className="account-form seller-form" onSubmit={submitSchedule}>
            <Input label="Start time (local)" name="startTime" type="datetime-local" isRequired isDisabled={locked || dirty}
              defaultValue={localDateTime(auction.startTime)} fieldClassName="account-field" />
            {localError && <p role="alert" className="account-feedback account-error">{localError}</p>}
            <div className="seller-actions">
              <Button className="action" type="submit" disabled={locked || dirty}>Schedule auction</Button>
              {intent !== "start" && (
                <Button className="action" variant="secondary" disabled={locked || dirty} onClick={() => setIntent("start")}>Start now</Button>
              )}
            </div>
          </Form>
          {intent === "start" && (
            <div className="seller-confirm">
              <p>Starting now reserves the lot and opens bidding immediately.</p>
              <div className="seller-actions">
                <Button className="action" disabled={locked || dirty} onClick={() => onChange("start")}>Confirm start now</Button>
                <Button className="action" variant="secondary" disabled={locked} onClick={() => setIntent(null)}>Keep as draft</Button>
              </div>
            </div>
          )}
        </>
      )}
      {scheduled && <p>Starts {dueTime(auction.startTime)}. Cancelling releases the reserved stock.</p>}
      {intent === "cancel" ? (
        <Form className="account-form seller-form seller-confirm" onSubmit={submitCancel}>
          <Input label="Cancellation reason (optional)" name="reason" maxLength={300} fieldClassName="account-field" />
          <div className="seller-actions">
            <Button className="action" variant="danger" type="submit" disabled={locked}>Confirm cancellation</Button>
            <Button className="action" variant="secondary" disabled={locked} onClick={() => setIntent(null)}>Keep auction</Button>
          </div>
        </Form>
      ) : (
        <div><Button className="action" variant="secondary" disabled={locked} onClick={() => setIntent("cancel")}>Cancel auction</Button></div>
      )}
    </section>
  );
}

function AuctionEditor({ initial }) {
  const [savedAuction, setSavedAuction] = useState(initial);
  const { user } = useSession();
  const room = useAuctionRoom(savedAuction, null, null, user.id, true);
  const auction = mergeLot(savedAuction, room.lot);
  const [dirty, setDirty] = useState(false);
  const [area, setArea] = useState(null);
  const product = useSellerData("/products/" + auction.productId);
  const action = useAction();
  const path = "/auctions/" + auction._id;
  const settingsEditable = auction.status === "DRAFT";
  const canUse = canUseProduct(product.data?.product);
  const listing = product.data?.product;
  const coverAvailable = listing?.images.some(image => image.id === auction.thumbnailId);
  const canStart = canUse && coverAvailable && auction.quantity <= listing.available;

  function mutate(section, task) {
    setArea(section);
    action.run(async () => {
      const { auction: next } = await task();
      setSavedAuction(next);
      setDirty(false);
      return section === "settings" ? "Auction settings saved." : "Auction status updated.";
    });
  }

  return (
    <>
      <SellerBack to={auctionsPath}>Back to auctions</SellerBack>
      <header className="seller-heading"><h1>{auction.title}</h1><SellerStatus value={auction.status} /></header>
      <div className="seller-actions">
        {listing && <Link className="text-action" to={listingPath(auction.productId)}>View source listing</Link>}
        {auction.status !== "DRAFT" && <Link className="text-action" to={path}>{auction.status === "LIVE" ? "Open live room" : "View auction page"}</Link>}
        {["SCHEDULED", "LIVE"].includes(auction.status) && (
          <Button className="action" variant="secondary" disabled={action.pending}
            onClick={() => mutate("status", () => accountRequest(path))}>Refresh status</Button>
        )}
      </div>
      <p className="seller-muted" role="status">{room.connection === "joined"
        ? "Live updates connected."
        : ["SCHEDULED", "LIVE"].includes(auction.status)
          ? "Connecting live updates. Auction status is checked automatically while reconnecting."
          : ""}</p>
      <dl className="seller-summary">
        <div><dt>{auction.totalBids ? "Current bid" : "Starting bid"}</dt><dd>{money(currentPrice(auction), auction.currency)}</dd></div>
        <div><dt>Quantity</dt><dd>{auction.quantity}</dd></div>
        <div><dt>Total bids</dt><dd>{auction.totalBids}</dd></div>
        {auction.startTime && <div><dt>Start</dt><dd>{dueTime(auction.startTime)}</dd></div>}
        {auction.endTime && <div><dt>End</dt><dd>{dueTime(auction.endTime)}</dd></div>}
        {auction.outcome && <div><dt>Outcome</dt><dd>{auction.outcome === "UNSOLD" ? "Unsold" : "Sold"}</dd></div>}
      </dl>
      {auction.status !== "DRAFT" && <section className="seller-section" aria-labelledby="seller-bids-heading">
        <h2 id="seller-bids-heading">Bid history</h2>
        <BidHistory id={auction._id} currency={auction.currency} liveBids={room.bids} revision={room.revision} />
      </section>}
      {area === "status" && <ActionFeedback action={action} />}
      {settingsEditable && canUse && !canStart && (
        <p className="seller-muted">{coverAvailable
          ? "Update the lot quantity to match the available stock before scheduling or starting."
          : "Save a replacement auction cover before scheduling or starting."}</p>
      )}
      <AuctionActions key={auction.status} auction={auction} dirty={dirty} locked={action.pending}
        canStart={canStart} onChange={(operation, data) => mutate("status", () => accountRequest(path + "/" + operation, { method: "POST", data }))} />
      {settingsEditable ? (
        <section className="seller-section" aria-labelledby="seller-auction-settings">
          <h2 id="seller-auction-settings">Auction settings</h2>
          {!listing ? <SellerLoad result={product} loading="Loading the source listing…" /> :
            canUse ? (
              <AuctionForm auction={auction} product={listing} locked={action.pending} action={area === "settings" ? action : null}
                onDirty={setDirty} onSave={data => mutate("settings", () => accountRequest(path, { method: "PATCH", data }))} />
            ) : <p>Restore published status, a photo, and available stock on the source listing to continue.</p>}
        </section>
      ) : (
        <section className="seller-section" aria-labelledby="seller-auction-terms">
          <h2 id="seller-auction-terms">Auction settings</h2>
          <dl className="product-facts">
            <div><dt>Visibility</dt><dd>{auction.visibility === "public" ? "Public" : "Unlisted"}</dd></div>
            <div><dt>Duration</dt><dd>{auction.durationSeconds} seconds</dd></div>
            <div><dt>Minimum increment</dt><dd>{money(auction.minimumIncrement, auction.currency)}</dd></div>
            <div><dt>Reserve price</dt><dd>{money(auction.reservePrice, auction.currency)}</dd></div>
            <div><dt>Buy Now price</dt><dd>{money(auction.buyNowPrice, auction.currency)}</dd></div>
            <div><dt>Shipping charge</dt><dd>{money(auction.shippingCharges, auction.currency)}</dd></div>
            <div><dt>Late bid extension</dt><dd>{auction.antiSniping?.enabled
              ? auction.antiSniping.extensionSeconds + " seconds added for bids in the last " + auction.antiSniping.windowSeconds + " seconds"
              : "Off"}</dd></div>
          </dl>
        </section>
      )}
      {auction.history?.length > 0 && (
        <section className="seller-section" aria-labelledby="seller-history-heading">
          <h2 id="seller-history-heading">Status history</h2>
          <ol className="seller-history">
            {auction.history.map((entry, index) => (
              <li key={index}>
                <SellerStatus value={entry.status} /><time dateTime={entry.at}>{dueTime(entry.at)}</time>
                {entry.reason && <p>{entry.reason}</p>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}

export function SellerAuction() {
  const { id } = useParams();
  const { user } = useSession();
  const result = useSellerData(validId.test(id) ? "/auctions/" + id : null);
  const auction = result.data?.auction;
  if (auction?.sellerId === user.id) return <AuctionEditor key={id} initial={auction} />;
  return <><SellerBack to={auctionsPath}>Back to auctions</SellerBack><SellerLoad result={result} loading="Loading auction…" missing="Auction unavailable." /></>;
}
