import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { AccountForm, ActionFeedback, useAction } from "@/account/forms";
import { accountRequest } from "@/account/session";
import { useDashboardData } from "@/dashboard/dashboardData";
import { DataState } from "@/dashboard/Dashboards";
import { dueTime, money } from "@/lib/auctions";
import { orderStatuses } from "@/lib/orderStatus";
import { adminHome, AdminLink, AdminPageHeader, CaseRows, useCaseList, validId } from "./adminShared";

const statusNames = { OPEN: "Open", REVIEWED: "Reviewed", RESOLVED: "Resolved", DISMISSED: "Dismissed" };

export function AdminCaseList({ report }) {
  const section = report ? "reports" : "disputes";
  const endpoint = report ? "/listing-reports" : "/disputes";
  const options = [["OPEN", "Open"], [report ? "REVIEWED" : "RESOLVED", report ? "Reviewed" : "Resolved"],
    ["DISMISSED", "Dismissed"], ["all", "All cases"]];
  const { result, filter, pagination } = useCaseList(endpoint, options, "OPEN");
  return <>
    <AdminPageHeader title={report ? "Listing reports" : "Disputes"} refresh={result.refresh} />
    <div className="admin-case-filter">{filter}</div>
    <DataState result={result}>{result.data && <>
      <CaseRows empty={report ? "No listing reports match this view." : "No disputes match this view."}
        items={result.data.items.map(item => ({
          id: item._id, title: item.reason.length > 108 ? item.reason.slice(0, 105) + "…" : item.reason,
          detail: dueTime(item.createdAt), status: statusNames[item.status ?? "OPEN"],
          href: adminHome + "/" + section + "/" + item._id,
        }))} />
      {pagination}
    </>}</DataState>
  </>;
}

function CaseDecision({ report, endpoint, onChange }) {
  const [decision, setDecision] = useState(null);
  const primary = report ? "REVIEWED" : "RESOLVED";
  return <section className="admin-section">
    <h2>Record a decision</h2>
    {decision ? <AccountForm fields={[{ name: "resolution", label: "Decision reason", maxLength: 1000, multiline: report }]}
      submit={decision === "DISMISSED" ? "Confirm dismissal" : report ? "Confirm review" : "Confirm resolution"}
      onSubmit={async ({ resolution }) => {
        await accountRequest(endpoint, { method: "PATCH", data: { status: decision, resolution } });
        onChange();
      }}>
      <Button className="action" variant="secondary" onClick={() => setDecision(null)}>Cancel</Button>
    </AccountForm> : <div className="admin-actions">
      <Button className="action" onClick={() => setDecision(primary)}>{report ? "Mark reviewed" : "Resolve dispute"}</Button>
      <Button className="action" variant="secondary" onClick={() => setDecision("DISMISSED")}>{report ? "Dismiss report" : "Dismiss dispute"}</Button>
    </div>}
  </section>;
}

function DecisionSummary({ item, report }) {
  return <section className="admin-section">
    <h2>Decision</h2>
    <p>{statusNames[item.status]} {dueTime(item.reviewedAt ?? item.resolvedAt)}</p>
    {item.resolution && <p className="admin-note">{item.resolution}</p>}
    {(report ? item.reviewedBy : item.resolvedBy) && (
      <AdminLink section="users" id={report ? item.reviewedBy : item.resolvedBy}>View reviewing administrator</AdminLink>
    )}
  </section>;
}

