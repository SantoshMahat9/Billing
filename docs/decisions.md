# Decisions

## Defaults chosen for Phase 1 (owner to confirm)

All can be changed.

| Topic | Current behaviour |
|---|---|
| Manager | Can manage products and stock, bill, reprint, give discounts, view reports. Cannot edit prices, manage staff or change settings |
| Billing staff | Can view products, bill and give Udhar. No discounts, returns or bill history. The owner can switch discounts, Udhar and returns on or off for billing staff in Settings; the server enforces it at once |
| Maximum discount | 100% until the owner sets a lower limit |
| Login length | 12 hours per device |
| Creating accounts | Anyone can press **Create account** on the sign-in screen, but the account can't sign in until the owner approves it on the Staff screen and chooses its role. Rejecting deletes the request. The owner sees a reminder on Home. At most 20 can wait at once. The owner can also add staff directly, with no approval step. The very first owner is still made with `npm run create-owner`, so a stranger can never become the owner of a new shop |
| Adding products | Owner only, because a new product needs a price. Managers can edit names, categories, barcodes and deactivate products |
| Purchase price | Hidden from billing staff |
| QR content | Only the product code (P0001). Price is never in the QR |
| Labels | 50 × 25 mm by default, changeable on the label screen (saved per device). Price not printed unless ticked |
| Units | Piece, packet, box, dozen, bundle, kg, gram, litre, ml |
| Whole quantities | Piece, packet, box, dozen and bundle must be sold in whole numbers; kg, gram, litre and ml allow up to 3 decimals |
| Selling without stock | Refused. The bill can't be completed if any item has less stock than the quantity |
| Tax | None on bills until the GST decision is made |
| Payment | Cash, UPI, Udhar, or Split. Cash received is optional on a cash bill; if entered, change is shown and saved |
| Split bills | Any mix of cash now, UPI now and Udhar for the rest, for example ₹300 cash + ₹200 UPI, or ₹5,000 cash now and the rest on Udhar. Paying more than the bill is refused. Any Udhar part needs a chosen customer. The bill shows as "Split" and the receipt, PDF and WhatsApp message list each part. Cash received and change are not recorded on split bills. A split that is all one method is saved as that method |
| Scanning with the cursor in another box | On the billing, purchase, stock and product screens, a scan made while the cursor is in a quantity, price, discount, cash or search box still finds the product, and that box keeps what it had. The app tells a scan from typing by its speed, so a very slow scanner is treated as typing: the code then lands in the box, and a quantity or amount that makes no sense blocks saving |
| Blank discount box | Means no discount (0%). Negative, text, more than 2 decimals or above the maximum are refused |
| Rounding | Line totals and discounts round to the nearest paisa (half up). Rounding the bill to the nearest rupee is a switch in Settings, **off** by default (50 paise rounds up). When on, the round-off is a line of its own on the screen, receipt, PDF and sales report, and refunds on those bills are in whole rupees too; returning everything gives back exactly what was charged. Bills already made do not change |
| Bill numbers | `<prefix>-000001`, one sequence for the whole shop |
| Udhar sales | Any staff member who bills can give Udhar (the owner can limit this to owner and managers in Settings), but only to a chosen customer. The whole bill becomes Udhar, or only the unpaid part of a split bill |
| Udhar payments | Owner and manager only. Receipts are numbered RCPT-000001. Paying more than is due is refused (no advance credit) |
| Old Udhar | Owner or manager can enter what a customer already owed when adding them. It can't be changed afterwards |
| Udhar limit | None unless the owner or a manager sets one on the customer. A bill that would take the customer past it is refused for everyone, including the owner; raise the limit first. 0 means no Udhar. Lowering it below what is already owed only stops new Udhar |
| Udhar without a bill | Owner and manager only, for example ₹500 cash lent. Given as cash, UPI or "other" (no money left the shop, such as a forgotten old amount). A reason is always asked for, and it prints on the customer's statement. Numbered UDH-000001. The Udhar limit applies. It can't be edited or deleted; if too much was entered, take the difference back with "Receive Udhar payment" using the same method (for "other", that payment also shows in cash or UPI in). Goods should always be billed: this does not change stock |
| Promised payment date | One date per customer, set by the owner or a manager, today or later, only while something is due. After that day the customer shows as late: on the customer list, in Reports → Udhar and on Home. A part payment keeps the date; when nothing is due it is removed. It does not stop new Udhar |
| Udhar reminder | Opens WhatsApp with a message typed in (amount, promised date, shop name); a person presses Send. The app never sends reminders by itself. A warning shows if the customer has not agreed to WhatsApp messages |
| Account statement | A PDF in English or Hindi, for the whole account or chosen dates (with the balance before them). Anyone who can see the customer's account can make it |
| Customers | Billing staff can add and edit customers. Phone numbers are stored without spaces. Two customers may share a phone number |
| WhatsApp consent | A tick box on the customer, for bills and Udhar reminders; the date and the person who ticked it are recorded |
| Receipt paper | 80 mm by default; 58 mm can be chosen in Settings. The paper size itself is set in the printer's Windows settings |
| Printing after a sale | Off by default. Each computer can turn on "Print the receipt after every sale" on the billing screen. Print receipt / Download PDF are always on the screen after a sale |
| Reprinting | Owner and manager can find and reprint any bill. Billing staff can reopen and reprint only bills they made. Reprinting never changes the bill or stock |
| PDF invoice | A4, in English or Hindi (follows the language chosen on screen). Titled "Bill", not "Tax invoice", until the GST decision |
| Sending on WhatsApp | By hand: WhatsApp opens on that device with the bill summary typed in, and a person presses Send. A 10-digit number is taken as Indian (+91). If the customer has not agreed, a warning is shown, but sending is not blocked. On phones (and Windows) "Share PDF" sends the PDF file itself |
| Shop time zone | Asia/Kolkata for dates on the PDF and for which day a sale counts in reports (`SHOP_TIMEZONE` in server/.env) |
| Purchases | Owner and manager. Supplier is optional (cash purchase at the market). The product's purchase price becomes the cost on the latest purchase; the selling price never changes from a purchase. Saved purchases cannot be edited: a mistake is fixed with a stock correction, and if money was owed on it, a correction on the supplier's account |
| Paying for a purchase | Every purchase must say whether it was paid in full, in part, or is to be paid later; nothing is assumed. Methods: cash, UPI, bank (transfer or cheque). One method per purchase. Whatever is not paid is added to what the shop owes, so it needs a named supplier |
| Money owed to suppliers | Owner and manager only. Each supplier has an account: old balance, purchases, payments and corrections, with a running balance. Payments are numbered SPAY-000001. Paying more than is owed is refused (no advances to suppliers) |
| Supplier corrections | For goods sent back, a discount or a mistake: lowers or raises what is owed without money, always with a reason, and is kept in the audit log. It does not change stock; goods sent back also need a stock adjustment |
| Old supplier balance | Can be entered once, when adding the supplier or later. A wrong one is fixed with a correction |
| Purchases saved before supplier payments were built | Shown as "payment was not recorded". They are not counted as paid or as owed; enter anything still owed as the old balance |
| Stock adjustments | Owner and manager. Reasons: damaged, expired, used in the shop, correction, stock count, other. "Correction" and "Other" need a written reason. Stock can never go below zero. A stock count sets the stock to what was counted, and is recorded even if nothing changed |
| Returns | Owner and manager (billing staff too if the owner allows it in Settings, which also lets them open and reprint every bill). Always against a saved bill, never more than was sold. The refund is the bill price less the bill's discount. Each item is either put back in stock or not (damaged). The refund is cash, UPI, or taken off the customer's Udhar (not more than they owe). On a bill that had Udhar on it, the return screen starts with "take off Udhar". A return slip can be printed after saving, and again later from the bill |
| Profit in reports | Estimate only: sale amount less the purchase price saved on each bill line when it was sold. Expenses and tax are not included. Bills made before this phase have no saved cost |
| Reports | Owner and manager. "Cash in" = cash sales − cash refunds + Udhar paid in cash − cash lent without a bill, useful for matching the cash drawer. A split bill counts each part where it belongs: its cash part in cash, its UPI part in UPI, its unpaid part in Udhar given. Money paid to suppliers is **not** taken off "Cash in"; it is in the Suppliers report, by method |

