import { setAuthed } from './session';

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  if (init.method && init.method !== 'GET' && init.method !== 'HEAD') headers.set('x-ws-csrf', '1');
  const response = await fetch(path, {
    ...init,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({}));
  // A sign-in that has expired sends the person back to the login page, whichever view asked.
  // Login, claim and invite requests answer 401 for a wrong password, which the form shows itself.
  if (response.status === 401 && !path.startsWith('/auth/') && !onPublicPage()) {
    setAuthed(false);
    window.location.assign('/login');
  }
  if (!response.ok) {
    throw new ApiError(response.status, data.error?.message || 'Request failed');
  }
  return data as T;
}

function onPublicPage(): boolean {
  const here = window.location.pathname;
  return here === '/login' || here === '/claim' || here === '/docs' || here.startsWith('/embed/') || here.startsWith('/invite/');
}
