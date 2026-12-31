import { useEffect, useState } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation } from "react-router-dom";
import { Button } from "@/components/base/buttons/button";
import { RouteButton } from "@/components/RouteButton";
import { accountRequest, endSession, restoreSession, signOut, updateAccountUser, useSession } from "./session";
import { AccountForm, ActionFeedback, useAction } from "./forms";
import { currentPassword, newPassword } from "./AuthPages";

const roleNames = { buyer: "Buyer", seller: "Seller", admin: "Administrator" };

export function AccountLayout() {
  const { status, user, error, notice } = useSession();
  const location = useLocation();
  const action = useAction();
  if (status === "loading") return <div className="frame account-state" role="status">Opening your account…</div>;
  if (status === "unavailable") return (
    <div className="frame account-state">
      <h1>Account unavailable</h1><p>{error}</p>
      <Button className="action" disabled={action.pending}
        onClick={() => action.run(async () => { await restoreSession(); })}>Try again</Button>
      <ActionFeedback action={action} />
    </div>
  );
  if (!user) return <Navigate to="/login" replace state={notice ? { notice } : { from: location.pathname }} />;

  function leave() {
    return action.run(() => signOut());
  }

  return (
    <div className="frame account-layout">
      <aside className="account-nav">
        <div className="account-identity">
          <strong>{user.name}</strong>
          <span>{roleNames[user.role] ?? "Account"}</span>
        </div>
        <nav aria-label="Account navigation">
          <NavLink to="/account" end>Overview</NavLink>
          {user.role !== "admin" && <NavLink to="/account/buying">Buying</NavLink>}
          {user.role === "seller" && <NavLink to="/account/sales">Sales</NavLink>}
          <NavLink to="/account/profile">Profile</NavLink>
          <NavLink to="/account/addresses">Addresses</NavLink>
          <NavLink to="/account/orders">Orders</NavLink>
          <NavLink to="/account/security">Security</NavLink>
          {user.role === "buyer" && <NavLink to="/account/seller-application">Seller application</NavLink>}
          {user.role === "seller" && <NavLink to="/account/seller">Seller workspace</NavLink>}
          {user.role === "admin" && <NavLink to="/account/admin">Admin dashboard</NavLink>}
        </nav>
        <Button className="action" variant="secondary" disabled={action.pending} onClick={leave}>Sign out</Button>
        <ActionFeedback action={action} />
      </aside>
      <section className="account-content"><Outlet key={user.id} /></section>
    </div>
  );
}

export function AccountHome() {
  const { user } = useSession();
  return (
    <>
      <h1>Your account</h1>
      <p className="account-intro">Manage your details, saved addresses, and sign-in settings.</p>
      <dl className="account-facts">
        <div><dt>Name</dt><dd>{user.name}</dd></div>
        <div><dt>Email</dt><dd>{user.email}</dd></div>
        <div><dt>Role</dt><dd>{roleNames[user.role] ?? user.role}</dd></div>
      </dl>
      <RouteButton className="action" to="/account/profile">Edit profile</RouteButton>
      {user.role !== "admin" && <Link className="text-action" to="/account/buying">Open buying dashboard</Link>}
      {user.role === "buyer" && <Link className="text-action" to="/account/seller-application">Apply to sell</Link>}
      {user.role === "seller" && <Link className="text-action" to="/account/sales">Open sales dashboard</Link>}
    </>
  );
}

export function RoleAccess({ role }) {
  const { user } = useSession();
  if (user.role !== role) return (
    <>
      <h1>Access restricted</h1>
      <p className="account-intro">This area is available to accounts with the {roleNames[role].toLowerCase()} role.</p>
      <Link className="text-action" to="/account">Back to your account</Link>
    </>
  );
  return (
    <>
      <h1>{roleNames[role]} access</h1>
      <p className="account-intro">Your signed-in account has the {roleNames[role].toLowerCase()} role.</p>
      <Link className="text-action" to="/account">Back to your account</Link>
    </>
  );
}

function useAccountData(path) {
  const [state, setState] = useState({ pending: true });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    accountRequest(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setState({ data, pending: false });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ error: error.message, pending: false });
    });
    return () => controller.abort();
  }, [path, revision]);
  function retry() {
    setState({ pending: true });
    setRevision(value => value + 1);
  }
  function setData(next) {
    setState(current => ({ pending: false, data: typeof next === "function" ? next(current.data) : next }));
  }
  return { ...state, setData, retry };
}

