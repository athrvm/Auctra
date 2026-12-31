import { Link, NavLink, Route, Routes } from "react-router-dom";
import { RoleAccess } from "@/account/AccountPages";
import { useSession } from "@/account/session";
import { dueTime, money } from "@/lib/auctions";
import { useDashboardData } from "@/dashboard/dashboardData";
import { DataState } from "@/dashboard/Dashboards";
import { noticeDetails } from "@/dashboard/notifications";
import { ApplicationDetail, ApplicationList, UserDetail, UserList } from "./AdminUsers";
import { AdminCaseList, AdminDispute, ReportDetail } from "./AdminCases";
import AdminCategories from "./AdminCategories";
import { adminHome, AdminPageHeader, CaseRows } from "./adminShared";
import "./admin.css";

const tabs = [
  ["", "Overview"], ["/users", "Users"], ["/applications", "Seller approvals"],
  ["/reports", "Reports"], ["/disputes", "Disputes"], ["/categories", "Categories"],
];

function AdminOverview() {
  const result = useDashboardData("/analytics/admin");
  const { data } = result;
  return <>
    <AdminPageHeader title="Admin dashboard" refresh={result.refresh} />
    <DataState result={result}>{data && <>
      <section className="admin-section">
        <h2>Review queues</h2>
        <ul className="admin-queues">
          {[
            ["applications", "Pending seller applications", data.pendingApplications],
            ["reports", "Open listing reports", data.openReports],
            ["disputes", "Open disputes", data.openDisputes],
          ].map(([path, label, count]) => <li key={path}>
            <Link to={adminHome + "/" + path}><span>{label}</span><strong>{count}</strong></Link>
          </li>)}
        </ul>
      </section>
      <section className="admin-section">
        <h2>Marketplace</h2>
        <dl className="admin-facts">
          {[
            ["Users", data.users], ["Active sellers", data.activeSellers], ["Suspended accounts", data.suspendedAccounts],
            ["Live auctions", data.liveAuctions], ["Completed auctions", data.completedAuctions],
            ["Failed payment attempts", data.paymentFailures],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        {data.transactions.length > 0 && <dl className="admin-facts">
          {data.transactions.map(row => <div key={row._id}><dt>Simulated payments ({row._id})</dt><dd>{money(row.total, row._id)}</dd></div>)}
        </dl>}
      </section>
      <section className="admin-section">
        <h2>Service status</h2>
        <dl className="admin-facts">
          <div><dt>Database</dt><dd>{data.health.database === "connected" ? "Connected" : "Unavailable"}</dd></div>
          <div><dt>Notification queue</dt><dd>{data.health.notificationQueue === "connected" ? "Connected" : "Unavailable"}</dd></div>
          <div><dt>Socket connections on this server</dt><dd>{data.concurrentConnections}</dd></div>
        </dl>
      </section>
      <section className="admin-section">
        <h2>Recent marketplace activity</h2>
        <CaseRows empty="No recent activity." items={data.activity.map(item => ({
          id: item._id, title: noticeDetails(item).label, detail: dueTime(item.createdAt),
        }))} />
      </section>
    </>}</DataState>
  </>;
}

export default function AdminWorkspace() {
  const { user } = useSession();
  if (user.role !== "admin") return <RoleAccess role="admin" />;
  return <div className="admin-workspace">
    <nav className="admin-nav" aria-label="Admin workspace">
      {tabs.map(([path, label]) => <NavLink key={path} to={adminHome + path} end={!path}>{label}</NavLink>)}
    </nav>
    <Routes>
      <Route index element={<AdminOverview />} />
      <Route path="users" element={<UserList />} />
      <Route path="users/:id" element={<UserDetail />} />
      <Route path="applications" element={<ApplicationList />} />
      <Route path="applications/:id" element={<ApplicationDetail />} />
      <Route path="reports" element={<AdminCaseList key="reports" report />} />
      <Route path="reports/:id" element={<ReportDetail />} />
      <Route path="disputes" element={<AdminCaseList key="disputes" />} />
      <Route path="disputes/:id" element={<AdminDispute />} />
      <Route path="categories" element={<AdminCategories />} />
      <Route path="*" element={<Link className="text-action" to={adminHome}>Back to admin dashboard</Link>} />
    </Routes>
  </div>;
}
