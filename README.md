# Puja Wholesale Billing System

Bilingual (English + Hindi) POS and inventory app for a puja wholesale shop, usable from the counter computer and from a phone.

## Status

| Phase | Contents | Status |
|---|---|---|
| 1. Foundation | React app, API server, database, login, roles, staff accounts (added by the owner, or **Create account** on the sign-in screen and approved by the owner), shop settings, audit log | Built. Runs locally; not yet connected to MongoDB Atlas or deployed |
| 2. Products & QR | Categories, products, opening stock, QR codes, barcode mapping, unknown-code flow, label printing | Built. Label printing checked only as a 50 × 25 mm print file, not on a real printer; scanning not yet tried with a real scanner |
| 3. POS billing | Scanning, cart, quantities, bill discount %, cash, UPI or split payment, sale completion with stock deduction | Built, without GST (not decided yet). |
| 4. Customers & Udhar | Customers, WhatsApp consent, Udhar (credit) sales, payment collection with receipt numbers, customer account; Udhar without a bill (cash lent), promised payment date with a list of who is late, WhatsApp reminder sent by hand, account statement as PDF | Built. Udhar can be the whole bill, or the part not paid now on a split bill. Optional Udhar limit per customer |
| 5. Print & WhatsApp | Thermal receipt (58 or 80 mm), A4 PDF invoice in English or Hindi, bill history and reprint, sending a bill on WhatsApp by hand, and automatically through the official WhatsApp Cloud API with delivery status | Built. Receipt printing checked only in the browser, not on a real receipt printer. Automatic sending is **off** until a Meta WhatsApp Business account is set up ([docs/deployment.md §10](docs/deployment.md#10-automatic-whatsapp-sending-optional)), and has been tested only against a simulated Meta, not a real account |
| 6. Inventory & reports | Suppliers and purchases (stock in), money owed to suppliers with payments and an account for each, stock adjustments (damage, expiry, shop use, correction, stock count), customer returns with refund or Udhar reduction, stock history per product, reports (daily/monthly sales, product sales, estimated profit, stock value, low stock, discounts, Udhar, suppliers) with CSV for Excel; a Home dashboard with today's figures for owner and manager | Built. Profit is an estimate |
| 7. Testing & deployment | Production server setup (one HTTPS address for app and API, security headers, request logs), backup download and nightly backups, restore, permission and screen checks for every role, device check screen, deployment guide and launch checklist | Built and tested on this computer. Code is on GitHub (private). **Not yet deployed**: Render is set to the free plan for the trial; going online needs your Atlas and Render accounts ([docs/deployment.md](docs/deployment.md)). **Not yet tried** with the shop's real scanner, printers and phone ([docs/launch-checklist.md](docs/launch-checklist.md)) |

## Run it on Windows

Needs Node.js 22.12 or newer.

**First time only:**

```powershell
cd server
npm install
copy .env.example .env     # then set JWT_SECRET (the file explains how)
cd ..\client
npm install
```

**Every time**, in three terminals:

```powershell
cd server; npm run dev:db      # 1. local database (leave running)
cd server; npm run dev         # 2. API on http://localhost:4000
cd client; npm run dev         # 3. app on http://localhost:5173
```

**First time only**, with the database running, create your owner account:

```powershell
cd server; npm run create-owner
```

Then open http://localhost:5173 and sign in.

To try it from a phone on the same Wi-Fi, start the app with `npm run dev -- --host` and open the "Network" address it prints. This is for testing only, because it is not encrypted.

**To try everything out**, follow the [testing guide](docs/testing-guide.md): a practice day with the figures you should see.

## Using MongoDB Atlas

Put your Atlas connection string in `MONGODB_URI` in `server/.env`. You then do not need `npm run dev:db`. The local database is for development only and has no backups.

## Going online

See [docs/deployment.md](docs/deployment.md) (Atlas, Render, domain, nightly backups, restore, monitoring) and work through [docs/launch-checklist.md](docs/launch-checklist.md) before the shop starts using it.

To try the production build on this computer:

```powershell
cd client; npm run build
cd ..\server; npm run build
$env:NODE_ENV = "production"; $env:CLIENT_DIR = "../client/dist"; npm start   # app and API on http://localhost:4000
```

## Backups

```powershell
cd server
npm run backup -- --out D:\PujaBackups --keep 30     # save one, keep the newest 30
npm run restore -- D:\PujaBackups\<file>.jsonl.gz     # into an empty database
npm run restore -- D:\PujaBackups\<file>.jsonl.gz --replace   # overwrite; asks you to type the database name
```

These read `MONGODB_URI` from `server/.env` and need nothing else from it. The owner can also download a backup from **Settings**.

## Checks

```powershell
cd server; npm test; npm run typecheck
cd client; npm run build
```

## API so far

| Route | Who |
|---|---|
| `GET /api/health` | Anyone |
| `POST /api/auth/login` | Anyone (limited to 10 failed tries per 15 minutes) |
| `POST /api/auth/signup` (asks for an account; cannot sign in until the owner approves) | Anyone (limited to 10 tries per hour) |
| `POST /api/auth/logout`, `GET /api/auth/me` | Signed in |
| `GET /api/settings` | Signed in |
| `PATCH /api/settings` | Owner |
| `GET /api/users`, `POST /api/users`, `PATCH /api/users/:id` (also approves a sign-up), `DELETE /api/users/:id` (rejects a sign-up; only waiting accounts) | Owner |
| `GET /api/audit-logs` | Owner |
| `GET /api/categories`, `GET /api/products?search=&status=&page=`, `GET /api/products/:id` | Anyone who can view products |
| `GET /api/products/lookup?code=` (what the scanner reads) | Anyone who can view products |
| `POST /api/categories`, `PATCH /api/products/:id`, `POST /api/products/barcode-map` | Owner, manager (prices: owner only) |
| `POST /api/products` | Owner |
| `POST /api/sales/quote`, `POST /api/sales` | Anyone who can bill |
| `GET /api/sales/:id`, `GET /api/sales/:id/invoice.pdf?lang=en\|hi` | Billing staff: their own bills. Owner, manager: any bill |
| `POST /api/sales/:id/whatsapp` (send the bill PDF through the WhatsApp Cloud API; opted-in customers only; needs an `idempotencyKey`) | Same as opening the bill |
| `GET /api/whatsapp/status` (is automatic sending set up) | Signed in |
| `GET`/`POST /api/whatsapp/webhook` (delivery updates from Meta) | Meta only: verify token / signed with the app secret |
| `GET /api/sales?search=&from=&to=&method=&customerId=&page=` (bill history with count and total) | Owner, manager; billing staff if the owner lets them take returns |
| `GET /api/customers?search=&due=1&payBy=today\|late`, `GET /api/customers/:id`, `GET /api/customers/:id/ledger`, `GET /api/customers/:id/statement.pdf?lang=en\|hi&from=&to=` | Anyone who can bill |
| `POST /api/customers`, `PATCH /api/customers/:id` | Anyone who can bill (old Udhar balance and Udhar limit: owner, manager) |
| `POST /api/customers/:id/payments`, `POST /api/customers/:id/udhar` (Udhar without a bill), `PATCH /api/customers/:id/pay-by` (promised date) | Owner, manager |
| `GET /api/suppliers?search=&due=1`, `POST /api/suppliers`, `PATCH /api/suppliers/:id` | Owner, manager |
| `GET /api/suppliers/:id/ledger`, `POST /api/suppliers/:id/payments`, `POST /api/suppliers/:id/opening-balance` | Owner, manager |
| `GET /api/purchases?search=&from=&to=`, `GET /api/purchases/:id`, `POST /api/purchases` | Owner, manager |
| `POST /api/stock-adjustments`, `GET /api/stock-movements?productId=&type=` | Owner, manager |
| `POST /api/returns/quote`, `POST /api/returns`, `GET /api/returns`, `GET /api/returns/:id` | Owner, manager; billing staff if the owner allows it in Settings |
| `GET /api/reports/sales?from=&to=&groupBy=day\|month`, `/products`, `/discounts`, `/suppliers`, `/stock?low=1` | Owner, manager |
| `GET /api/backup` (the whole database as a `.jsonl.gz` file; recorded in the audit log) | Owner |

`POST /api/sales` takes only product ids and quantities, never prices. It also needs an `idempotencyKey` (one per bill; resending it returns the bill already saved) and `expectedGrandTotalPaise` (the total shown on screen; if prices changed meanwhile the sale is refused with `PRICE_CHANGED`).

Money is sent and stored as whole paise (`sellingPricePaise: 2550` = ₹25.50).

Errors always look like `{ "error": { "code", "message", "details?" } }`.

## Layout

```
client/   React + TypeScript + Tailwind
server/   Node.js + Express + TypeScript + Mongoose
docs/     testing guide, decisions, deployment guide, launch checklist; specs/ has the original requirement documents
render.yaml  Render hosting setup
```

Role permissions are defined in `server/src/utils/permissions.ts`. Translations are in `client/src/i18n/translations.ts`.
