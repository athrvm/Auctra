import { useEffect, useState } from "react";
import { Form } from "react-aria-components";
import { Link } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { Tab, TabList, TabPanel, Tabs } from "@/components/base/tabs/tabs";
import { ActionFeedback, useAction } from "@/account/forms";
import { accountGet } from "@/account/session";
import { money } from "@/lib/auctions";
import { useApi } from "@/lib/useApi";

const retryCodes = ["BID_UNAVAILABLE", "BID_CONFLICT", "BID_LIMIT_UNAVAILABLE"];

function toPaise(value) {
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(value)) return null;
  const [rupees, paise = ""] = value.split(".");
  const amount = Number(rupees) * 100 + Number(paise.padEnd(2, "0"));
  return amount > 0 && amount <= 1000000000000 ? amount : null;
}

export function RoomBids({ room, user, buyer, open }) {
  const { lot, socket, revision } = room;
  const [mode, setMode] = useState("bid");
  const [retryOffer, setRetryOffer] = useState(null);
  const [proxyRevision, updateProxy] = useState(0);
  const action = useAction();
  const { data: proxy } = useApi(user && buyer && lot.status === "LIVE" ? "/auctions/" + lot._id + "/proxy" : null, {
    request: accountGet, accountId: user?.id, revision: revision + proxyRevision,
  });

  useEffect(() => {
    if (!socket || !buyer) return;
    function update(data) {
      if (data.bid?.auctionId === lot._id) updateProxy(value => value + 1);
    }
    socket.on("proxy:updated", update);
    return () => socket.off("proxy:updated", update);
  }, [socket, buyer, lot._id]);

  const minimum = lot.minimumBid ?? (lot.totalBids ? lot.currentPrice + lot.minimumIncrement : lot.startingPrice);
  const available = open && room.connection === "joined";

  function send(offer, form) {
    return action.run(async () => {
      const isProxy = offer.mode === "proxy";
      try {
        const data = await room.request(isProxy ? "proxy:set" : "bid:place", {
          [isProxy ? "maximum" : "amount"]: offer.amount,
          clientRequestId: offer.id,
        });
        setRetryOffer(null);
        form?.reset();
        room.commit(data);
        room.clearOutbid(data.version);
        if (isProxy) updateProxy(value => value + 1);
        return isProxy ? "Maximum bid saved." : "Bid accepted.";
      } catch (error) {
        if (error.uncertain || retryCodes.includes(error.code)) {
          setRetryOffer(offer);
          throw new Error("We couldn’t confirm your bid. Retry to check or submit the same bid once.");
        }
        if (!["DISCONNECTED", "RATE_LIMITED", "ACCOUNT_RESTRICTED"].includes(error.code)) setRetryOffer(null);
        if (error.reply?.minimumBid) room.commit(error.reply);
        throw error;
      }
    });
  }

  function submit(event) {
    event.preventDefault();
    if (!available || retryOffer) return;
    const form = event.currentTarget;
    const amount = toPaise(new FormData(form).get("amount").trim());
    let message;
    if (amount === null) message = "Enter a positive amount with up to two decimal places.";
    else if (mode === "bid" && amount < minimum) message = "The next bid starts at " + money(minimum, lot.currency) + ".";
    else if (mode === "proxy" && proxy?.maximum != null && amount <= proxy.maximum) message = "Enter a maximum above your saved limit.";
    if (message) return action.run(() => { throw new Error(message); });
    return send({ amount, id: crypto.randomUUID(), mode }, form);
  }

  if (!open) return <p className="live-note">{lot.status === "SCHEDULED" ? "Bidding opens when the auction starts." : "Bidding is closed."}</p>;
  if (!user) return <Link className="text-action live-signin" to="/login" state={{ from: "/auctions/" + lot._id }}>Sign in to bid</Link>;
  if (!buyer) return <p className="live-note">{lot.sellerId === user.id ? "You’re hosting this auction." : "You can watch the auction from this account."}</p>;

  return (
    <div className="live-bid-controls">
      <div className="live-next-bid"><span>Next bid</span><strong>{money(minimum, lot.currency)}</strong></div>
      {retryOffer ? (
        <div className="live-bid-form">
          <p>{retryOffer.mode === "proxy" ? "Maximum" : "Bid"} {money(retryOffer.amount, lot.currency)}</p>
          <Button className="action" disabled={!available || action.pending} onClick={() => send(retryOffer)}>Retry same bid</Button>
        </div>
      ) : (
        <Tabs aria-label="Bid type" selectedKey={mode} onSelectionChange={setMode}>
          <TabList aria-label="Bid type">
            <Tab id="bid" isDisabled={action.pending}>Bid</Tab>
            <Tab id="proxy" isDisabled={action.pending}>Max bid</Tab>
          </TabList>
          {["bid", "proxy"].map(type => (
            <TabPanel key={type} id={type}>
              <Form className="account-form live-bid-form" onSubmit={submit}>
                {type === "proxy" && <p>Auctra bids for you up to your private limit. {proxy?.maximum != null && `Your limit is ${money(proxy.maximum, lot.currency)}.`}</p>}
                <Input label={type === "proxy" ? "Maximum bid (₹)" : "Your bid (₹)"} name="amount" inputMode="decimal"
                  isRequired isDisabled={!available || action.pending} maxLength={14} fieldClassName="account-field" />
                <Button className="action" type="submit" disabled={!available || action.pending}>
                  {action.pending ? "Submitting…" : type === "proxy" ? "Set maximum bid" : "Place bid"}
                </Button>
              </Form>
            </TabPanel>
          ))}
        </Tabs>
      )}
      <ActionFeedback action={action} />
      {room.notice?.type === "outbid" && <p className="account-feedback account-error" role="status">You were outbid.</p>}
    </div>
  );
}

export function BidHistory({ id, preview, currency, liveBids, revision }) {
  const { data, error, loading } = useApi(preview ? null : "/auctions/" + id + "/bids?limit=10", { revision });
  if (preview) return <p>Bid history appears here for published lots.</p>;
  const byId = new Map((data?.bids ?? []).concat(liveBids).map(bid => [bid.id, bid]));
  const bids = [...byId.values()].sort((a, b) => b.sequenceNumber - a.sequenceNumber).slice(0, 10);
  if (!bids.length && loading) return <p role="status">Loading bid history…</p>;
  if (!bids.length && error) return <p role="status">Bid history is unavailable right now.</p>;
  if (!bids.length) return <p>There are no bids yet.</p>;
  return <ol className="bid-list">{bids.map(bid => <li key={bid.id}>
    <span>{bid.bidderName || "Bidder"} <small>· Bid {bid.sequenceNumber}</small></span><strong>{money(bid.amount, currency)}</strong>
  </li>)}</ol>;
}
