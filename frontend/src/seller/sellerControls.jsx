import { RiImageLine } from "@remixicon/react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { Select, SelectItem } from "@/components/base/select/select";
import { accountGet, accountRequest, useSession } from "@/account/session";
import { useApi } from "@/lib/useApi";

export const sellerHome = "/account/seller";
export const listingPath = id => sellerHome + "/listings/" + id;
export const auctionPath = id => sellerHome + "/auctions/" + id;
export const validId = /^[a-f\d]{24}$/i;

const labels = {
  draft: "Draft", published: "Published", "in-auction": "In auction", sold: "Sold",
  archived: "Archived", DRAFT: "Draft", SCHEDULED: "Scheduled", LIVE: "Live",
  ENDED: "Ended", CANCELLED: "Cancelled",
};

export function SellerStatus({ value }) {
  return <span className="seller-status" data-status={value}>{labels[value] ?? value}</span>;
}

export function useSellerData(path) {
  const { user } = useSession();
  const [revision, setRevision] = useState(0);
  const result = useApi(path, { request: accountGet, accountId: user.id, revision });
  return { ...result, retry: () => setRevision(value => value + 1) };
}

export function SellerLoad({ result, loading = "Loading…", missing = "This item is unavailable." }) {
  if (result.loading) return <p className="seller-state" role="status">{loading}</p>;
  if (!result.error || result.error.status === 404)
    return <p className="seller-state" role="status">{missing}</p>;
  return (
    <div className="seller-state">
      <p role="alert">{result.error.message}</p>
      <Button className="action" variant="secondary" onClick={result.retry}>Try again</Button>
    </div>
  );
}

export function SellerBack({ to = sellerHome, children = "Back to listings" }) {
  return <Link className="text-action seller-back" to={to}>{children}</Link>;
}

export function SellerSelect({ options, ...props }) {
  return (
    <Select {...props} modal triggerClassName="seller-select-trigger">
      {options.map(option => <SelectItem key={option.id} id={option.id}>{option.label}</SelectItem>)}
    </Select>
  );
}

export function SellerPhoto({ image, alt = "", version }) {
  const { user } = useSession();
  const path = image?.thumbnail;
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!path?.startsWith("/api/v1/products/")) return;
    const controller = new AbortController();
    let source;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    accountRequest(path.slice("/api/v1".length), { responseType: "blob", signal }).then(blob => {
      if (controller.signal.aborted || !blob?.type.startsWith("image/")) return;
      source = URL.createObjectURL(blob);
      setResult({ path, version, userId: user.id, source });
    }).catch(() => {});
    return () => {
      controller.abort();
      if (source) URL.revokeObjectURL(source);
    };
  }, [path, version, user.id]);

  const source = result && result.path === path && result.version === version && result.userId === user.id
    ? result.source
    : null;
  return source
    ? <img className="seller-photo" src={source} alt={alt} width="320" height="320" />
    : <span className="seller-photo seller-photo-empty" aria-hidden="true"><RiImageLine size={23} /></span>;
}
