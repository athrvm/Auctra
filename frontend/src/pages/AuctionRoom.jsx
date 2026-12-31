import { RiTimeLine } from "@remixicon/react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button, ButtonLink } from "@/components/base/buttons/button";
import { Tab, TabList, TabPanel, Tabs } from "@/components/base/tabs/tabs";
import { useSession } from "@/account/session";
import BuyNow, { ordersForAuction } from "@/orders/BuyNow";
import { useApi } from "@/lib/useApi";
import { currentPrice, dueTime, money, previews, statusText } from "@/lib/auctions";
import { BidHistory, RoomBids } from "@/room/RoomBids";
import RoomChat from "@/room/RoomChat";
import RoomVideo from "@/room/RoomVideo";
import { useAuctionRoom } from "@/room/useAuctionRoom";
import { AuctionStatus } from "./Discover";
import { CatalogueBack, LotGallery, ProductFacts } from "./LotDetails";
import { WatchButton } from "./Watchlist";
import "@/room/liveRoom.css";

function useClock(active) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function countdown(seconds) {
  if (seconds <= 0) return "Closing";
  const hours = Math.floor(seconds / 3600);
  const part = value => String(value).padStart(2, "0");
  return (hours ? hours + ":" : "") + part(Math.floor(seconds / 60) % 60) + ":" + part(seconds % 60);
}

