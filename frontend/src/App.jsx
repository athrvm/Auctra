import { ArrowLeft, UserRound } from "lucide-react";
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { DirectionProvider } from "@/components/foundations/direction/direction";
import { RouteButton } from "@/components/RouteButton";
import Discover from "./pages/Discover";
import Catalogue from "./pages/Catalogue";
import { AuctionHelp, ProductPage, SellerPage } from "./pages/LotDetails";
import Watchlist from "./pages/Watchlist";
import { ForgotPassword, Registration, ResetPassword, SignIn, VerifyEmail } from "./account/AuthPages";
import { AccountHome, AccountLayout, Addresses, Profile, Security, SellerApplication } from "./account/AccountPages";
import { restoreSession, useSession } from "./account/session";
import { NotificationProvider, useNotifications } from "./dashboard/notifications";

const SellerWorkspace = lazy(() => import("./seller/SellerWorkspace"));
const AuctionRoom = lazy(() => import("./pages/AuctionRoom"));
const Orders = lazy(() => import("./orders/Orders"));
const Dashboards = lazy(() => import("./dashboard/Dashboards"));
const Inbox = lazy(() => import("./dashboard/Inbox"));
const AdminWorkspace = lazy(() => import("./admin/AdminWorkspace"));

import { Form } from "react-aria-components";
import { Input } from "@/components/base/input/input";
import { Button } from "@/components/base/buttons/button";
import { RiSearchLine } from "@remixicon/react";

const navigation = [
  ["/explore", "Explore"],
  ["/live", "Live now"],
  ["/upcoming", "Upcoming"],
  ["/watchlist", "Watchlist"],
];

export default function App() {
  const { user } = useSession();
  return <NotificationProvider accountId={user?.id}><Site /></NotificationProvider>;
}

function Site() {
  const { pathname, hash } = useLocation();
  const main = useRef(null);
  const previousPath = useRef(pathname);
  const { user } = useSession();
  const { unread } = useNotifications();
  const unreadLabel = unread > 99 ? "99+" : unread;
  useEffect(() => { restoreSession().catch(() => {}); }, []);
  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    if (hash) return;
    window.scrollTo(0, 0);
    main.current.focus({ preventScroll: true });
  }, [hash, pathname]);

  useEffect(() => {
    const content = main.current;
    function updateTitle() {
      const heading = content.querySelector("h1")?.textContent.trim();
      const title = heading ? heading + " | Auctra" : "Auctra | Live auctions";
      if (document.title !== title) document.title = title;
    }
    updateTitle();
    // Lazy routes and loaded listings can provide their heading after navigation.
    const observer = new MutationObserver(updateTitle);
    observer.observe(content, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, []);

  return (
    <DirectionProvider locale="en-IN">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="site-header">
        <div className="frame header-inner">
          <Link className="wordmark" to="/">
            Auctra
          </Link>
          <HeaderSearch />
          <nav aria-label="Main navigation" className="site-nav">
            {navigation.map(([path, text]) => (
              <NavLink key={path} to={path} end>{text}</NavLink>
            ))}
            {user && <NavLink to="/account/notifications" aria-label={unread ? `Notifications ${unreadLabel} unread` : undefined}>
              <span>Notifications{unread > 0 && <> <span className="site-unread" aria-hidden="true">{unreadLabel}</span></>}</span>
            </NavLink>}
          </nav>
          <RouteButton to={user ? "/account" : "/login"} variant="secondary" className="action header-action" leadingIcon={UserRound}>
            {user ? "Account" : "Sign in"}
          </RouteButton>
        </div>
      </header>
      <main id="main" ref={main} tabIndex={-1}>
        <Routes>
          <Route path="/" element={<Discover />} />
          <Route path="/explore" element={<Catalogue />} />
          <Route path="/live" element={<Catalogue mode="live" />} />
          <Route path="/upcoming" element={<Catalogue mode="upcoming" />} />
          <Route path="/auctions/:id" element={
            <Suspense fallback={<p className="frame standalone" role="status">Opening auction…</p>}><AuctionRoom /></Suspense>
          } />
          <Route path="/products/:id" element={<ProductPage />} />
          <Route path="/sellers/:id" element={<SellerPage />} />
          <Route path="/watchlist" element={<Watchlist />} />
          <Route path="/help" element={<AuctionHelp />} />
          <Route path="/login" element={<SignIn />} />
          <Route path="/register" element={<Registration />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/account" element={<AccountLayout />}>
            <Route index element={<AccountHome />} />
            <Route path="buying" element={<Suspense fallback={<p role="status">Opening buying dashboard…</p>}><Dashboards /></Suspense>} />
            <Route path="sales" element={<Suspense fallback={<p role="status">Opening sales dashboard…</p>}><Dashboards seller /></Suspense>} />
            <Route path="notifications/*" element={<Suspense fallback={<p role="status">Opening notifications…</p>}><Inbox /></Suspense>} />
            <Route path="profile" element={<Profile />} />
            <Route path="addresses" element={<Addresses />} />
            <Route path="orders/*" element={<Suspense fallback={<p role="status">Loading orders…</p>}><Orders /></Suspense>} />
            <Route path="security" element={<Security />} />
            <Route path="seller-application" element={<SellerApplication />} />
            <Route path="seller/*" element={
              <Suspense fallback={<p role="status">Opening the seller workspace…</p>}>
                <SellerWorkspace />
              </Suspense>
            } />
            <Route path="admin/*" element={<Suspense fallback={<p role="status">Opening admin dashboard…</p>}><AdminWorkspace /></Suspense>} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <footer className="site-footer frame">
        <Link className="footer-name" to="/">Auctra</Link>
        <div className="footer-links"><Link to="/help">Auction help</Link><Link to="/auctions/preview-camera">Room preview</Link></div>
      </footer>
    </DirectionProvider>
  );
}

function NotFound() {
  return (
    <div className="frame standalone">
      <h1>Page unavailable</h1>
      <RouteButton to="/" className="action" leadingIcon={ArrowLeft}>Back to Discover</RouteButton>
    </div>
  );
}

function HeaderSearch() {
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  return <Form className="header-search" aria-label="Search marketplace" onSubmit={event => {
    event.preventDefault();
    navigate("/explore" + (query.trim() ? "?q=" + encodeURIComponent(query.trim()) : ""));
  }}>
    <Input aria-label="Search auctions" name="q" value={query} onChange={setQuery}
      maxLength={100} placeholder="Search auctions" />
    <Button type="submit" variant="secondary" aria-label="Search" leadingIcon={RiSearchLine} />
  </Form>;
}
