export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiRequest(path, {
  method = "GET", data, file, form, token, csrf, signal, responseType, timeout = 15000,
} = {}) {
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (csrf) headers["X-CSRF-Token"] = csrf;
  if (file) headers["Content-Type"] = file.type;
  else if (data !== undefined) headers["Content-Type"] = "application/json";

  let response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method, headers, credentials: "same-origin",
      body: file ?? form ?? (data === undefined ? undefined : JSON.stringify(data)),
      signal: signal ?? AbortSignal.timeout(timeout),
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ApiError(0, "Couldn’t reach Auctra. Check your connection and try again.");
  }
  if (response.status === 204) return null;
  if (response.ok && responseType === "blob") return response.blob();

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new ApiError(response.status, payload?.error || "Auctra couldn’t complete this request. Try again.", payload?.code);
  }
  return payload;
}

export function apiGet(path, signal) {
  return apiRequest(path, { signal });
}
