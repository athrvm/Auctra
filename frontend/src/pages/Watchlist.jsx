import { RiBookmarkLine } from "@remixicon/react";
import { useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { ActionFeedback, useAction } from "@/account/forms";
import { accountGet, accountRequest, restoreSession, useSession } from "@/account/session";
import { useApi } from "@/lib/useApi";
import { currentPage, Pagination } from "./Catalogue";
import { LotGrid } from "./Discover";

const pageSize = 12;

export function WatchButton({ lot }) {
  const { status, user } = useSession();
  return <LotWatch key={user?.id ?? status} lot={lot} status={status} user={user} />;
}

function LotWatch({ lot, status, user }) {
  const action = useAction();
  const [revision, refresh] = useState(0);
  const [updated, setUpdated] = useState(null);
  const path = "/watchlist/" + lot._id;
  const eligible = ["SCHEDULED", "LIVE"].includes(lot.status);
  const { data, error, loading } = useApi(user ? path : null, { request: accountGet, accountId: user?.id, revision });

  if (status === "loading") return null;
  if (status === "anonymous") {
    return eligible && (
      <Link className="text-action watch-signin" to="/login" state={{ from: "/auctions/" + lot._id }}>
        <RiBookmarkLine aria-hidden="true" /> Sign in to watch
      </Link>
    );
  }
  if (status === "unavailable") {
    return <Button variant="secondary" className="action" onClick={() => restoreSession().catch(() => {})}>Retry account connection</Button>;
  }
  if (loading) return <p role="status">Checking watchlist…</p>;
  if (error) return <Button variant="secondary" className="action" onClick={() => refresh(value => value + 1)}>Retry watchlist</Button>;
  const watched = updated ?? data?.watched;
  if (watched === undefined || (!eligible && !watched)) return null;

  return (
    <div className="watch-action">
      <Button variant="secondary" className="action" leadingIcon={RiBookmarkLine} disabled={action.pending}
        onClick={() => action.run(async () => {
          await accountRequest(path, { method: watched ? "DELETE" : "POST" });
          setUpdated(!watched);
        })}>{watched ? "Remove from watchlist" : "Add to watchlist"}</Button>
      <ActionFeedback action={action} />
    </div>
  );
}

function SavedLots({ user }) {
  const [params, setParams] = useSearchParams();
  const [revision, refresh] = useState(0);
  const [notice, setNotice] = useState("");
  const page = currentPage(params);
  const action = useAction();
  const { data, error, loading } = useApi("/watchlist?page=" + page + "&limit=" + pageSize, {
    request: accountGet, accountId: user.id, revision,
  });

  function remove(lot) {
    action.run(async () => {
      setNotice("");
      await accountRequest("/watchlist/" + lot._id, { method: "DELETE" });
      if (page > 1 && data.auctions.length === 1) {
        setParams(page === 2 ? {} : { page: page - 1 }, { replace: true });
      }
      refresh(value => value + 1);
      setNotice(lot.title + " removed from your watchlist.");
    });
  }

  return (
    <div className="catalogue-results">
      <div className="catalogue-result-line" role="status">
        {notice || (loading ? "Loading your watchlist…" : data ? data.total + (data.total === 1 ? " saved lot" : " saved lots") : "")}
      </div>
      <ActionFeedback action={action} />
      {error && <div className="catalogue-state">
        <p role="alert">Couldn’t load your watchlist.</p>
        <Button className="action" variant="secondary" onClick={() => refresh(value => value + 1)}>Try again</Button>
      </div>}
      {data && <>
        {data.auctions.length ? (
          <LotGrid lots={data.auctions} renderAction={lot => (
            <Button className="action watch-remove" variant="secondary"
              aria-label={"Remove " + lot.title + " from watchlist"} disabled={action.pending}
              onClick={() => remove(lot)}>Remove</Button>
          )} />
        ) : (
          <div className="catalogue-state">
            <p>{data.total ? "There are no saved lots on this page." : "Your watchlist is empty."}</p>
            <Link className="text-action" to="/explore">Explore auctions</Link>
          </div>
        )}
        <Pagination {...data} />
      </>}
    </div>
  );
}

export default function Watchlist() {
  const { status, user } = useSession();
  if (status === "anonymous") return <Navigate replace to="/login" state={{ from: "/watchlist" }} />;

  return (
    <div className="frame catalogue">
      <h1>Watchlist</h1>
      {status === "loading" && <p role="status">Opening your watchlist…</p>}
      {status === "unavailable" && (
        <div className="catalogue-state">
          <p role="alert">Couldn’t check your sign-in.</p>
          <Button className="action" variant="secondary" onClick={() => restoreSession().catch(() => {})}>Try again</Button>
        </div>
      )}
      {user && <SavedLots key={user.id} user={user} />}
    </div>
  );
}
