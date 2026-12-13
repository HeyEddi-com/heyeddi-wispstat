/**
 * The dashboard is served with frame-ancestors 'none'. The share page under /embed/ is the one
 * route meant for iframes; it shows only the summary a share key can read.
 */
export function frameableEmbed(request: Request, response: Response): Response {
  if (!new URL(request.url).pathname.startsWith('/embed/')) return response;
  const headers = new Headers(response.headers);
  headers.delete('x-frame-options');
  const csp = headers.get('content-security-policy');
  if (csp) {
    const rest = csp.split(';').map((part) => part.trim()).filter((part) => part && !part.startsWith('frame-ancestors'));
    headers.set('content-security-policy', [...rest, 'frame-ancestors *'].join('; '));
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