## Defaults chosen for Phase 7 (owner to confirm)

| Topic | Current behaviour |
|---|---|
| Hosting | One Render web service (Singapore) serves the app and the API from one HTTPS address, with MongoDB Atlas in the same region. The original proposal (app on Vercel, API on Render) still works through settings, but one address needs no cross-site setup and one certificate. See docs/deployment.md |
| Render plan | Free during the trial (owner's choice). It sleeps when idle, so the first scan after a quiet spell waits about a minute. Switch to the paid Starter plan before real use |
| Deploys | Manual (`autoDeploy: false`), after taking a backup, outside shop hours |
| Backups | The owner can download one from Settings on any device. The shop computer saves one every night (Windows Task Scheduler, newest 30 kept) using a read-only database user. Files are compressed JSON, one record per line |
| Restore | Only from the command line (`npm run restore`), never from the app. Refuses a database that has data unless `--replace` is given and the database name is typed. Everyone signs in again afterwards |
| Backup contents | Everything except sign-in sessions, including the audit log. Staff passwords are stored only as hashes |
| Monitoring | `/api/health` checks the server and database; UptimeRobot (free) watches it. One log line per request (no passwords or tokens); error messages show a reference to find the error in the logs |
| Dashboard (Home) | Owner and manager: today's net sales, bills, cash in, UPI in, Udhar given and collected, discount given; the first four compared with **yesterday up to the same time of day** (a morning is never compared with a whole day). Also low-stock products, total Udhar outstanding, and the latest bills. The figures come from the same report as Reports → Sales. Refreshes when the tab is reopened or with Refresh, not on its own. Billing staff see a "Start billing" button and no money figures |
| Device check | Home → Check devices: scanner test (code, Enter key, speed, product), receipt test slip with a width ruler, Hindi and ₹, link to labels, screen size, connection and PDF-sharing support. Everyone can open it; the label link is for owner and manager |
| Sign-in token | Stays in the browser's local storage. It is protected by the strict content security policy (only the app's own scripts can run), server-side sessions that end at sign-out, and 12-hour expiry. A cookie would add cross-site request risks for little gain with one address |
| Login limit | 10 failed sign-ins per 15 minutes per internet address. Everyone at the shop shares one address, so repeated wrong passwords by one person can block sign-in for all for up to 15 minutes. Successful sign-ins do not count |
| Request limits | Only sign-in is rate-limited. Everything else needs a valid login |
| Automatic WhatsApp | Through Meta's official WhatsApp Cloud API only; off until configured on the server. Sends the bill PDF with one approved template (English or Hindi, following the screen). Strict, unlike sending by hand: only to customers who agreed, only to the number saved on the customer. Anyone who can open the bill can send it. Pressing twice sends once; a failed attempt can be retried. Every attempt is listed on the bill (accepted, sent, delivered, read, or not sent with the reason) and recorded in the audit log. Delivery updates come from Meta's webhook and must carry Meta's signature |
| Offline | Not built. The app needs the internet; the outage fallback is a paper bill book (see docs/deployment.md) |

