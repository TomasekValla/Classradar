// All requests go through here. Errors come back as readable Czech messages from the server.
export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function api(method, path, body, attempt = 0) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Classradar': '1' },
      body: method === 'GET' ? undefined : JSON.stringify(body || {}),
      credentials: 'same-origin'
    });
  } catch {
    throw new ApiError('Nepodařilo se spojit se serverem. Jsi online?', 0);
  }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (res.status === 429 && data && data.busy && attempt < 3) {
    await new Promise(r => setTimeout(r, 900 * (attempt + 1) + Math.random() * 400));
    return api(method, path, body, attempt + 1);
  }
  if (!res.ok) throw new ApiError((data && data.error) || 'Něco se pokazilo.', res.status);
  return data;
}
export const get = p => api('GET', p);
export const post = (p, b) => api('POST', p, b);
export const put = (p, b) => api('PUT', p, b);
export const patch = (p, b) => api('PATCH', p, b);
export const del = (p, b) => api('DELETE', p, b);
