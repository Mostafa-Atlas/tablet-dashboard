'use strict';

const DriftBackend = (() => {
  let token;
  try { token = localStorage.getItem('admin_token'); } catch {}

  function setToken(value) {
    token = value;
    try {
      if (value) localStorage.setItem('admin_token', value);
      else localStorage.removeItem('admin_token');
    } catch {}
  }

  async function request(path, method = 'GET', body) {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch('/api' + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(20000)
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw Object.assign(new Error(data?.error || 'Dashboard request failed.'), { status: response.status });
    }
    if (!data) throw new Error('Invalid dashboard response.');
    return data;
  }

  function subscribe(receive, onConnection) {
    let connected = false;
    let revision = 0;
    const revisions = {};
    let pending;
    function deliver(data) {
      revision++;
      for (const key of Object.keys(data)) revisions[key] = revision;
      receive(data);
      onConnection(true);
    }
    async function refresh() {
      if (pending) return pending;
      const startRevision = revision;
      pending = request('/snapshot').then(data => {
        // Preserve resources updated by the live stream while the fetch ran.
        deliver(Object.fromEntries(Object.entries(data).filter(([key]) => (revisions[key] || 0) <= startRevision)));
        return true;
      }).catch(() => {
        if (startRevision === revision) onConnection(connected);
        return false;
      }).finally(() => { pending = null; });
      return pending;
    }
    const stream = typeof EventSource === 'function' ? new EventSource('/api/stream') : null;
    if (stream) {
      stream.addEventListener('snapshot', event => {
        connected = true;
        deliver(JSON.parse(event.data));
      });
      for (const key of ['todos', 'timers', 'note', 'routines', 'display', 'time', 'calendar', 'pc']) {
        stream.addEventListener(key, event => deliver({ [key]: JSON.parse(event.data) }));
      }
      stream.onerror = () => {
        connected = false;
        onConnection(false);
        refresh();
      };
    }
    setInterval(() => { if (!connected) refresh(); }, 5000);
    refresh();
    return {
      async refreshAfterWrite() {
        // An earlier snapshot may predate the just-completed mutation.
        if (pending) await pending;
        return refresh();
      }
    };
  }
  return { request, setToken, subscribe };
})();
