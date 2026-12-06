# Framehouse | E-commerce Store & Order Tracker API

A framed-poster shop portfolio demo. Browse three fictional prints, place a no-payment order, and track it from confirmed through shipped to delivered. The storefront and fulfillment tracker use the same API and stock records.

**Stack:** TypeScript, Node.js 24+, HTTP, SQLite (`node:sqlite`), HTML/CSS/JavaScript. No npm dependencies, external services, payment, customer accounts, or personal data. SQLite is the implemented database; PostgreSQL is **not** implemented.

## Storefront preview

![Framehouse demo showing the print collection and shopping bag](docs/storefront.webp)

## Run locally

```sh
npm start
```

Open http://127.0.0.1:3000. Add a print, click **Place demo order**, then use the generated code in **Follow your order**. To simulate fulfillment, run these from another terminal while the app is running, replacing the placeholder with the displayed tracking code:

```sh
npm run ship -- <tracking-code>
npm run deliver -- <tracking-code>
```

Click **Track order** again to see the updated state. Fulfillment updates are limited to the local CLI; there is no public endpoint for changing an order's status. Both server and CLI use `data/framehouse.sqlite` by default. For a fresh demo, stop the app and start it with a different `FRAMEHOUSE_DB` path; use the same setting for the CLI. The app deliberately binds to loopback.

## API

| Method | Route | Result |
| --- | --- | --- |
| GET | `/api/products` | Catalog, available stock and currency |
| POST | `/api/orders` | Create order and return a random tracking code |
| GET | `/api/orders/:code` | Items, total and current fulfillment state |

Order request: `{"items":[{"productId":"terra","quantity":1}]}`. Prices are stored in integer piastres (39,000 = EGP 390) and computed only on the server. Conflicting stock requests return HTTP 409. A checkout uses an immediate SQLite transaction and guarded updates so a failed cart rolls back every stock change. Tracking codes let anyone holding one view that demo order; they are not account authentication. Do not use this build for real orders.

## Tests

```sh
npm test
```

Tests exercise the HTTP storefront and API, price validation, stock rollback, competing checkout requests with separate SQLite connections, and state transitions via the staff CLI. A production version would need separate staff/customer authentication, request rate limits, checkout idempotency, payment handling, and operational monitoring.