## Still open

| Decision | Needed before |
|---|---|
| Shop name, address, phone and the message at the bottom of the bill (enter in Settings) | Before launch; they appear on every receipt and PDF |
| Scanner model (must be a USB **2D** scanner to read QR) | Phase 2 testing |
| Label printer model and label size | Phase 2 label printing |
| GST: does it apply, are prices inclusive, is it calculated before or after discount (ask an accountant) | Before launch (bills currently have no tax) |
| Should billing staff be allowed to give Udhar (now: yes) and take returns (now: no)? Which customers need an Udhar limit? Switches in Settings and on the customer | Before launch |
| Offline billing during internet outages | Not built; billing needs the server |
| Round bills to the nearest rupee (now: no)? A switch in Settings | Before launch |
| Receipt printer model and paper width (to test real printing) | Hardware tests in docs/launch-checklist.md |
| Advances to suppliers (paying before the goods come)? A due date for each purchase, with reminders? | Not built. Tell us if you need them |
| Store credit (a customer balance in their favour)? | Not built. Tell us if you need it |
| Automatic WhatsApp sending is built but off. Turning it on needs a Meta WhatsApp Business account, a number, a permanent token and an approved template, and Meta charges per message. Do you want it, or is sending by hand enough? | Whenever you decide; the manual way works without it |

## Speed check

Measured on the development computer with 3,000 products, 2,000 customers, 40,000 bills over a year and 240,000 stock records. Typical time for the server to answer: scan 8 ms, complete a 10-item sale 31 ms, search products 14 ms, first page of bills 45 ms, month sales report 46 ms, full-year sales report 0.5 s, full-year product report 1.1 s. Online, the internet connection and the hosting plan add to this, so it should be checked again on the live address.

## Technical notes

- Money is stored as whole paise and quantities as whole thousandths (`stockMilli`), to avoid rounding errors.
- A customer's Udhar (`balancePaise`) only changes with a bill's Udhar part, Udhar without a bill, a payment or a return, in the same transaction. The account screen rebuilds the balance from all of these and the opening Udhar and warns if it ever differs.
- What is owed to a supplier (`balancePaise`) works the same way: it only changes with a purchase, a payment, a correction or the one-time old balance, and the account screen rebuilds and checks it.
- Stock can't be edited directly. Every change (opening, sale, purchase, return, adjustment) writes a `StockMovement` record in the same transaction, and the product's stock history checks that the records add up to the stock.
- Two returns of the same bill at the same moment cannot return more than was sold: both write to the bill, so the database makes them take turns.
- Creating a product uses a database transaction, so the database must be a replica set (Atlas is; `npm run dev:db` starts one).
- Login uses a JWT plus a server-side session record, so signing out, deactivating a user or resetting a password takes effect immediately.
- The PDF is drawn on the server with PDFKit and the Noto Sans fonts (SIL Open Font License, in `server/assets/fonts`), so Hindi prints correctly on any device.
- The receipt is plain HTML printed through the browser, so any Windows receipt printer with a driver works. No special printer software is needed.
- The browser keeps the token in `localStorage`; reviewed in Phase 7 and kept (see the Phase 7 table).
- Security headers (helmet): content security policy allowing only the app's own scripts, HSTS, no `X-Powered-By`. The production server also serves the built app, with long caching for hashed files and none for `index.html`.
