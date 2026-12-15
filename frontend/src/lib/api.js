const API_BASE = import.meta.env.VITE_API_URL || '/api';

// Render's free tier spins the backend down after about 15 minutes idle, and
// the cold start takes over a minute. With no feedback the app simply looks
// broken -- a dead button, a blank screen -- so any request still in flight
// after this long raises a flag the UI can show.
const SLOW_REQUEST_MS = 3000;

let slowRequestCount = 0;
const slowListeners = new Set();

function emitSlowChange(delta) {
  slowRequestCount += delta;
  for (const listener of slowListeners) listener();
}

export function subscribeSlowRequest(listener) {
  slowListeners.add(listener);
  return () => slowListeners.delete(listener);
}

export function isRequestSlow() {
  return slowRequestCount > 0;
}

// Wraps fetch so a request that outlives SLOW_REQUEST_MS flips the flag, and
// clears it however the request ends -- resolved, rejected or aborted.
async function trackedFetch(url, options) {
  let flagged = false;
  const timer = setTimeout(() => {
    flagged = true;
    emitSlowChange(1);
  }, SLOW_REQUEST_MS);

  try {
    return await fetch(url, options);
  } catch (err) {
    // fetch() rejects with a bare TypeError("Failed to fetch") when the
    // request never completed -- server down, DNS failure, connection
    // refused, or a response the browser blocked for missing CORS headers.
    // The message is meaningless to a visitor, so replace it. AbortError is
    // a DOMException, not a TypeError, so deliberate cancellation in
    // streamChat still passes through untouched.
    if (err instanceof TypeError) {
      throw new Error(
        'Could not reach the server. It may still be starting up. Wait a moment and try again.',
        { cause: err }
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (flagged) emitSlowChange(-1);
  }
}

function getToken() {
  return localStorage.getItem('token');
}

function authHeaders() {
  const token = getToken();
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

export async function apiGet(path) {
  const res = await trackedFetch(`${API_BASE}${path}`, {
    headers: authHeaders(),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Request failed' }));
    throw new Error(err.detail || 'Request failed');
  }
  return res.json();
}

export async function apiPost(path, body) {
  const res = await trackedFetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Request failed' }));
    throw new Error(err.detail || 'Request failed');
  }
  return res.json();
}

export async function apiPatch(path, body) {
  const res = await trackedFetch(`${API_BASE}${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Request failed' }));
    throw new Error(err.detail || 'Request failed');
  }
  return res.json();
}

export async function apiDelete(path) {
  const res = await trackedFetch(`${API_BASE}${path}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Request failed' }));
    throw new Error(err.detail || 'Request failed');
  }
  return res.json();
}

export function streamChat(body, onToken, onSources, onDone, onError) {
  const controller = new AbortController();

  trackedFetch(`${API_BASE}/chat/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(body),
    signal: controller.signal,
  })
    .then((res) => {
      if (!res.ok) throw new Error('Chat request failed');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      function read() {
        reader.read().then(({ done, value }) => {
          if (done) {
            onDone();
            return;
          }

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            try {
              const parsed = JSON.parse(line.slice(6));
              if (parsed.type === 'token') onToken(parsed.data);
              else if (parsed.type === 'sources') onSources(parsed.data, parsed.conversation_id);
              else if (parsed.type === 'done') onDone();
            } catch {
              // skip malformed lines
            }
          }

          read();
        });
      }

      read();
    })
    .catch((err) => {
      if (err.name !== 'AbortError') onError(err);
    });

  return () => controller.abort();
}
