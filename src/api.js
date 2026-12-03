async function request(method, url, body) {
  let res;
  try { res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }); } catch {
    if (Date.now() - (request.lastOff || 0) > 4000) { request.lastOff = Date.now(); window.dispatchEvent(new CustomEvent('kanso-toast', { detail: 'Failed to fetch: can\'t reach the server. It may be down.' })); }
    const err = new Error('Failed to fetch: can\'t reach the server. It may be down.'); err.status = 0; throw err;
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    if (res.status === 401 && !url.startsWith('/api/auth/')) window.dispatchEvent(new Event('kanso-unauth'));
    throw err;
  }
  return data;
}
export const api = {
  get: (u) => request('GET', u),
  post: (u, b = {}) => request('POST', u, b),
  patch: (u, b) => request('PATCH', u, b),
  del: (u, b) => request('DELETE', u, b),
};