function AccountLoading({ result }) {
  if (result.pending) return <p role="status">Loading…</p>;
  return <div className="account-stack">
    <p className="account-feedback account-error" role="alert">{result.error}</p>
    <Button className="action" variant="secondary" onClick={result.retry}>Try again</Button>
  </div>;
}

const phone = { name: "phone", label: "Phone number", type: "tel", autoComplete: "tel", pattern: "\\+?[1-9][0-9]{6,14}", hint: "Include the country code for an international number.", maxLength: 16 };

const sellerApplicationPath = "/users/me/seller-application";

export function SellerApplication() {
  const { user } = useSession();
  if (user.role === "seller") return <Navigate to="/account/seller" replace />;
  if (user.role !== "buyer") return <RoleAccess role="buyer" />;
  return <BuyerApplication />;
}

function BuyerApplication() {
  const result = useAccountData(sellerApplicationPath);
  const { application } = result.data ?? {};

  async function submit(values) {
    const data = await accountRequest(sellerApplicationPath, { method: "POST", data: values });
    result.setData(data);
  }

  return <>
    <h1>Seller application</h1>
    {!result.data ? <AccountLoading result={result} /> : application?.status === "pending" ? (
      <p className="account-feedback account-notice" role="status">Application pending review.</p>
    ) : application?.status === "approved" ? (
      <p className="account-feedback account-notice" role="status">Application approved. Sign out and sign back in to open your seller workspace.</p>
    ) : <>
      {application?.status === "rejected" ? <div className="account-feedback account-error">
        <p>Application declined.</p>
        {application.reason && <p>{application.reason}</p>}
      </div> : <p className="account-intro">Tell us about your business to apply for seller access.</p>}
      <AccountForm fields={[
        { name: "businessName", label: "Business name", autoComplete: "organization", maxLength: 100, defaultValue: application?.businessName },
        { name: "description", label: "What do you sell?", maxLength: 500, defaultValue: application?.description },
        { ...phone, name: "contactPhone", label: "Contact phone number", defaultValue: application?.contactPhone },
      ]} submit={application ? "Resubmit application" : "Submit application"} busyLabel="Submitting…" onSubmit={submit} />
    </>}
  </>;
}

export function Profile() {
  const result = useAccountData("/users/me");
  const photo = useAction();
  const [version, refreshPhoto] = useState(0);
  const user = result.data?.user;

  async function save(values) {
    const data = await accountRequest("/users/me", { method: "PATCH", data: values });
    const { name, phone, bio } = data.user;
    result.setData(current => ({ user: { ...current.user, name, phone, bio } }));
    updateAccountUser({ id: data.user.id, name, phone, bio });
    return "Profile saved.";
  }

  function upload(event) {
    const file = event.currentTarget.files[0];
    event.currentTarget.value = "";
    if (!file) return;
    photo.run(async () => {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2097152)
        throw new Error("Choose a JPEG, PNG, or WebP image up to 2 MB.");
      const data = await accountRequest("/users/me/avatar", { method: "POST", file });
      result.setData(current => ({ user: { ...current.user, avatarUrl: data.avatarUrl } }));
      refreshPhoto(value => value + 1);
      return "Profile photo updated.";
    });
  }

  function removePhoto() {
    photo.run(async () => {
      await accountRequest("/users/me/avatar", { method: "DELETE" });
      result.setData(current => ({ user: { ...current.user, avatarUrl: null } }));
      return "Profile photo removed.";
    });
  }

  return (
    <>
      <h1>Profile</h1>
      <p className="account-intro">Update the name, bio, and photo people see on your profile.</p>
      {!user ? <AccountLoading result={result} /> : <>
        <div className="profile-photo">
          {user.avatarUrl
            ? <img src={user.avatarUrl + "?v=" + version} alt="Your profile photo" width="72" height="72" />
            : <span className="profile-initial" aria-hidden="true">{user.name.trim().slice(0, 1).toUpperCase()}</span>}
          <div className="account-stack">
            <label className="avatar-picker">
              <span>Upload profile photo</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" disabled={photo.pending} onChange={upload} />
            </label>
            {user.avatarUrl && <Button variant="secondary" className="action" disabled={photo.pending} onClick={removePhoto}>Remove photo</Button>}
          </div>
        </div>
        <ActionFeedback action={photo} />
        <AccountForm fields={[
          { name: "name", label: "Full name", defaultValue: user.name, minLength: 2, maxLength: 80, autoComplete: "name" },
          { ...phone, optional: true, defaultValue: user.phone ?? "" },
          { name: "bio", label: "Bio", multiline: true, optional: true, maxLength: 300, defaultValue: user.bio ?? "" },
        ]} submit="Save profile" onSubmit={save} />
      </>}
    </>
  );
}

