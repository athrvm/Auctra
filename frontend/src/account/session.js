import { useSyncExternalStore } from "react";
import { ApiError, apiRequest } from "@/lib/api";

const anonymous = { status: "anonymous", user: null };
const listeners = new Set();
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("auctra-account") : null;
let snapshot = { status: "loading", user: null };
let token = null;
let refreshPending;
let queue = Promise.resolve();

function publish(next) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSession() {
  return useSyncExternalStore(subscribe, () => snapshot);
}

function readCsrf() {
  return document.cookie.split("; ").find(part => part.startsWith("auctraCsrf="))?.slice(11);
}

// The server rotates refresh cookies, so only one tab should refresh at a time.
function serialize(work) {
  const result = queue.then(() => navigator.locks?.request
    ? navigator.locks.request("auctra-session", work)
    : work());
  queue = result.catch(() => {});
  return result;
}

function clear() {
  token = null;
  publish(anonymous);
}

if (channel) channel.onmessage = ({ data }) => {
  if (data === "signed-out") clear();
};

async function restore(currentToken) {
  const { user } = await apiRequest("/auth/me", { token: currentToken });
  token = currentToken;
  publish({ status: "authenticated", user });
  return token;
}

async function rotate() {
  const csrf = readCsrf();
  if (!csrf) {
    clear();
    return null;
  }
  try {
    const data = await apiRequest("/auth/refresh", { method: "POST", csrf });
    return await restore(data.accessToken);
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      clear();
      return null;
    }
    if (!token) publish({ status: "unavailable", user: null, error: error.message });
    throw error;
  }
}

function refresh(failedToken = null) {
  if (!refreshPending) {
    refreshPending = serialize(() => token && token !== failedToken ? token : rotate())
      .finally(() => { refreshPending = undefined; });
  }
  return refreshPending;
}

export function restoreSession() {
  return refresh();
}

export function signIn(data, method = "login") {
  return serialize(async () => {
    const result = await apiRequest("/auth/" + method, { method: "POST", data });
    await restore(result.accessToken);
  });
}

function assertSameAccount(userId) {
  if (snapshot.user?.id !== userId)
    throw new ApiError(409, "The signed-in account changed. Review the new account before trying again.");
}

export async function roomAccessToken(userId, expiredToken) {
  assertSameAccount(userId);
  const access = expiredToken ? await refresh(expiredToken) : token;
  if (!access) throw new ApiError(401, "Your session ended. Sign in again.");
  assertSameAccount(userId);
  return access;
}

export async function accountRequest(path, options = {}) {
  const current = token;
  const userId = snapshot.user?.id;
  if (!current || !userId) throw new ApiError(401, "Sign in to continue.");
  try {
    return await apiRequest(path, { ...options, token: current });
  } catch (error) {
    if (error.code !== "AUTH_REQUIRED") throw error;
    const renewed = await refresh(current);
    if (!renewed) throw new ApiError(401, "Your session ended. Sign in again.");
    assertSameAccount(userId);
    return apiRequest(path, { ...options, token: renewed });
  }
}

export function accountGet(path, signal) {
  return accountRequest(path, { signal });
}

export function signOut(everywhere = false) {
  return serialize(async () => {
    const path = everywhere ? "/auth/logout-all" : "/auth/logout";
    const userId = snapshot.user?.id;
    try {
      if (!token && readCsrf()) await rotate();
      if (token) await apiRequest(path, { method: "POST", token });
    } catch (error) {
      if (error.status !== 401) throw error;
      if (await rotate()) {
        assertSameAccount(userId);
        await apiRequest(path, { method: "POST", token });
      }
    }
    endSession(everywhere ? "Signed out on all devices." : "You’re signed out.");
  });
}

export function endSession(notice) {
  token = null;
  publish({ ...anonymous, notice });
  channel?.postMessage("signed-out");
}

export function updateAccountUser(user) {
  if (snapshot.user?.id === user.id) publish({ ...snapshot, user: { ...snapshot.user, ...user } });
}
