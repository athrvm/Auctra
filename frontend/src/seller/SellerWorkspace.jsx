import { Navigate, NavLink, Route, Routes, useMatch } from "react-router-dom";
import { RoleAccess } from "@/account/AccountPages";
import { useSession } from "@/account/session";
import { SellerAuctions, SellerAuction, NewAuction } from "./SellerAuctions";
import { SellerListing, SellerListings, NewListing } from "./SellerListings";
import { sellerHome } from "./sellerControls";
import "./seller.css";

export default function SellerWorkspace() {
  const { user } = useSession();
  const listing = useMatch(sellerHome + "/listings/*");
  if (user?.role !== "seller") return <RoleAccess role="seller" />;

  return (
    <div className="seller-workspace">
      <nav className="seller-nav" aria-label="Seller workspace">
        <NavLink to={sellerHome} end data-current={listing ? "" : undefined}>Listings</NavLink>
        <NavLink to={sellerHome + "/auctions"}>Auctions</NavLink>
      </nav>
      <Routes>
        <Route index element={<SellerListings />} />
        <Route path="listings/new" element={<NewListing />} />
        <Route path="listings/:id" element={<SellerListing />} />
        <Route path="auctions" element={<SellerAuctions />} />
        <Route path="auctions/new/:productId" element={<NewAuction />} />
        <Route path="auctions/:id" element={<SellerAuction />} />
        <Route path="*" element={<Navigate to={sellerHome} replace />} />
      </Routes>
    </div>
  );
}
