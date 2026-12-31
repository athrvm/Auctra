import { useState } from "react";
import { Link, Navigate, Route, Routes, useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { Select, SelectItem } from "@/components/base/select/select";
import { addressFields } from "@/account/AccountPages";
import { AccountForm, ActionFeedback, useAction } from "@/account/forms";
import { accountGet, accountRequest, useSession } from "@/account/session";
import { dueTime, money } from "@/lib/auctions";
import { orderStatuses } from "@/lib/orderStatus";
import { useApi } from "@/lib/useApi";
import { currentPage, Pagination } from "@/pages/Catalogue";
import "./orders.css";

const home = "/account/orders";
const validId = /^[a-f0-9]{24}$/i;

function Status({ order }) {
  return <span className="order-status">{orderStatuses[order.status]}</span>;
}

function Loading({ result, children }) {
  if (result.loading) return <p role="status">Loading…</p>;
  if (result.error) return <>
    <p role="alert">{result.error.message}</p>
    {result.error.status !== 404 && <Button variant="secondary" className="action" onClick={result.refresh}>Try again</Button>}
  </>;
  return children;
}

function useOrderData(path) {
  const { user } = useSession();
  const [revision, setRevision] = useState(0);
  return { ...useApi(path, { request: accountGet, accountId: user.id, revision }),
    refresh: () => setRevision(value => value + 1) };
}

function OrderList() {
  const { user } = useSession();
  const [params] = useSearchParams();
  const auctionId = params.get("auctionId");
  const query = new URLSearchParams({ page: currentPage(params), limit: 10 });
  if (auctionId) query.set("auctionId", auctionId);
  const result = useOrderData("/orders?" + query);
  if (auctionId && result.data?.total === 1 && result.data.items.length === 1)
    return <Navigate to={home + "/" + result.data.items[0]._id} replace />;
  return <>
    <h1>Orders</h1>
    {auctionId && <Link className="text-action" to={home}>View all orders</Link>}
    <Loading result={result}>
      {result.data?.items.length ? <ul className="order-rows">
        {result.data.items.map(order => <li key={order._id}>
          <Link to={home + "/" + order._id}>
            <span><strong>{order.title ?? "Auction order"}</strong>
              <span>{order.buyerId === user.id ? "Purchase" : order.sellerId === user.id ? "Sale" : "Order"} / {dueTime(order.createdAt)}</span></span>
            <span><Status order={order} /><strong>{money(order.amount, order.currency)}</strong></span>
          </Link>
        </li>)}
      </ul> : <p>{auctionId ? "No order is available for this auction." : "Your auction purchases and sales will appear here."}</p>}
      {result.data && <Pagination {...result.data} params={params} />}
    </Loading>
  </>;
}

function Address({ address }) {
  return <address className="order-address">
    <strong>{address.recipient}</strong><br />
    {address.street}<br />
    {address.city}, {address.state} {address.postalCode}<br />
    {address.country} / {address.phone}
  </address>;
}

function Checkout({ order, checkoutId, onPaid, onAttempt }) {
  const [addressId, setAddressId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [attempt, setAttempt] = useState(() => checkoutId ? { checkoutId, shippingAddress: order.shippingAddress, amount: order.amount } : null);
  const addresses = useOrderData(attempt ? null : "/users/me/addresses");
  const [retryOutcome, setRetryOutcome] = useState(null);
  const action = useAction();
  const rows = addresses.data?.addresses ?? [];
  const selected = rows.find(address => address._id === addressId) ?? rows.find(address => address.isDefault) ?? rows[0];

  function start() {
    action.run(async () => {
      const result = await accountRequest("/payments/create", { method: "POST", data: { orderId: order._id, addressId: selected._id } });
      setAttempt(result);
    });
  }
  function pay(outcome) {
    action.run(async () => {
      setRetryOutcome(outcome);
      const result = await accountRequest("/payments/simulate", {
        method: "POST", data: { orderId: order._id, checkoutId: attempt.checkoutId, outcome },
      });
      onAttempt();
      if (result.paymentStatus !== "FAILED") {
        await onPaid();
        return "Simulated payment complete.";
      }
      setAttempt(null);
      setRetryOutcome(null);
      addresses.refresh();
      return "The simulated payment failed. You can try again before the deadline.";
    });
  }
  return <section className="order-section" aria-labelledby="checkout-heading">
    <h2 id="checkout-heading">Checkout</h2>
    <p>Test payment. No money is charged.</p>
    <p>Pay by <time dateTime={order.paymentDeadline}>{dueTime(order.paymentDeadline)}</time></p>
    {attempt ? <>
      <h3>Confirm shipping address</h3>
      <Address address={attempt.shippingAddress} />
      <p><strong>Total {money(attempt.amount, order.currency)}</strong></p>
      <div className="order-actions">
        {retryOutcome ? <Button className="action" disabled={action.pending} onClick={() => pay(retryOutcome)}>Retry same payment</Button> : <>
          <Button className="action" disabled={action.pending} onClick={() => pay("success")}>Simulate successful payment</Button>
          <Button className="action" variant="secondary" disabled={action.pending} onClick={() => pay("failure")}>Simulate failed payment</Button>
        </>}
      </div>
    </> : <>
      <Loading result={addresses}>
        {selected && <>
          <Select label="Saved delivery address" value={selected._id} onChange={setAddressId} isDisabled={action.pending} modal triggerClassName="order-select">
            {rows.map(address => <SelectItem key={address._id} id={address._id}>{address.recipient + " / " + address.street}</SelectItem>)}
          </Select>
          <Address address={selected} />
          <Button className="action" disabled={action.pending || adding} onClick={start}>Continue to payment</Button>
        </>}
        {!selected && !adding && <p>Add a delivery address to start checkout.</p>}
        {!adding && <Button className="action" variant="secondary" disabled={action.pending} onClick={() => setAdding(true)}>Add delivery address</Button>}
        {adding && <AccountForm fields={addressFields.map(field => ({ ...field, defaultValue: field.name === "country" ? "IN" : "" }))}
          submit="Save delivery address" onSubmit={async values => {
            const { addresses: updated } = await accountRequest("/users/me/addresses", { method: "POST", data: values });
            setAddressId(updated.at(-1)._id);
            setAdding(false);
            addresses.refresh();
          }}>
          <Button variant="secondary" className="action" onClick={() => setAdding(false)}>Cancel address entry</Button>
        </AccountForm>}
      </Loading>
    </>}
    {action.pending && <p role="status">Updating checkout…</p>}
    {retryOutcome && action.error && <p>Retry the same outcome to check whether the payment was recorded.</p>}
    <ActionFeedback action={action} />
  </section>;
}

function Timeline({ order }) {
  const steps = [
    ["Order placed", order.createdAt], ["Payment", order.paidAt],
    ["Shipment", order.shipment?.shippedAt], ["Delivery", order.deliveredAt],
  ];
  const closed = ["PAYMENT_EXPIRED", "REFUND_PENDING", "REFUNDED"].includes(order.status);
  return <section className="order-section">
    <h2>Order tracking</h2>
    <ol className="order-timeline">
      {steps.map(([label, when]) => <li key={label}>
        <strong>{label}</strong>
        {when ? <time dateTime={when}>{dueTime(when)}</time> : <span>{closed ? "—" : "Pending"}</span>}
      </li>)}
    </ol>
    {order.shipment?.trackingNumber && <dl className="order-totals">
      <div><dt>Carrier</dt><dd>{order.shipment.carrier}</dd></div>
      <div><dt>Tracking number</dt><dd>{order.shipment.trackingNumber}</dd></div>
    </dl>}
  </section>;
}

function OrderDetail({ initial }) {
  const { user } = useSession();
  const [data, setData] = useState(initial);
  const [confirm, setConfirm] = useState(false);
  const action = useAction();
  const { order } = data;
  const buyer = user.id === order.buyerId;
  const seller = user.role === "seller" && user.id === order.sellerId;
  const invoice = ["PAID", "SHIPPED", "DELIVERED"].includes(order.status);
  const path = "/orders/" + order._id;
  const history = useOrderData(buyer ? "/payments/history?orderId=" + order._id : null);
  const refresh = async () => setData(await accountRequest(path));

  async function update(operation, fields) {
    const result = await accountRequest(path + "/" + operation, { method: "POST", data: fields });
    setData({ order: { ...result.order, title: order.title } });
    setConfirm(false);
    return operation === "ship" ? "Shipment recorded." : "Delivery confirmed.";
  }

  function download() {
    action.run(async () => {
      const blob = await accountRequest(path + "/invoice", { responseType: "blob" });
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = "auctra-" + order._id + ".txt";
      link.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    });
  }

  return <>
    <Link className="text-action" to={home}>Back to orders</Link>
    <header className="order-header"><h1>{order.title ?? "Auction order"}</h1><Status order={order} /></header>
    <p className="order-id">Order {order._id}</p>
    <dl className="order-totals">
      <div><dt>Lot price / {order.quantity} {order.quantity === 1 ? "item" : "items"}</dt><dd>{money(order.price, order.currency)}</dd></div>
      <div><dt>Shipping</dt><dd>{money(order.shippingCharges, order.currency)}</dd></div>
      <div><dt>Total</dt><dd><strong>{money(order.amount, order.currency)}</strong></dd></div>
    </dl>
    <div className="order-actions">
      <Link className="text-action" to={"/auctions/" + order.auctionId}>View auction</Link>
      <Button className="action" variant="secondary" disabled={action.pending} onClick={() => action.run(refresh)}>Refresh order</Button>
      {invoice && <Button className="action" variant="secondary" disabled={action.pending} onClick={download}>Download test invoice</Button>}
    </div>
    <ActionFeedback action={action} />
    {buyer && order.status === "PAYMENT_PENDING" && Date.parse(order.paymentDeadline) <= Date.now() && (
      <p role="status">The payment deadline has passed.</p>
    )}
    {buyer && order.status === "PAYMENT_PENDING" && Date.parse(order.paymentDeadline) > Date.now() && (
      <Checkout order={order} checkoutId={data.checkoutId} onPaid={refresh} onAttempt={history.refresh} />
    )}
    <Timeline order={order} />
    {order.paidAt && order.shippingAddress && <section className="order-section"><h2>Shipping address</h2><Address address={order.shippingAddress} /></section>}
    {seller && order.status === "PAID" && <section className="order-section">
      <h2>Record shipment</h2>
      <AccountForm fields={[
        { name: "carrier", label: "Carrier", maxLength: 80 },
        { name: "trackingNumber", label: "Tracking number", maxLength: 100 },
      ]} action={action} submit="Mark as shipped" onSubmit={fields => update("ship", fields)} />
    </section>}
    {buyer && order.status === "SHIPPED" && <section className="order-section">
      <h2>Confirm delivery</h2>
      <p>Confirm once you have received the lot.</p>
      {confirm ? <div className="order-actions">
        <Button className="action" disabled={action.pending} onClick={() => action.run(() => update("deliver"))}>Confirm I received it</Button>
        <Button className="action" variant="secondary" disabled={action.pending} onClick={() => setConfirm(false)}>Cancel</Button>
      </div> : <Button className="action" onClick={() => setConfirm(true)}>Mark as received</Button>}
    </section>}
    {seller && order.settlement?.simulated && <p className="order-section">Simulated settlement recorded for {money(order.settlement.amount, order.settlement.currency)}.</p>}
    {buyer && <section className="order-section">
      <h2>Payment history</h2>
      <Loading result={history}>
        {history.data?.items.length ? <ul className="order-history">
          {history.data.items.map(item => <li key={item.id}>
            <strong>{({ CAPTURED: "Successful", FAILED: "Failed", REFUNDED: "Refunded" })[item.status] ?? item.status}</strong>
            <span>{money(item.amount, item.currency)} / {dueTime(item.createdAt)}</span>
          </li>)}
        </ul> : <p>No payment attempts yet.</p>}
        {history.data?.total > history.data?.items.length && <p>Showing the latest {history.data.items.length} attempts.</p>}
      </Loading>
    </section>}
  </>;
}

function OrderRoute() {
  const { id } = useParams();
  const result = useOrderData(validId.test(id) ? "/orders/" + id : null);
  if (!validId.test(id)) return <p>Order unavailable.</p>;
  return <Loading result={result}>{result.data && <OrderDetail key={id} initial={result.data} />}</Loading>;
}

export default function Orders() {
  return <div className="order-workspace"><Routes>
    <Route index element={<OrderList />} />
    <Route path=":id" element={<OrderRoute />} />
    <Route path="*" element={<p>Order unavailable.</p>} />
  </Routes></div>;
}
