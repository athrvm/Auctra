import { useState } from "react";
import { AccountForm } from "@/account/forms";
import { accountRequest } from "@/account/session";
import { useDashboardData } from "@/dashboard/dashboardData";
import { DataState } from "@/dashboard/Dashboards";
import { AdminPageHeader, AdminSelect, CaseRows } from "./adminShared";

const endpoint = "/admin/categories";

export default function AdminCategories() {
  const result = useDashboardData(endpoint);
  const [name, setName] = useState("");
  const [parent, setParent] = useState("none");
  const categories = result.data?.categories ?? [];
  const byId = new Map(categories.map(category => [category._id, category]));
  const parents = categories.filter(category => category.active && !category.parent);

  async function create(values) {
    await accountRequest(endpoint, { method: "POST", data: {
      name: values.name.trim(),
      ...(parent !== "none" && { parent }),
    } });
    setName("");
    setParent("none");
    result.refresh();
    return "Category added.";
  }

  return <>
    <AdminPageHeader title="Categories" refresh={result.refresh} />
    <DataState result={result}>{result.data && <>
      <section className="admin-section">
        <h2>Add a category</h2>
        <AccountForm fields={[{ name: "name", label: "Category name", maxLength: 80, value: name, onChange: setName }]}
          submit="Add category" busyLabel="Adding…" onSubmit={create}>
          <AdminSelect label="Parent category" value={parent} onChange={setParent}
            options={[["none", "None (top-level category)"], ...parents.map(category => [category._id, category.name])]} />
        </AccountForm>
      </section>
      <section className="admin-section">
        <h2>Existing categories</h2>
        <CaseRows empty="No categories yet." items={categories.map(category => ({
          id: category._id,
          title: category.name,
          detail: category.parent ? byId.get(category.parent)?.name ?? "Parent unavailable" : "Top-level category",
          status: category.active && (!category.parent || byId.get(category.parent)?.active) ? "Available to sellers" : "Unavailable to sellers",
        }))} />
      </section>
    </>}</DataState>
  </>;
}
