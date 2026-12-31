import { RiAddLine } from "@remixicon/react";
import { useEffect, useState } from "react";
import { Form } from "react-aria-components";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { RouteButton } from "@/components/RouteButton";
import { Input } from "@/components/base/input/input";
import { ActionFeedback, useAction } from "@/account/forms";
import { accountRequest, useSession } from "@/account/session";
import { currentPage, Pagination } from "@/pages/Catalogue";
import { ProductFacts } from "@/pages/LotDetails";
import { ListingForm } from "./ListingForm";
import { ListingPhotos } from "./ListingPhotos";
import { listingPath, SellerBack, SellerLoad, SellerPhoto, SellerStatus, sellerHome, useSellerData, validId } from "./sellerControls";

export function SellerListings() {
  const [params, setParams] = useSearchParams();
  const page = currentPage(params);
  const search = (params.get("search") ?? "").trim().slice(0, 100);
  const [keyword, setKeyword] = useState(search);
  useEffect(() => { setKeyword(search); }, [search]);
  const query = new URLSearchParams({ page, limit: 10 });
  if (search) query.set("search", search);
  const result = useSellerData("/products/me?" + query);
  const products = result.data?.products;

  return (
    <>
      <header className="seller-heading">
        <h1>Listings</h1>
        <RouteButton className="action" leadingIcon={RiAddLine} to={listingPath("new")}>New listing</RouteButton>
      </header>
      <Form className="account-form seller-search" onSubmit={event => {
        event.preventDefault();
        const term = keyword.trim();
        setKeyword(term);
        setParams(term ? { search: term } : {});
      }}>
        <Input label="Find a listing" name="search" value={keyword} onChange={setKeyword} maxLength={100} fieldClassName="account-field" />
        <Button className="action" type="submit" variant="secondary">Search</Button>
        {search && <Link className="text-action" to={sellerHome}>Clear search</Link>}
      </Form>
      {products ? (
        <>
          {products.length ? (
            <ul className="seller-records">
              {products.map(product => (
                <li key={product.id}>
                  <Link className="seller-listing-row" to={listingPath(product.id)}>
                    <SellerPhoto image={product.cover} version={product.updatedAt} />
                    <span className="seller-row-title">
                      <strong>{product.title}</strong>
                      <span>{product.available} available</span>
                    </span>
                    <SellerStatus value={product.status} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="seller-state" role="status">{search ? "No listings match your search." : page > 1 ? "There are no listings on this page." : "Create a listing to add its details, stock, and photos."}</p>}
          <Pagination {...result.data} params={params} />
        </>
      ) : <SellerLoad result={result} loading="Loading listings…" />}
    </>
  );
}

export function NewListing() {
  const navigate = useNavigate();
  const action = useAction();
  return (
    <>
      <SellerBack />
      <header className="seller-heading"><h1>New listing</h1></header>
      <ListingForm action={action} onSave={async data => {
        const { product } = await accountRequest("/products", { method: "POST", data });
        navigate(listingPath(product.id), { replace: true });
      }} />
    </>
  );
}

const listingActions = {
  draft: [["publish", "Publish listing"], ["archive", "Archive listing"]],
  published: [["unpublish", "Unpublish listing"], ["archive", "Archive listing"]],
  sold: [["archive", "Archive listing"]],
  archived: [["restore", "Restore to drafts"]],
};

const consequences = {
  unpublish: "The listing will return to drafts and disappear from public browsing.",
  archive: "The listing will be removed from public browsing. You can restore it later.",
  delete: "This permanently deletes the draft and its photos.",
};

function missingToPublish(product) {
  return [
    !product.description && "description",
    !product.category && "category",
    !product.condition && "condition",
    !product.shipping && "shipping details",
    !product.images.length && "a photo",
    product.available < 1 && "available stock",
  ].filter(Boolean);
}

function ListingEditor({ initial }) {
  const [product, setProduct] = useState(initial);
  const [section, setSection] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [dirty, setDirty] = useState(false);
  const action = useAction();
  const navigate = useNavigate();
  const path = "/products/" + product.id;
  const editable = ["draft", "published"].includes(product.status);
  const missing = product.status === "draft" ? missingToPublish(product) : [];

  function run(area, task) {
    setSection(area);
    return action.run(task);
  }

  function update(area, endpoint, options, message) {
    return run(area, async () => {
      const { product: updated } = await accountRequest(path + endpoint, options);
      setProduct(updated);
      return message;
    });
  }

  function transition(operation) {
    if (operation === "delete") {
      return run("status", async () => {
        await accountRequest(path, { method: "DELETE" });
        navigate(sellerHome, { replace: true });
      });
    }
    setConfirmation(null);
    return update("status", "/" + operation, { method: "POST" }, "Listing status updated.");
  }

  const actions = listingActions[product.status] ?? [];
  return (
    <>
      <SellerBack />
      <header className="seller-heading"><h1>{product.title}</h1><SellerStatus value={product.status} /></header>
      <dl className="seller-summary">
        <div><dt>Available</dt><dd>{product.available}</dd></div>
        <div><dt>Reserved</dt><dd>{product.reserved}</dd></div>
        <div><dt>Sold</dt><dd>{product.sold}</dd></div>
      </dl>
      {["published", "in-auction"].includes(product.status) && (
        <div className="seller-actions">
          {!dirty && product.available > 0 && <RouteButton to={sellerHome + "/auctions/new/" + product.id} className="action">Create auction</RouteButton>}
          <Link to={"/products/" + product.id} className="text-action">View public listing</Link>
        </div>
      )}
      <ListingPhotos product={product} editable={editable} pending={action.pending} update={update}
        feedback={section === "photos" && (
          action.pending ? <p role="status">Saving photos…</p> : <ActionFeedback action={action} />
        )} />
      <section className="seller-section" aria-labelledby="seller-details-heading">
        <h2 id="seller-details-heading">Listing details</h2>
        {editable ? (
          <ListingForm key={product.status} product={product} locked={action.pending}
            action={section === "details" ? action : null} onDirty={setDirty}
            onSave={data => run("details", async () => {
              const { product: updated } = await accountRequest(path, { method: "PATCH", data });
              setProduct(updated);
              setDirty(false);
              return "Listing details saved.";
            })} />
        ) : (
          <>
            <p>{product.status === "in-auction" ? "Details and photos are locked while stock is reserved for an auction." : "Listing details are read-only in this status."}</p>
            {product.description && <p className="seller-description">{product.description}</p>}
            <ProductFacts product={product} />
          </>
        )}
      </section>
      {actions.length > 0 && (
        <section className="seller-section" aria-labelledby="seller-status-heading">
          <h2 id="seller-status-heading">Listing status</h2>
          {dirty && <p>Save your listing changes before changing its status.</p>}
          {missing.length > 0 && <p>To publish, add {missing.join(", ")}.</p>}
          {confirmation ? (
            <div className="seller-confirm">
              <p>{consequences[confirmation]}</p>
              <div className="seller-actions">
                <Button className="action" variant={confirmation === "delete" ? "danger" : "primary"} disabled={action.pending || dirty}
                  onClick={() => transition(confirmation)}>Confirm {confirmation}</Button>
                <Button className="action" variant="secondary" disabled={action.pending} onClick={() => setConfirmation(null)}>Keep editing</Button>
              </div>
            </div>
          ) : (
            <div className="seller-actions">
              {actions.map(([operation, label]) => (
                <Button key={operation} className="action" variant={operation === "publish" ? "primary" : "secondary"}
                  disabled={action.pending || dirty || (operation === "publish" && missing.length > 0)}
                  onClick={() => consequences[operation] ? setConfirmation(operation) : transition(operation)}>{label}</Button>
              ))}
              {product.status === "draft" && product.sold === 0 && (
                <Button className="action" variant="danger" disabled={action.pending || dirty} onClick={() => setConfirmation("delete")}>Delete draft</Button>
              )}
            </div>
          )}
          {section === "status" && <ActionFeedback action={action} />}
        </section>
      )}
    </>
  );
}

export function SellerListing() {
  const { id } = useParams();
  const { user } = useSession();
  const result = useSellerData(validId.test(id) ? "/products/" + id : null);
  const product = result.data?.product;
  if (product?.seller === user.id) return <ListingEditor key={id} initial={product} />;
  return <><SellerBack /><SellerLoad result={result} loading="Loading listing…" missing="Listing unavailable." /></>;
}
