import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { Select, SelectItem } from "@/components/base/select/select";
import { useDashboardData } from "@/dashboard/dashboardData";
import { currentPage, Pagination } from "@/pages/Catalogue";

export const adminHome = "/account/admin";
export const validId = /^[a-f0-9]{24}$/i;

export function AdminLink({ section, id, children }) {
  return <Link className="text-action" to={adminHome + "/" + section + (id ? "/" + id : "")}>{children}</Link>;
}

export function AdminSelect({ options, ...props }) {
  return <Select {...props} modal triggerClassName="admin-control">
    {options.map(([id, label]) => <SelectItem id={id} key={id}>{label}</SelectItem>)}
  </Select>;
}

export function AdminPageHeader({ title, refresh }) {
  return <header className="admin-page-header">
    <h1>{title}</h1>
    {refresh && <Button className="action" variant="secondary" onClick={refresh}>Refresh</Button>}
  </header>;
}

export function CaseRows({ items, empty }) {
  if (!items.length) return <p className="admin-muted">{empty}</p>;
  return <ul className="admin-rows">
    {items.map(({ id, title, href, detail, status }) => <li key={id}>
      <div>{href ? <Link to={href}>{title}</Link> : <strong>{title}</strong>}{detail && <span>{detail}</span>}</div>
      {status && <span className="admin-status">{status}</span>}
    </li>)}
  </ul>;
}

export function useCaseList(endpoint, options, defaultStatus = "all") {
  const [params, setParams] = useSearchParams();
  const status = options.some(([value]) => value === params.get("status")) ? params.get("status") : defaultStatus;
  const query = new URLSearchParams({ page: currentPage(params), limit: 12 });
  if (status !== "all") query.set("status", status);
  const result = useDashboardData(endpoint + "?" + query);
  return {
    result,
    filter: <AdminSelect label="Status" options={options} value={status} onChange={value => setParams({ status: value })} />,
    pagination: result.data && <Pagination {...result.data} params={params} />,
  };
}