function RoomContent({ initialLot, demo, user, sessionStatus, serverTime, receivedAt }) {
  const room = useAuctionRoom(initialLot, serverTime, receivedAt, user?.id, !demo);
  const { lot } = room;
  const product = useApi(!demo && lot.productId ? "/products/" + lot.productId : null);
  const seller = useApi(!demo && lot.sellerId ? "/users/" + lot.sellerId : null);
  const live = lot.status === "LIVE";
  const upcoming = lot.status === "SCHEDULED";
  const now = useClock(!demo && (live || upcoming));
  const nextTime = live ? lot.endTime : upcoming ? lot.startTime : null;
  const seconds = nextTime ? Math.ceil((Date.parse(nextTime) - now - room.offset) / 1000) : null;
  const reachedDeadline = !demo && seconds !== null && seconds <= 0;
  const open = live && seconds > 0;
  const hosting = user?.role === "seller" && user.id === lot.sellerId;
  const mayBid = Boolean(user && ["buyer", "seller"].includes(user.role) && user.id !== lot.sellerId);
  const won = Boolean(user && lot.status === "ENDED" && (room.notice?.type === "won" || lot.winnerId === user.id));

  useEffect(() => {
    if (!reachedDeadline) return;
    const controller = new AbortController();
    void room.refresh(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [reachedDeadline, room.refresh, nextTime]);

  const sold = lot.status === "ENDED" && lot.winningPrice != null;
  let priceLabel = "Starting bid";
  if (sold) priceLabel = "Final price";
  else if (!upcoming && lot.totalBids) priceLabel = live ? "Current bid" : "Last bid";
  const timeLabel = upcoming ? "Starts at" : live ? "Time left" : "Status";
  const price = money(sold ? lot.winningPrice : currentPrice(lot), lot.currency);
  const deadline = demo && live ? "12:48" : upcoming
    ? dueTime(lot.startTime) ?? "Scheduled" : live ? countdown(seconds) : statusText(lot);
  const showVideo = open && !demo;
  const isLiveRoom = !demo && ["SCHEDULED", "LIVE", "ENDED"].includes(initialLot.status);

  return (
    <div className="frame room live-room">
      <CatalogueBack />
      <div className="room-heading">
        <h1>{lot.title}</h1>
        {demo && <p>Sample lot for the room preview</p>}
        {seller.data?.user.role === "seller" && <p>Seller <Link className="text-action" to={"/sellers/" + lot.sellerId}>{seller.data.user.name}</Link></p>}
      </div>
      {isLiveRoom && user && room.connection !== "joined" && (
        <div className="live-connection">
          <p role="status">{room.connection === "interrupted" ? room.error || "Room connection interrupted." : "Joining the auction room…"}</p>
          {room.connection === "interrupted" && <Button className="action" variant="secondary" onClick={room.reconnect}>Reconnect room</Button>}
        </div>
      )}
      {isLiveRoom && sessionStatus === "unavailable" && <p className="live-connection" role="status">Couldn’t check your sign-in. Reload the page to reconnect.</p>}
      {won && <div className="account-feedback account-notice live-win">
        <p role="status">You won this auction for {money(lot.winningPrice ?? currentPrice(lot), lot.currency)}.</p>
        <Link className="text-action" to={ordersForAuction(lot._id)}>View your order</Link>
      </div>}
      <div className="live-room-grid">
        <div className="live-room-video">
          {showVideo ? (
            <RoomVideo lot={lot} user={user} host={hosting} socket={open ? room.socket : null}
              generation={room.joinId} viewers={room.watching} />
          ) : (
            <LotGallery lot={lot} product={product.data?.product} caption={demo ? "Sample lot photograph" : undefined}>
              <AuctionStatus lot={lot} preview={demo} />
            </LotGallery>
          )}
        </div>
        <aside className="live-room-sidebar" aria-label="Bids and room chat">
          <section className="bid-panel" id="bid-panel" tabIndex={-1} aria-label="Auction price and timing">
            <div className="bid-price" aria-live="polite">
              <span>{priceLabel}</span>
              <strong>{price}</strong>
            </div>
            <div className="bid-clock">
              <span><RiTimeLine size={17} aria-hidden="true" />{timeLabel}</span>
              <strong>{deadline}</strong>
            </div>
            {lot.minimumIncrement > 0 && (
              <dl className="bid-terms">
                <div><dt>Minimum increment</dt><dd>{money(lot.minimumIncrement, lot.currency)}</dd></div>
                {lot.shippingCharges > 0 && <div><dt>Shipping</dt><dd>{money(lot.shippingCharges, lot.currency)}</dd></div>}
              </dl>
            )}
            {demo ? (
              <div className="bid-action">
                <Button className="action" disabled>Place bid</Button>
                <p>Bidding is disabled in this preview.</p>
              </div>
            ) : <RoomBids room={room} user={user} buyer={mayBid} open={open} />}
            {!demo && open && mayBid && lot.buyNowPrice && !lot.totalBids && <BuyNow lot={lot} />}
            {!demo && <WatchButton lot={lot} />}
          </section>
          {isLiveRoom && <RoomChat room={room} user={user} host={hosting} open={open} />}
        </aside>
        <section className="live-lot-info" aria-label="Lot information">
          <Tabs aria-label="Auction information">
            <TabList aria-label="Auction information">
              <Tab id="details">Lot details</Tab>
              <Tab id="bids">Bid history</Tab>
            </TabList>
            <TabPanel id="details" className="room-tab">
              <p>{lot.description || "No description was supplied for this lot."}</p>
              {lot.quantity > 1 && <p>Lot quantity: {lot.quantity}</p>}
              {showVideo && product.data?.product.images.length > 1 && <LotGallery lot={lot} product={product.data.product} />}
              {product.data?.product && (
                <>
                  <ProductFacts product={product.data.product} />
                  <Link className="text-action" to={"/products/" + lot.productId}>View product details</Link>
                </>
              )}
            </TabPanel>
            <TabPanel id="bids" className="room-tab">
              <BidHistory id={lot._id} preview={demo} currency={lot.currency} liveBids={room.bids} revision={room.revision} />
            </TabPanel>
          </Tabs>
        </section>
      </div>
      {(live || upcoming) && <div className="mobile-bid-bar">
        <div><span>{priceLabel}</span><strong>{price}</strong></div>
        <div><span>{timeLabel}</span><strong>{deadline}</strong></div>
        <ButtonLink href="#bid-panel" variant="secondary" className="action">Bid details</ButtonLink>
      </div>}
    </div>
  );
}

export default function AuctionRoom() {
  const { id } = useParams();
  const { user, status } = useSession();
  const [revision, retry] = useState(0);
  const demo = previews.find(lot => lot._id === id);
  const { data, error, loading, receivedAt } = useApi(demo ? null : "/auctions/" + encodeURIComponent(id), { revision });
  const lot = demo ?? data?.auction;
  if (!lot) return (
    <div className="frame standalone">
      <h1>{loading ? "Opening auction…" : "Auction unavailable"}</h1>
      {error && ![404, 422].includes(error.status) && <>
        <p>The auction service could not load this lot.</p>
        <Button variant="secondary" className="action" onClick={() => retry(value => value + 1)}>Try again</Button>
      </>}
      <CatalogueBack />
    </div>
  );
  return <RoomContent key={id + ":" + (user?.id ?? status)} initialLot={lot} demo={Boolean(demo)}
    user={user} sessionStatus={status} serverTime={data?.serverTime} receivedAt={receivedAt} />;
}
