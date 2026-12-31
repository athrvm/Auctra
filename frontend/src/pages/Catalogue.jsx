import { RiArrowRightLine } from "@remixicon/react";
import { lazy, Suspense, useState } from "react";
import { Link, NavLink, useSearchParams } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { useApi } from "@/lib/useApi";
import { LotGrid } from "./Discover";

const CatalogueFilters = lazy(() => import("./CatalogueFilters"));

const views = {
  all: { path: "/explore", endpoint: "/auctions", label: "All auctions", title: "Explore auctions" },
  live: { path: "/live", endpoint: "/auctions/live", label: "Live now", title: "Live auctions" },
  upcoming: { path: "/upcoming", endpoint: "/auctions/upcoming", label: "Upcoming", title: "Upcoming auctions" },
};

export const objectId = /^[a-f\d]{24}$/i;

export function currentPage(params) {
  const value = params.get("page");
  return /^[1-9]\d{0,3}$/.test(value ?? "") ? Number(value) : 1;
}

export function queryString(params) {
  return params.size ? "?" + params.toString() : "";
}

export function Pagination({ page, limit, total, params }) {
  const pages = Math.min(9999, Math.ceil(total / limit));
  if (pages <= 1 && page === 1) return null;

  function pageLink(number) {
    const next = new URLSearchParams(params);
    if (number === 1) next.delete("page");
    else next.set("page", number);
    return { search: queryString(next) };
  }

  return (
    <nav className="catalogue-pagination" aria-label="Result pages">
      {page > 1 && <Link className="text-action" to={pageLink(Math.min(page - 1, pages || 1))}>Previous page</Link>}
      {pages > 0 && <span>Page {page} of {pages}</span>}
      {page < pages && <Link className="text-action" to={pageLink(page + 1)}>Next page <RiArrowRightLine aria-hidden="true" /></Link>}
    </nav>
  );
}

export function AuctionResults({ endpoint, title, emptyMessage, seller, showFilters = false }) {
  const [params, setParams] = useSearchParams();
  const [revision, refresh] = useState(0);
  const q = showFilters ? (params.get("q") ?? "").trim().slice(0, 100) : "";
  const value = params.get("category") ?? "";
  const category = showFilters && objectId.test(value) ? value : "";
  const page = currentPage(params);
  const filters = new URLSearchParams();
  if (q) filters.set("q", q);
  if (category) filters.set("category", category);
  const query = new URLSearchParams(filters);
  if (seller) query.set("seller", seller);
  query.set("page", page);
  query.set("limit", 12);

  const { data, error, loading } = useApi(endpoint + queryString(query), { revision });
  const categories = useApi(showFilters ? "/categories" : null);

  function applyFilters(search, categoryId) {
    const next = new URLSearchParams();
    if (search) next.set("q", search);
    if (categoryId) next.set("category", categoryId);
    setParams(next);
  }

  return (
    <section className="catalogue-results">
      {title && <h2>{title}</h2>}
      {showFilters && (
        <>
          <nav aria-label="Auction timing" className="catalogue-views">
            {Object.values(views).map(view => (
              <NavLink key={view.path} to={{ pathname: view.path, search: queryString(filters) }} end>{view.label}</NavLink>
            ))}
          </nav>
          <Suspense fallback={<p className="catalogue-filters" role="status">Loading filters…</p>}>
            <CatalogueFilters q={q} category={category} categories={categories.data?.categories ?? []} onApply={applyFilters} />
          </Suspense>
          {categories.error && <p role="status">Categories are unavailable. You can still search by keyword.</p>}
        </>
      )}
      <div className="catalogue-result-line">
        <p role="status">{loading ? "Loading auctions…" : data && `${data.total} ${data.total === 1 ? "lot" : "lots"}`}</p>
        {(q || category) && <Link className="text-action" to={{ search: "" }}>Clear filters</Link>}
      </div>
      {error && (
        <div className="catalogue-state">
          <p role="alert">Couldn’t load the auctions.</p>
          <Button className="action" variant="secondary" onClick={() => refresh(value => value + 1)}>Try again</Button>
        </div>
      )}
      {data && (
        <>
          {data.auctions.length
            ? <LotGrid lots={data.auctions} heading={title ? "h3" : "h2"} />
            : <p className="catalogue-state">{data.total > 0 ? "There are no lots on this page." : q || category ? "No auctions match these filters." : emptyMessage}</p>}
          <Pagination {...data} params={filters} />
        </>
      )}
    </section>
  );
}

export default function Catalogue({ mode = "all" }) {
  const view = views[mode];
  return (
    <div className="frame catalogue">
      <h1>{view.title}</h1>
      <AuctionResults key={mode} endpoint={view.endpoint} showFilters emptyMessage="There are no auctions in this view yet." />
    </div>
  );
}