export const addressFields = [
  { name: "recipient", label: "Recipient", maxLength: 80, autoComplete: "shipping name" },
  { ...phone, autoComplete: "shipping tel" },
  { name: "street", label: "Street address", maxLength: 180, autoComplete: "shipping address-line1" },
  { name: "city", label: "City", maxLength: 80, autoComplete: "shipping address-level2" },
  { name: "state", label: "State or region", maxLength: 80, autoComplete: "shipping address-level1" },
  { name: "postalCode", label: "Postal code", minLength: 2, maxLength: 12, autoComplete: "shipping postal-code" },
  { name: "country", label: "Country code", pattern: "[A-Za-z]{2}", maxLength: 2, hint: "Use two letters, such as IN.", autoComplete: "shipping country" },
];

export function Addresses() {
  const base = "/users/me/addresses";
  const result = useAccountData(base);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const action = useAction();
  const addresses = result.data?.addresses;
  const editAddress = addresses?.find(address => address._id === editing);

  async function save(values) {
    result.setData(await accountRequest(editAddress ? base + "/" + editAddress._id : base, {
      method: editAddress ? "PATCH" : "POST", data: values,
    }));
    setEditing(null);
  }

  function change(address, remove = false) {
    action.run(async () => {
      const path = base + "/" + address._id + (remove ? "" : "/default");
      result.setData(await accountRequest(path, { method: remove ? "DELETE" : "PATCH" }));
      setDeleting(null);
      if (editing === address._id) setEditing(null);
      return remove ? "Address removed." : "Default address updated.";
    });
  }

  return (
    <>
      <h1>Addresses</h1>
      <p className="account-intro">Save delivery addresses for your auction orders.</p>
      {!addresses ? <AccountLoading result={result} /> : <>
        <ActionFeedback action={action} />
        {addresses.length > 0 ? (
          <ul className="address-list">
            {addresses.map(address => (
              <li key={address._id}>
                <div>
                  <h2>{address.recipient}</h2>
                  <p>{address.street}<br />{address.city}, {address.state} {address.postalCode}<br />{address.country}</p>
                  {address.isDefault && <strong className="address-default">Default address</strong>}
                </div>
                <div className="address-actions">
                  {deleting === address._id ? <>
                    <span>Remove this address?</span>
                    <Button variant="danger" className="action" disabled={action.pending} onClick={() => change(address, true)}>Remove</Button>
                    <Button variant="secondary" className="action" onClick={() => setDeleting(null)}>Cancel</Button>
                  </> : <>
                    <Button variant="secondary" className="action" onClick={() => setEditing(address._id)}>Edit</Button>
                    {!address.isDefault && <Button variant="secondary" className="action" disabled={action.pending} onClick={() => change(address)}>Make default</Button>}
                    <Button variant="secondary" className="action" onClick={() => setDeleting(address._id)}>Remove</Button>
                  </>}
                </div>
              </li>
            ))}
          </ul>
        ) : <p>No delivery addresses saved.</p>}
        {editing ? <div className="account-subsection">
          <h2>{editAddress ? "Edit delivery address" : "Add delivery address"}</h2>
          <AccountForm key={editing} fields={addressFields.map(field => ({
            ...field, defaultValue: editAddress?.[field.name] ?? (field.name === "country" ? "IN" : ""),
          }))} submit="Save address" onSubmit={save}>
            <Button type="button" className="action account-cancel" variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
          </AccountForm>
        </div> : addresses.length < 10 ? <Button className="action" onClick={() => setEditing("new")}>Add address</Button>
          : <p>You have 10 saved addresses. Remove one to add another.</p>}
      </>}
    </>
  );
}

export function Security() {
  const action = useAction();

  async function change(values) {
    await accountRequest("/auth/change-password", { method: "POST", data: values });
    endSession("Password changed. Sign in with your new password.");
  }

  return (
    <>
      <h1>Security</h1>
      <p className="account-intro">Changing your password signs you out on every device.</p>
      <AccountForm fields={[
        { ...currentPassword, name: "currentPassword", label: "Current password" },
        newPassword,
      ]} submit="Change password" onSubmit={change} />
      <section className="account-subsection" aria-labelledby="sessions-title">
        <h2 id="sessions-title">Sessions</h2>
        <p>End all active Auctra sessions, including this one.</p>
        <Button className="action" variant="secondary" disabled={action.pending}
          onClick={() => action.run(() => signOut(true))}>Sign out on all devices</Button>
        <ActionFeedback action={action} />
      </section>
    </>
  );
}
