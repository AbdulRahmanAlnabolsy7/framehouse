import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openStore, StoreError } from './db.ts';

export const trackingCode = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const staticFiles = new Map(
  [['/', 'index.html', 'text/html;charset=utf-8'], ['/styles.css', 'styles.css', 'text/css;charset=utf-8'], ['/app.js', 'app.js', 'text/javascript;charset=utf-8']]
    .map(([route, file, type]) => [route, { content: readFileSync(new URL('../public/' + file, import.meta.url)), type }]),
);
function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function readCart(req: IncomingMessage) {
  const contentType = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
  if (contentType !== 'application/json') throw new StoreError(415, 'Send application/json.');
  if (Number(req.headers['content-length']) > 8192) { req.resume(); throw new StoreError(413, 'Request is too large.'); }
  let len = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    len += chunk.length;
    if (len > 8192) { req.resume(); throw new StoreError(413, 'Request is too large.'); }
    chunks.push(chunk);
  }
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new StoreError(400, 'Invalid JSON.'); }
  if (!parsed || Object.keys(parsed).length !== 1 || !Array.isArray(parsed.items) || !parsed.items.length || parsed.items.length > 10) {
    throw new StoreError(400, 'Provide between 1 and 10 cart lines.');
  }
  const cart = new Map<string, number>();
  for (const item of parsed.items) {
    if (!item || typeof item !== 'object' || Object.keys(item).length !== 2 || typeof item.productId !== 'string' || !/^[a-z0-9-]{1,32}$/.test(item.productId) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10) {
      throw new StoreError(400, 'Each cart line needs a product ID and a quantity from 1 to 10.');
    }
    const count = (cart.get(item.productId) ?? 0) + item.quantity;
    if (count > 10) throw new StoreError(400, 'Maximum of 10 per item.');
    cart.set(item.productId, count);
  }
  return cart;
}
export function createApp(file: string) {
  const store = openStore(file);
  const server = http.createServer({ requestTimeout: 10_000, headersTimeout: 10_000 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none';");
    try {
      const { pathname } = new URL(req.url ?? '/', 'http://local');
      const method = req.method;
      const staticFile = staticFiles.get(pathname);
      if ((method === 'GET' || method === 'HEAD') && staticFile) {
        res.writeHead(200, { 'Content-Type': staticFile.type });
        res.end(method === 'HEAD' ? undefined : staticFile.content);
      } else if (method === 'GET' && pathname === '/api/products') {
        json(res, 200, { currency: 'EGP', products: store.catalog() });
      } else if (method === 'POST' && pathname === '/api/orders') {
        const order = store.buy(await readCart(req));
        res.setHeader('Location', '/api/orders/' + order.id);
        json(res, 201, order);
      } else if (method === 'GET' && pathname.startsWith('/api/orders/')) {
        const code = pathname.substring('/api/orders/'.length);
        if (!trackingCode.test(code)) throw new StoreError(404, 'Order not found. Check the tracking code.');
        json(res, 200, store.order(code.toLowerCase()));
      } else json(res, 404, { error: 'Not found.' });
    } catch (error) {
      if (error instanceof StoreError) json(res, error.status, { error: error.message });
      else { console.error(error); json(res, 500, { error: 'Could not complete the request.' }); }
    }
  });
  server.on('close', store.close);
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 3000);
  createApp(process.env.FRAMEHOUSE_DB ?? 'data/framehouse.sqlite').listen(port, '127.0.0.1', () => {
    console.log(`Framehouse demo: http://127.0.0.1:${port}`);
  });
}
