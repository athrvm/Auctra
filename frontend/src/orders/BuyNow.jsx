import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { ActionFeedback, useAction } from "@/account/forms";
import { accountRequest } from "@/account/session";
import { money } from "@/lib/auctions";

export const ordersForAuction = id => "/account/orders?auctionId=" + encodeURIComponent(id);

export default function BuyNow({ lot }) {
  const [confirm, setConfirm] = useState(false);
  const action = useAction();
  const navigate = useNavigate();
  const total = lot.buyNowPrice + (lot.shippingCharges ?? 0);
  const destination = ordersForAuction(lot._id);
  return <div className="live-bid-controls">
    {confirm ? <>
      <p>Reserve this lot for {money(total, lot.currency)} including shipping, then complete your simulated payment.</p>
      <Button className="action" disabled={action.pending} onClick={() => action.run(async () => {
        await accountRequest("/auctions/" + lot._id + "/buy-now", { method: "POST" });
        navigate(destination);
      })}>Confirm Buy Now</Button>
      <Button className="action" variant="secondary" disabled={action.pending} onClick={() => setConfirm(false)}>Cancel</Button>
    </> : <Button className="action" variant="secondary" onClick={() => setConfirm(true)}>Buy Now {money(lot.buyNowPrice, lot.currency)}</Button>}
    <ActionFeedback action={action} />
    {action.error && <Link className="text-action" to={destination}>Check for an order</Link>}
  </div>;
}
