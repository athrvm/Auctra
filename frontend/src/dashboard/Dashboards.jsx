import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { RoleAccess } from "@/account/AccountPages";
import { useSession } from "@/account/session";
import { currentPrice, dueTime, money, statusText } from "@/lib/auctions";
import { orderStatuses } from "@/lib/orderStatus";
import { useDashboardData } from "./dashboardData";
import { noticeDetails } from "./notifications";
import "./dashboard.css";

export function DataState({ result, children }) {
  return <>
    {result.loading && <p role="status">Loading…</p>}
    {result.error && <div className="dashboard-actions">
      <p role="alert">{result.error.message}</p>
      <Button variant="secondary" className="action" onClick={result.refresh}>Try again</Button>
    </div>}
    {result.data && children}
  </>;
}

function Stats({ values }) {
  return <dl className="dashboard-stats">
    {values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>;
}

function Section({ title, id, link, children }) {
  return <section id={id} className="dashboard-section">
    <header><h2>{title}</h2>{link && <Link className="text-action" to={link[0]}>{link[1]}</Link>}</header>
    {children}
  </section>;
}

function Records({ items, empty }) {
  if (!items.length) return <p className="dashboard-muted">{empty}</p>;
  return <ul className="dashboard-records">{items.map(({ id, title, detail, aside, href }) => (
    <li key={id}>
      <div>{href ? <Link to={href}>{title}</Link> : <strong>{title}</strong>}{detail && <span>{detail}</span>}</div>
      {aside && <span>{aside}</span>}
    </li>
  ))}</ul>;
}

function OrderRecords({ orders, empty, deadlines }) {
  return <Records empty={empty} items={orders.map(order => ({
    id: order._id, title: order.title ?? "Auction order", href: "/account/orders/" + order._id,
    detail: deadlines ? "Pay by " + dueTime(order.paymentDeadline)
      : [orderStatuses[order.status], order.shipment?.trackingNumber].filter(Boolean).join(" / "),
    aside: money(order.price + order.shippingCharges, order.currency),
  }))} />;
}

function AuctionRecords({ lots, empty }) {
  return <Records empty={empty} items={lots.map(lot => ({
    id: lot._id, title: lot.title, href: "/auctions/" + lot._id,
    detail: lot.status === "SCHEDULED" ? "Starts " + dueTime(lot.startTime) : statusText(lot),
    aside: money(currentPrice(lot), lot.currency),
  }))} />;
}

function Activity({ events }) {
  return <Section title="Recent activity" link={["/account/notifications", "Open inbox"]}>
    <Records empty="Auction and order updates will appear here." items={events.map(item => {
      const { label, href } = noticeDetails(item);
      return { id: item._id, title: label, href, detail: dueTime(item.createdAt) };
    })} />
  </Section>;
}

function Buying({ data }) {
  return <>
    <Stats values={[
      ["Payments due", data.pendingPayments], ["Leading bids", data.leadingCount],
      ["Auctions won", data.won], ["Auctions lost", data.lost],
    ]} />
    <Section title="Payments due" link={["/account/orders", "View orders"]}>
      <OrderRecords orders={data.paymentsDue} deadlines empty="You have no payments due." />
    </Section>
    <Section title="Active bids">
      <Records empty="Your bids on live auctions will appear here." items={data.activeBids.map(bid => ({
        id: bid._id, title: bid.title, href: "/auctions/" + bid._id, aside: money(bid.amount),
        detail: (bid.leading ? "Leading" : "Outbid") + " / Ends " + dueTime(bid.endTime),
      }))} />
    </Section>
    <Section title="Purchase history" link={["/account/orders", "View orders"]}>
      <OrderRecords orders={data.purchaseHistory} empty="Your purchases will appear here." />
      {data.spending.length > 0 && <Stats values={data.spending.map(row => [
        "Paid spending (" + row._id + ")", money(row.total, row._id),
      ])} />}
    </Section>
    <Section title="Watchlist" link={["/watchlist", "View watchlist"]}>
      <AuctionRecords lots={data.watchlist} empty="Save an auction to see it here." />
    </Section>
    <Section title="Upcoming auctions" link={["/upcoming", "Browse upcoming"]}>
      <AuctionRecords lots={data.recommended} empty="There are no upcoming auctions right now." />
    </Section>
    <Activity events={data.activity} />
  </>;
}

const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
const percent = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 1 });

