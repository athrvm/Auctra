import { useEffect, useRef, useState } from "react";
import { Form } from "react-aria-components";
import { useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { AccountForm, ActionFeedback, useAction } from "@/account/forms";
import { accountRequest, useSession } from "@/account/session";
import { useDashboardData } from "@/dashboard/dashboardData";
import { DataState } from "@/dashboard/Dashboards";
import { dueTime } from "@/lib/auctions";
import { currentPage, Pagination } from "@/pages/Catalogue";
import { adminHome, AdminLink, AdminPageHeader, AdminSelect, CaseRows, validId } from "./adminShared";

const roles = [["all", "All roles"], ["buyer", "Buyer"], ["seller", "Seller"], ["admin", "Administrator"]];
const states = [["all", "All accounts"], ["active", "Active"], ["suspended", "Suspended"], ["unverified", "Email unverified"]];
const roleName = role => roles.find(([id]) => id === role)?.[1] ?? role;
const accountName = user => user.suspended ? "Suspended" : user.emailVerified ? "Active" : "Email unverified";
const decisionNames = { approved: "Application approved", rejected: "Application rejected", suspended: "Account suspended", reactivated: "Account reactivated" };

function UserFilter({ params, onApply }) {
  const query = params.get("q") || "";
  const currentRole = params.get("role") || "all";
  const currentStatus = params.get("status") || "all";
  const input = useRef(null);
  const [keyword, setKeyword] = useState(query);
  const [role, setRole] = useState(currentRole);
  const [status, setStatus] = useState(currentStatus);
  useEffect(() => {
    setKeyword(query);
    setRole(currentRole);
    setStatus(currentStatus);
  }, [query, currentRole, currentStatus]);
  return <Form className="account-form admin-user-filter" onSubmit={event => {
    event.preventDefault();
    const q = keyword.trim();
    setKeyword(q);
    const next = {};
    if (q) next.q = q;
    if (role !== "all") next.role = role;
    if (status !== "all") next.status = status;
    onApply(next);
  }}>
    <Input label="Find a user" name="q" ref={input} value={keyword} onChange={setKeyword} maxLength={100}
      placeholder="Name or email" fieldClassName="account-field" />
    <AdminSelect label="Role" options={roles} value={role} onChange={setRole} />
    <AdminSelect label="Account status" options={states} value={status} onChange={setStatus} />
    <div className="admin-actions">
      <Button className="action" type="submit">Search users</Button>
      {(params.has("q") || params.has("role") || params.has("status")) &&
        <Button className="action" variant="secondary" onClick={() => {
          onApply({});
          input.current?.focus();
        }}>Clear filters</Button>}
    </div>
  </Form>;
}

export function UserList() {
  const [params, setParams] = useSearchParams();
  const filters = new URLSearchParams();
  const q = (params.get("q") ?? "").trim().slice(0, 100);
  if (q) filters.set("q", q);
  for (const [key, choices] of [["role", roles], ["status", states]]) {
    const value = params.get(key);
    if (value && value !== "all" && choices.some(([id]) => id === value)) filters.set(key, value);
  }
  const query = new URLSearchParams(filters);
  query.set("page", currentPage(params));
  const result = useDashboardData("/admin/users?" + query);
  return <>
    <AdminPageHeader title="Users" refresh={result.refresh} />
    <UserFilter params={filters} onApply={setParams} />
    <DataState result={result}>{result.data && <>
      <CaseRows empty="No users match this page or search." items={result.data.users.map(user => ({
        id: user._id, title: user.name, detail: user.email, status: roleName(user.role) + " / " + accountName(user),
        href: adminHome + "/users/" + user._id,
      }))} />
      <Pagination {...result.data} params={filters} />
    </>}</DataState>
  </>;
}

function UserActions({ user, onChange }) {
  const { user: admin } = useSession();
  const [intent, setIntent] = useState(null);
  const action = useAction();
  const label = user.suspended ? "Reactivate account" : "Suspend account";
  const canSuspend = user.role !== "admin";
  const canRevoke = user._id !== admin.id && !user.suspended;
  if (!canSuspend && !canRevoke) return null;
  return <section className="admin-section">
    <h2>Account actions</h2>
    {!intent && <div className="admin-actions">
      {canSuspend && <Button className="action" variant={user.suspended ? "secondary" : "danger"} onClick={() => setIntent("suspension")}>{label}</Button>}
      {canRevoke && <Button className="action" variant="secondary" onClick={() => setIntent("sessions")}>End active sessions</Button>}
    </div>}
    {intent === "suspension" && <>
      <p>{user.suspended ? "This user can sign in again after reactivation." : "Suspension blocks sign-in and invalidates existing sessions."}</p>
      <AccountForm fields={[{ name: "reason", label: "Reason", maxLength: 300 }]}
        submit={user.suspended ? "Confirm reactivation" : "Confirm suspension"} onSubmit={async ({ reason }) => {
          await accountRequest("/admin/users/" + user._id + "/suspension", {
            method: "PATCH", data: { suspended: !user.suspended, reason },
          });
          setIntent(null);
          onChange();
        }}>
        <Button className="action" variant="secondary" onClick={() => setIntent(null)}>Cancel</Button>
      </AccountForm>
    </>}
    {intent === "sessions" && <>
      <p>Require {user.name} to sign in again on all devices.</p>
      <div className="admin-actions">
        <Button className="action" variant="danger" disabled={action.pending} onClick={() => action.run(async () => {
          await accountRequest("/auth/admin/users/" + user._id + "/logout-all", { method: "POST" });
          setIntent(null);
          return "Active sessions ended.";
        })}>Confirm end sessions</Button>
        <Button className="action" variant="secondary" disabled={action.pending} onClick={() => setIntent(null)}>Cancel</Button>
      </div>
    </>}
    <ActionFeedback action={action} />
  </section>;
}

export function UserDetail() {
  const { id } = useParams();
  const base = validId.test(id) ? "/admin/users/" + id : null;
  const result = useDashboardData(base);
  const history = useDashboardData(base ? base + "/history" : null);
  const user = result.data?.user;
  return <>
    <AdminLink section="users">Back to users</AdminLink>
    <AdminPageHeader title={user?.name ?? "User details"} refresh={base && (() => { result.refresh(); history.refresh(); })} />
    {!base && <p>User unavailable.</p>}
    <DataState result={result}>{user && <>
      <dl className="admin-facts">
        <div><dt>Email</dt><dd>{user.email}</dd></div><div><dt>Role</dt><dd>{roleName(user.role)}</dd></div>
        <div><dt>Account status</dt><dd>{accountName(user)}</dd></div>
        {user.createdAt && <div><dt>Joined</dt><dd>{dueTime(user.createdAt)}</dd></div>}
      </dl>
      {user.application && <AdminLink section="applications" id={id}>View seller application</AdminLink>}
      <UserActions key={user._id} user={user} onChange={() => { result.refresh(); history.refresh(); }} />
      <section className="admin-section">
        <h2>Decision history</h2>
        <DataState result={history}>{history.data && <CaseRows empty="No account decisions recorded." items={
          [...history.data.history].reverse().map((entry, index) => ({
            id: entry._id ?? index, title: decisionNames[entry.action] ?? entry.action,
            detail: entry.reason, status: dueTime(entry.at),
          }))
        } />}</DataState>
      </section>
    </>}</DataState>
  </>;
}

export function ApplicationList() {
  const [params] = useSearchParams();
  const result = useDashboardData("/admin/seller-applications?page=" + currentPage(params));
  return <>
    <AdminPageHeader title="Seller approvals" refresh={result.refresh} />
    <DataState result={result}>{result.data && <>
      <CaseRows empty="No pending applications on this page." items={result.data.users.map(user => ({
        id: user._id, title: user.application.businessName, detail: user.name + " / " + user.email,
        href: adminHome + "/applications/" + user._id, status: "Pending",
      }))} />
      <Pagination {...result.data} params={params} />
    </>}</DataState>
  </>;
}

function ReviewApplication({ user, onChange }) {
  const [decision, setDecision] = useState(null);
  const action = useAction();
  const endpoint = "/admin/users/" + user._id + "/seller-applications/" + user.application._id;

  async function decide(reason) {
    const data = decision === "approved" ? { decision } : { decision, reason };
    await accountRequest(endpoint, { method: "PATCH", data });
    setDecision(null);
    onChange();
  }

  return <section className="admin-section">
    <h2>Review application</h2>
    {!decision ? <div className="admin-actions">
      <Button className="action" onClick={() => setDecision("approved")}>Approve seller</Button>
      <Button className="action" variant="secondary" onClick={() => setDecision("rejected")}>Reject application</Button>
    </div> : decision === "approved" ? <>
      <p>Approval grants this buyer access to seller tools.</p>
      <div className="admin-actions">
        <Button className="action" disabled={action.pending} onClick={() => action.run(() => decide())}>Confirm approval</Button>
        <Button className="action" variant="secondary" disabled={action.pending} onClick={() => setDecision(null)}>Cancel</Button>
      </div>
    </> : <AccountForm fields={[{ name: "reason", label: "Rejection reason", maxLength: 300 }]}
      submit="Confirm rejection" onSubmit={({ reason }) => decide(reason)}>
      <Button className="action" variant="secondary" onClick={() => setDecision(null)}>Cancel</Button>
    </AccountForm>}
    <ActionFeedback action={action} />
  </section>;
}

export function ApplicationDetail() {
  const { id } = useParams();
  const result = useDashboardData(validId.test(id) ? "/admin/users/" + id : null);
  const user = result.data?.user;
  const application = user?.application;
  return <>
    <AdminLink section="applications">Back to seller approvals</AdminLink>
    <AdminPageHeader title={application?.businessName ?? "Seller application"} refresh={validId.test(id) && result.refresh} />
    {!validId.test(id) && <p>Application unavailable.</p>}
    <DataState result={result}>{application ? <>
      <dl className="admin-facts">
        <div><dt>Applicant</dt><dd><AdminLink section="users" id={id}>{user.name}</AdminLink></dd></div>
        <div><dt>Email</dt><dd>{user.email}</dd></div>
        <div><dt>Contact phone</dt><dd>{application.contactPhone}</dd></div>
        <div><dt>Status</dt><dd>{decisionNames[application.status] ?? "Pending"}</dd></div>
        {application.submittedAt && <div><dt>Submitted</dt><dd>{dueTime(application.submittedAt)}</dd></div>}
        {application.reviewedAt && <div><dt>Reviewed</dt><dd>{dueTime(application.reviewedAt)}</dd></div>}
      </dl>
      <section className="admin-section"><h2>Business description</h2><p className="admin-note">{application.description}</p></section>
      {application.reason && <section className="admin-section"><h2>Decision reason</h2><p>{application.reason}</p></section>}
      {application.status === "pending" && (user.suspended
        ? <p>Reactivate this account before reviewing its pending application.</p>
        : <ReviewApplication key={application._id} user={user} onChange={result.refresh} />)}
    </> : <p>There is no seller application for this account.</p>}</DataState>
  </>;
}
