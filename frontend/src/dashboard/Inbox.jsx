import { useState } from "react";
import { Link, Route, Routes, useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { Select, SelectItem } from "@/components/base/select/select";
import { ActionFeedback, useAction } from "@/account/forms";
import { accountRequest } from "@/account/session";
import { dueTime } from "@/lib/auctions";
import { currentPage, Pagination } from "@/pages/Catalogue";
import { DataState } from "./Dashboards";
import { useDashboardData } from "./dashboardData";
import { noticeDetails, useNotifications } from "./notifications";
import "./dashboard.css";

function PreferenceForm({ initial }) {
  const [values, setValues] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const action = useAction();
  const dirty = values.email !== saved.email || values.realtime !== saved.realtime;

  return <>
    <div className="notice-preferences">
      {[["email", "Email delivery"], ["realtime", "Live alerts"]].map(([key, label]) => (
        <Select key={key} label={label} value={values[key] ? "on" : "off"} modal isDisabled={action.pending}
          triggerClassName="notice-select" onChange={value => setValues(current => ({ ...current, [key]: value === "on" }))}>
          <SelectItem id="on">On</SelectItem>
          <SelectItem id="off">Off</SelectItem>
        </Select>
      ))}
    </div>
    <div className="dashboard-actions">
      <Button className="action" disabled={!dirty || action.pending} onClick={() => action.run(async () => {
        const { preferences } = await accountRequest("/notifications/preferences", { method: "PATCH", data: values });
        setValues(preferences);
        setSaved(preferences);
        return "Delivery preferences saved.";
      })}>{action.pending ? "Saving…" : "Save preferences"}</Button>
    </div>
    <ActionFeedback action={action} />
  </>;
}

function NotificationList() {
  const [params] = useSearchParams();
  const { revision, refresh } = useNotifications();
  const page = currentPage(params);
  const inbox = useDashboardData("/notifications?page=" + page + "&limit=12", revision);
  const preferences = useDashboardData("/notifications/preferences");
  const action = useAction();

  function mark(path) {
    return action.run(async () => {
      await accountRequest("/notifications/" + path, { method: "PATCH" });
      refresh();
      return path === "read-all" ? "All notifications marked as read." : "Notification marked as read.";
    });
  }

  return <>
    <div className="dashboard-heading">
      <h1>Notifications</h1>
      <Button variant="secondary" className="action" onClick={refresh}>Refresh inbox</Button>
    </div>
    <DataState result={inbox}>
      {inbox.data && <>
        <div className="dashboard-actions">
          <p role="status">{inbox.data.unread ? inbox.data.unread + " unread" : "No unread notifications"}</p>
          <Button variant="secondary" className="action" disabled={!inbox.data.unread || action.pending}
            onClick={() => mark("read-all")}>Mark all as read</Button>
        </div>
        <ActionFeedback action={action} />
        {inbox.data.items.length ? (
          <ul className="dashboard-records notice-list">
            {inbox.data.items.map(item => {
              const { label, href } = noticeDetails(item);
              return <li key={item.id}>
                <div>
                  {href ? <Link to={href}>{label}</Link> : <strong>{label}</strong>}
                  <time dateTime={item.createdAt}>{dueTime(item.createdAt)}</time>
                </div>
                {!item.readAt && <div className="notice-actions">
                  <span className="notice-unread">Unread</span>
                  <Button className="action" variant="secondary" onClick={() => mark(item.id + "/read")} disabled={action.pending}>Mark as read</Button>
                </div>}
              </li>;
            })}
          </ul>
        ) : <p>{page > 1 ? "There are no notifications on this page." : "Auction and order updates will appear here."}</p>}
        <Pagination {...inbox.data} params={params} />
      </>}
    </DataState>
    <section className="dashboard-section">
      <h2>Delivery preferences</h2>
      <p>Your inbox keeps a copy of each update.</p>
      <DataState result={preferences}>
        {preferences.data?.preferences && <PreferenceForm initial={preferences.data.preferences} />}
      </DataState>
    </section>
  </>;
}

function DisputeDetail() {
  const { id } = useParams();
  const valid = /^[a-f0-9]{24}$/i.test(id);
  const result = useDashboardData(valid ? "/disputes/" + id : null);
  const dispute = result.data?.dispute;
  return <>
    <Link className="text-action" to="/account/notifications">Back to notifications</Link>
    <h1>Order dispute</h1>
    {!valid && <p>Dispute unavailable.</p>}
    <DataState result={result}>{dispute && <section className="dashboard-section">
      <p>{({ OPEN: "Open", RESOLVED: "Resolved", DISMISSED: "Dismissed" })[dispute.status]}</p>
      <h2>Reason</h2><p>{dispute.reason}</p>
      {dispute.resolution && <><h2>Resolution</h2><p>{dispute.resolution}</p></>}
      <Link className="text-action" to={"/account/orders/" + dispute.orderId}>View order</Link>
    </section>}</DataState>
  </>;
}

export default function Inbox() {
  return <div className="dashboard"><Routes>
    <Route index element={<NotificationList />} />
    <Route path="disputes/:id" element={<DisputeDetail />} />
    <Route path="*" element={<Link className="text-action" to="/account/notifications">Back to notifications</Link>} />
  </Routes></div>;
}