function Selling({ data }) {
  const { user } = useSession();
  const { hash } = useLocation();
  const reviews = useDashboardData("/reviews/sellers/" + user.id + "?limit=5");
  useEffect(() => {
    if (hash === "#reviews") document.getElementById("reviews")?.scrollIntoView();
  }, [hash]);
  return <>
    <Stats values={[
      ["Shipments due", data.pendingShipments], ["Live auctions", data.activeAuctions],
      ["Upcoming auctions", data.upcomingAuctions], ["Unsold listings", data.unsoldProducts],
    ]} />
    <Section title="Shipments due" link={["/account/orders", "View orders"]}>
      <OrderRecords orders={data.shipmentsDue} empty="You have no paid orders waiting to ship." />
    </Section>
    <Section title="Auction performance" link={["/account/seller/auctions", "Manage auctions"]}>
      <Stats values={[
        ["Completed auctions", data.completedAuctions], ["Bids received", data.totalBids],
        ["Peak viewers", data.peakViewers], ["Auctions with a winner", data.auctionSuccessRate === null ? "—" : percent.format(data.auctionSuccessRate)],
      ]} />
    </Section>
    <Section title="Simulated sales">
      {data.sales.length ? data.sales.map(row => (
        <Stats key={row._id} values={[
          ["Revenue (" + row._id + ")", money(row.value, row._id)], ["Paid orders", row.orders],
          ["Units sold", row.units], ["Average lot price", money(Math.round(row.averageSellingPrice), row._id)],
        ]} />
      )) : <p className="dashboard-muted">Revenue from paid orders will appear here.</p>}
      {data.revenueTrend.length > 0 && <table className="dashboard-table">
        <caption>Monthly revenue over the past year</caption>
        <thead><tr><th scope="col">Month</th><th scope="col">Revenue</th></tr></thead>
        <tbody>{data.revenueTrend.map(({ _id, revenue }) => (
          <tr key={_id.month + _id.currency}>
            <td>{monthLabel.format(new Date(_id.month + "-01T00:00:00Z"))}</td>
            <td>{money(revenue, _id.currency)}</td>
          </tr>
        ))}</tbody>
      </table>}
    </Section>
    <Section title="Top products" link={["/account/seller", "Manage listings"]}>
      <Records empty="Products with paid orders will appear here." items={data.products.map(row => ({
        id: row._id.productId + row._id.currency, title: row.title ?? "Product",
        href: row.title ? "/account/seller/listings/" + row._id.productId : null,
        aside: money(row.revenue, row._id.currency), detail: row.units + " sold",
      }))} />
    </Section>
    <Section title="Buyer reviews" id="reviews">
      <p>{data.ratings.total ? `Average ${data.ratings.average.toFixed(1)} out of 5 across ${data.ratings.total} reviews.` : "You have no buyer reviews yet."}</p>
      <DataState result={reviews}>
        {reviews.data?.items.length > 0 && <Records items={reviews.data.items.map(review => ({
          id: review._id, title: review.comment, detail: dueTime(review.createdAt), aside: review.rating + " out of 5",
        }))} />}
      </DataState>
    </Section>
    <Activity events={data.activity} />
  </>;
}

export default function Dashboards({ seller = false }) {
  const { user } = useSession();
  const allowed = seller ? user.role === "seller" : ["buyer", "seller"].includes(user.role);
  const result = useDashboardData(allowed ? "/analytics/" + (seller ? "seller" : "buyer") : null);
  if (!allowed) return seller ? <RoleAccess role="seller" /> : <p>Buying is available to buyer and seller accounts.</p>;
  return <div className="dashboard">
    <div className="dashboard-heading">
      <h1>{seller ? "Sales dashboard" : "Buying dashboard"}</h1>
      <Button variant="secondary" className="action" onClick={result.refresh}>Refresh dashboard</Button>
    </div>
    <DataState result={result}>{result.data && (seller ? <Selling data={result.data} /> : <Buying data={result.data} />)}</DataState>
  </div>;
}
