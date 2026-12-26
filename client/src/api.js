const API_BASE = (import.meta.env.VITE_API_URL ?? "")
  .trim()
  .replace(/\/+$/, "")
  .replace(/\/api$/, "");

function buildHeaders(token, contentType) {
  return {
    ...(contentType ? { "Content-Type": contentType } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function apiFetch(path, { method = "GET", body, token, signal } = {}) {
  const audio = body instanceof Blob;
  const res = await fetch(`${API_BASE}/api${path}`, {
    method,
    credentials: "include",
    headers: buildHeaders(
      token,
      audio ? body.type : body !== undefined ? "application/json" : null
    ),
    body: audio ? body : JSON.stringify(body),
    signal,
  });

  if (res.status === 204) {
    return null;
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.safe_message ?? data?.error ?? `Request failed (${res.status})`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }

  return data;
}

/**
 * Stream SSE events from POST /api/chat/stream.
 * @param {{ body: object, token?: string | null, onEvent: (evt: object) => void, signal?: AbortSignal }} opts
 */
export async function streamChat({ body, token, onEvent, signal }) {
  const res = await fetch(`${API_BASE}/api/chat/stream`, {
    method: "POST",
    credentials: "include",
    headers: buildHeaders(token, "application/json"),
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const err = new Error(data?.safe_message ?? `Stream failed (${res.status})`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });

    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const chunk = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const dataLine = chunk.split("\n").find((line) => line.startsWith("data: "));
      if (dataLine) {
        onEvent(JSON.parse(dataLine.slice(6)));
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
}