export function ReportDetail() {
  const { id } = useParams();
  const endpoint = validId.test(id) ? "/listing-reports/" + id : null;
  const result = useDashboardData(endpoint);
  const { report, product, reporter } = result.data ?? {};
  return <>
    <AdminLink section="reports">Back to reports</AdminLink>
    <AdminPageHeader title="Listing report" refresh={endpoint && result.refresh} />
    {!endpoint && <p>Report unavailable.</p>}
    <DataState result={result}>{report && <>
      <dl className="admin-facts">
        <div><dt>Status</dt><dd>{statusNames[report.status ?? "OPEN"]}</dd></div>
        <div><dt>Reported</dt><dd>{dueTime(report.createdAt)}</dd></div>
        <div><dt>Listing</dt><dd>{product?.title ?? "Listing unavailable"}</dd></div>
        <div><dt>Reporter</dt><dd><AdminLink section="users" id={report.reporterId}>{reporter?.name ?? "View account"}</AdminLink></dd></div>
      </dl>
      <div className="admin-actions">
        {product && ["published", "in-auction"].includes(product.status) &&
          <Link className="text-action" to={"/products/" + product._id}>View public listing</Link>}
        {product && <AdminLink section="users" id={product.seller}>View seller account</AdminLink>}
      </div>
      <section className="admin-section"><h2>Report reason</h2><p className="admin-note">{report.reason}</p></section>
      {(report.status ?? "OPEN") === "OPEN"
        ? <CaseDecision key={id} report endpoint={endpoint} onChange={result.refresh} />
        : <DecisionSummary item={report} report />}
    </>}</DataState>
  </>;
}

function DisputedOrder({ id }) {
  const result = useDashboardData("/orders/" + id);
  const order = result.data?.order;
  const [confirm, setConfirm] = useState(false);
  const action = useAction();

  return <section className="admin-section">
    <h2>Related order</h2>
    <div className="admin-actions">
      <Link className="text-action" to={"/account/orders/" + id}>View order</Link>
      <Button className="action" variant="secondary" disabled={action.pending} onClick={result.refresh}>Refresh order</Button>
    </div>
    <DataState result={result}>{order && <>
      <p>{orderStatuses[order.status]} / {money(order.amount, order.currency)}</p>
      {order.status === "PAID" && (confirm ? <>
        <p>Request a simulated refund for this paid order before shipment?</p>
        <div className="admin-actions">
          <Button className="action" variant="danger" disabled={action.pending} onClick={() => action.run(async () => {
            await accountRequest("/orders/" + id + "/refund", { method: "POST" });
            setConfirm(false);
            result.refresh();
            return "Simulated refund requested.";
          })}>Confirm simulated refund</Button>
          <Button className="action" variant="secondary" disabled={action.pending} onClick={() => setConfirm(false)}>Cancel</Button>
        </div>
      </> : <div><Button className="action" variant="secondary" onClick={() => setConfirm(true)}>Request simulated refund</Button></div>)}
    </>}</DataState>
    <ActionFeedback action={action} />
  </section>;
}

export function AdminDispute() {
  const { id } = useParams();
  const endpoint = validId.test(id) ? "/disputes/" + id : null;
  const result = useDashboardData(endpoint);
  const dispute = result.data?.dispute;
  return <>
    <AdminLink section="disputes">Back to disputes</AdminLink>
    <AdminPageHeader title="Order dispute" refresh={endpoint && result.refresh} />
    {!endpoint && <p>Dispute unavailable.</p>}
    <DataState result={result}>{dispute && <>
      <dl className="admin-facts">
        <div><dt>Status</dt><dd>{statusNames[dispute.status]}</dd></div>
        <div><dt>Opened</dt><dd>{dueTime(dispute.createdAt)}</dd></div>
        <div><dt>Buyer</dt><dd><AdminLink section="users" id={dispute.buyerId}>View buyer account</AdminLink></dd></div>
        <div><dt>Seller</dt><dd><AdminLink section="users" id={dispute.sellerId}>View seller account</AdminLink></dd></div>
      </dl>
      <section className="admin-section"><h2>Dispute reason</h2><p className="admin-note">{dispute.reason}</p></section>
      {dispute.status === "OPEN" ? <CaseDecision key={id} endpoint={endpoint} onChange={result.refresh} />
        : <DecisionSummary item={dispute} />}
      <DisputedOrder key={dispute.orderId} id={dispute.orderId} />
    </>}</DataState>
  </>;
}
