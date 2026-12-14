<!-- Pasted by the owner in chat on 10 Dec 2026, saved here unchanged so the requirements stay with the code. -->

PUJA WHOLESALE BILLING SYSTEM
PHASE 0 — PRODUCT FOUNDATION
Requirements • Architecture • Data Design • User Flows • UI/UX • Risks
Version 1.0 | Documentation baseline

 01 — Product Vision
Product
**Puja Wholesale Billing System** — a bilingual, shared-data POS and inventory application for a puja wholesale shop.
Vision
Make counter billing quick and reliable: scan a QR/barcode, identify the product, add it to the cart, apply an optional manual bill discount, accept payment, complete the sale, update stock, print the receipt and share the invoice through WhatsApp.
Target devices
•	Windows desktop/laptop at the billing counter.
•	Mobile phone for owner/authorized staff.
•	Both devices use the same online backend and database.
Primary users
•	Owner / administrator
•	Manager
•	Billing staff
Core value
•	Faster scanning-based billing.
•	Consistent product pricing.
•	Accurate stock movement.
•	Customer and Udhar tracking.
•	Printed and WhatsApp-shared invoices.
•	Sales and inventory visibility.
Product principles
1.	Keep the billing screen fast and uncluttered.
2.	Store product prices centrally; do not let ordinary cashiers edit master selling prices.
3.	Store discount separately from product prices.
4.	Deduct stock only after a sale is successfully committed.
5.	Keep an audit trail for stock changes, discounts, returns and important edits.
6.	Make desktop and mobile data consistent through the server.
7.	Never represent an unimplemented feature as completed.
Success measures
•	A known QR/barcode resolves to the correct product.
•	Repeated scans increase quantity rather than duplicate unrelated lines.
•	Bill totals and discount calculations are correct.
•	A completed sale reduces stock exactly once.
•	A saved bill can be reprinted without changing stock.
•	Authorized users can view the same current data on desktop and mobile.
Out of scope for the first release
•	Full offline synchronization with conflict resolution.
•	Accounting/ERP replacement.
•	Unofficial WhatsApp automation.
•	Direct printer control until the selected hardware and print method are tested.

 02 — Software Requirements Specification (SRS)
1. Scope
Build a responsive web-based POS and inventory system for a puja wholesale shop. The system supports English and Hindi and shares data across computer and mobile.
2. Functional requirements
Authentication and roles
•	Users sign in securely.
•	Roles: Owner/Admin, Manager and Billing Staff.
•	Permissions control product price edits, discounts, stock adjustments, reports and settings.
Product catalogue
•	Create, edit, deactivate and search products.
•	Store product code, name, category, unit, purchase price, fixed wholesale selling price, MRP (optional), stock and reorder level.
•	Generate unique internal IDs such as P0001.
•	Generate QR codes containing a stable product identifier, not the selling price.
•	Support existing barcodes as additional lookup codes.
•	Unknown scans offer a controlled product-create or barcode-mapping flow.
POS billing
•	Scanner input is continuously available/focused.
•	Scan resolves product and adds it to cart.
•	Repeated scan of the same product increases quantity.
•	Staff can edit quantity and remove a line.
•	Ordinary billing staff cannot change master selling price.
•	Subtotal, discount and payable amount update immediately.
•	Complete sale records bill and stock movement safely.
Discount
•	A manual bill-level percentage field is available.
•	Discount amount = subtotal × percentage ÷ 100.
•	Discount is stored separately and shown on invoice and reports.
•	Owner can configure a maximum discount percentage and permission policy.
•	Discount must not alter product master selling price.
•	Tax treatment, if applicable, must be configured after business/accounting confirmation.
Payments and customers
•	Payment methods: cash, UPI and credit/Udhar.
•	Customer can be selected or use a walk-in customer.
•	Record customer phone and WhatsApp number.
•	Credit balance and payment history are visible.
•	Split payment can be decided before implementation.
Printing and WhatsApp
•	Generate a receipt and PDF invoice.
•	Support receipt reprint from bill history.
•	Reprint must not create a sale or reduce stock again.
•	WhatsApp automatic PDF delivery uses official WhatsApp Business Platform/API with customer opt-in.
•	Provide a manual WhatsApp fallback if API integration is not configured.
•	Product QR labels can be printed singly or in bulk.
Inventory
•	Purchase/stock-in increases stock.
•	Sale/stock-out decreases stock.
•	Damage, correction, return and other adjustments create reason-coded stock movements.
•	Returns record whether returned goods are restocked.
Reports
•	Daily/monthly sales.
•	Payment method totals.
•	Discount totals.
•	Product-wise sales.
•	Current stock and low-stock list.
•	Customer outstanding balances.
•	Profit figures are estimates unless all cost/return/tax rules are defined.
3. Non-functional requirements
•	Responsive on desktop and mobile.
•	HTTPS in production.
•	Password hashing and role-based access.
•	Server-side validation of prices, quantities, discounts and stock.
•	Duplicate-submit protection for sale completion.
•	Database backups and restore testing.
•	Audit trail for sensitive actions.
•	Clear error messages and loading states.
4. Business rules
•	Product QR identifies product only; price is read from the database.
•	Product master selling price is controlled by authorized roles.
•	Bill discount is independent from product selling price.
•	Stock is changed only by committed stock movements.
•	Reprinting is read-only.
•	All devices use central server data.
5. Acceptance criteria
•	A known code resolves correctly.
•	Repeated scans increment quantity.
•	Discount calculation is correct for valid percentages.
•	Invalid discount values are rejected.
•	Sale creates one bill and one set of stock movements.
•	Desktop and mobile show consistent data.
•	Reprint leaves stock unchanged.

 03 — User Personas
Persona A: Shop Owner / Administrator
**Goals:** Control product catalogue, pricing, staff access, discount limits, reports, stock and business settings.
**Needs:**
•	Add/edit products and wholesale rates.
•	Create staff accounts and permissions.
•	Approve or control discounts.
•	Review sales, stock, Udhar and discount reports.
•	Configure WhatsApp and printer settings.
**Permissions:** Full access, including settings and audit history.
Persona B: Manager
**Goals:** Supervise daily operations and resolve routine issues.
**Needs:**
•	View dashboard and reports allowed by owner.
•	Manage products/stock where authorized.
•	Review bills, returns and customer balances.
•	Apply discounts within configured limits.
**Permissions:** Configurable; cannot change owner/security settings unless granted.
Persona C: Billing Staff
**Goals:** Complete customer bills quickly and accurately.
**Needs:**
•	Scan products.
•	Change quantities.
•	Select customer and payment method.
•	Apply discount only if permitted.
•	Print and share invoice.
•	Search/reprint completed bills if authorized.
**Restrictions:** Cannot change master product rates, user roles or system settings by default.
Persona D: Customer
**Goals:** Receive an accurate bill and understand amount paid or due.
**Needs:**
•	Clear item names, quantities, rates and totals.
•	Discount displayed separately.
•	Printed receipt or PDF on WhatsApp.
•	Due balance information where credit is used.
Role design principle
Use least privilege: each role receives only the permissions needed for its work. Final permissions and discount authority remain owner decisions.

 04 — User Flows
Flow A: Create product and QR
8.	Authorized user opens Products.
9.	Enters product name, category, unit, purchase price, fixed selling price and opening stock.
10.	System assigns a unique product code (example: P0001).
11.	System generates QR data tied to that product code.
12.	User previews and prints one or more labels.
13.	Staff scans the label to verify product lookup.
Flow B: Counter billing
14.	Staff signs in and opens POS.
15.	Selects customer or walk-in.
16.	Scans product code.
17.	System finds product and adds it to cart.
18.	Repeated scan increments quantity.
19.	Staff adjusts quantities if needed.
20.	System shows subtotal.
21.	Staff enters optional bill discount percentage.
22.	System displays discount amount and final payable.
23.	Staff selects cash, UPI or credit.
24.	Staff confirms Complete Sale.
25.	Server validates stock and creates bill/stock movements.
26.	Receipt/PDF becomes available.
27.	Staff prints and shares invoice.
Flow C: WhatsApp invoice
28.	Customer's WhatsApp number is selected/entered.
29.	System checks whether the required customer consent/opt-in is recorded.
30.	If official API is configured, backend sends the invoice according to WhatsApp rules.
31.	If not configured, staff uses the manual share/click-to-chat fallback.
32.	Message result/status is recorded where supported.
Flow D: Purchase / stock IN
33.	Staff with permission opens Purchases.
34.	Selects supplier and adds products/quantities/costs.
35.	Confirms purchase.
36.	System records purchase and stock-in movements.
37.	Stock balance updates.
Flow E: Damage / stock adjustment
38.	Authorized user selects product and quantity.
39.	Selects reason (damage, correction, expiry, internal use, other).
40.	Adds notes if needed.
41.	Confirms adjustment.
42.	System records who made the change and updates stock.
Flow F: Reprint a bill
43.	User opens Bill History.
44.	Searches and opens a completed bill.
45.	Selects Reprint or Share.
46.	System renders the saved invoice.
47.	No sale or stock movement is created.

 05 — System Architecture
Recommended architecture
A three-part web application:
48.	**Frontend:** React + TypeScript + Tailwind CSS.
49.	**Backend API:** Node.js + Express + TypeScript.
50.	**Database:** MongoDB Atlas accessed through Mongoose.
Logical flow
Browser/mobile UI → HTTPS API → authentication/authorization middleware → business services → MongoDB.
External integrations:
•	WhatsApp Business Platform/Cloud API for approved invoice messaging.
•	PDF generation service/library.
•	Browser print initially; local print bridge or Electron wrapper may be added after hardware tests.
•	USB 2D barcode/QR scanner at the billing counter.
Why this architecture
•	React supports responsive desktop/mobile screens.
•	TypeScript improves maintainability and catches many programming errors early.
•	Node.js/Express supports API and integration work in JavaScript/TypeScript.
•	MongoDB Atlas provides one central data source for all devices.
•	A backend service protects business rules and secrets from the browser.
Scanner behaviour
Many USB scanners operate as keyboard input. The POS keeps a scan field ready. A 2D scanner is required for QR codes; a 1D-only scanner is insufficient.
Printing strategy
•	First milestone: browser print dialog with correct receipt/label page sizes.
•	Later: local print bridge or Electron desktop application if silent/direct USB printing is required.
•	Confirm exact printer models, drivers, paper width and label dimensions before implementation.
WhatsApp strategy
Use official WhatsApp Business Platform/Cloud API for automated delivery. Keep credentials server-side. Record opt-in/consent and follow current WhatsApp policies. Manual sharing is the fallback.
Deployment proposal
•	Frontend: Vercel.
•	Backend: Render or Railway (or another Node-compatible host).
•	Database: MongoDB Atlas.
•	Domain and HTTPS configured before production.
Reliability
Sale completion must be protected against duplicate submissions. Stock and sale writes should use a database transaction where supported, or a carefully designed atomic/compensating workflow. Add backups and restore testing.

 06 — Database Design (Conceptual)
This is a proposed logical model. Exact schemas, indexes and transaction design are implementation tasks for a later phase.
Collections
users
•	_id
•	displayName
•	username/email
•	passwordHash
•	role
•	active
•	createdAt / updatedAt
products
•	_id
•	productCode (unique, e.g. P0001)
•	name
•	categoryId
•	unit
•	purchasePrice
•	sellingPrice
•	mrp (optional)
•	stockQty (derived/current balance, protected server-side)
•	reorderLevel
•	qrValue
•	barcodes[] (unique mappings)
•	active
•	createdAt / updatedAt
categories
•	_id, name, description, active
customers
•	_id
•	name
•	phone
•	whatsappNumber
•	whatsappOptIn / consent metadata
•	address (optional)
•	openingBalance
suppliers
•	_id, name, phone, address, notes
sales
•	_id
•	billNumber (unique)
•	customerId (optional for walk-in)
•	items[]: productId, productCode, nameSnapshot, quantity, unit, unitPrice, lineTotal
•	subtotal
•	discountPercent
•	discountAmount
•	taxAmount (only after tax policy is decided)
•	grandTotal
•	paidAmount
•	dueAmount
•	paymentMethods[]
•	status
•	createdBy
•	createdAt
stockMovements
•	_id
•	productId
•	movementType (opening, purchase, sale, damage, return, adjustment)
•	quantityDelta
•	referenceType / referenceId
•	reason
•	createdBy
•	createdAt
purchases
•	_id, purchaseNumber, supplierId, items[], total, createdBy, createdAt
customerPayments
•	_id, customerId, saleId (optional), amount, method, reference, createdBy, createdAt
returns
•	_id, saleId, items[], reason, refundAmount, restockDecision, createdBy, createdAt
settings
•	shop profile
•	invoice prefix/format
•	language preference
•	discount limit and permissions
•	printer configuration
•	WhatsApp integration status (never store secrets in client)
Important data rules
•	Product code and bill number must be unique.
•	QR contains a stable product identifier, not price.
•	Sale item snapshots preserve the price/name used at the time of sale.
•	Discount percentage and amount are both stored.
•	Stock movement ledger explains every stock change.
•	Do not calculate historical bills from today's product price.
•	Protect money calculations against floating-point rounding errors; use integer minor units (paise) or a decimal-safe strategy.

 07 — API Specification (Proposed)
All routes are proposals for implementation; they are not live endpoints.
Authentication
•	POST `/api/auth/login` — authenticate user.
•	POST `/api/auth/logout` — invalidate session/token as designed.
•	GET `/api/auth/me` — current user and permissions.
Products
•	GET `/api/products?search=` — search by name, product code or barcode.
•	POST `/api/products` — create product and assign code.
•	GET `/api/products/:id` — product details.
•	PATCH `/api/products/:id` — update allowed product fields.
•	POST `/api/products/:id/qr` — return QR label data.
•	POST `/api/products/barcode-map` — map an existing barcode.
Sales
•	POST `/api/sales/quote` — calculate/validate a draft cart and discount without committing sale.
•	POST `/api/sales` — complete sale and stock movements.
•	GET `/api/sales` — search bill history.
•	GET `/api/sales/:id` — saved bill detail.
•	GET `/api/sales/:id/invoice.pdf` — render saved invoice.
•	POST `/api/sales/:id/whatsapp` — request invoice send through configured provider.
Customers and payments
•	GET/POST `/api/customers`
•	GET `/api/customers/:id/ledger`
•	POST `/api/customers/:id/payments`
Inventory
•	POST `/api/purchases`
•	POST `/api/stock-adjustments`
•	POST `/api/returns`
Reports
•	GET `/api/reports/sales`
•	GET `/api/reports/stock`
•	GET `/api/reports/discounts`
•	GET `/api/reports/customer-dues`
API rules
•	Authenticate protected routes.
•	Enforce permissions on the server.
•	Validate all request bodies.
•	Use idempotency protection for sale completion.
•	Never trust totals supplied by the browser; recompute/validate server-side.
•	Return consistent error codes and messages.
•	Keep API secrets out of frontend responses.

 08 — UI/UX Design System
Design direction
Premium Professional: clean, restrained, high-contrast and fast. Avoid visual clutter, excessive gradients and unnecessary animations.
Navigation
Desktop sidebar:
•	Dashboard
•	Billing / POS
•	Products
•	QR & Barcode
•	Purchases
•	Inventory
•	Customers
•	Udhar / Payments
•	Bill History
•	Reports
•	Settings
Mobile:
•	Compact navigation with high-priority Billing, Products, Customers and Dashboard access.
•	Responsive pages and touch-friendly controls.
POS screen layout
•	Header: shop, current user, customer selector.
•	Main area: prominent scan input, cart table/list.
•	Summary panel: subtotal, Discount (%), discount amount, payable.
•	Payment controls: cash, UPI, credit (and split payment if approved).
•	Main action: Complete Sale.
•	Post-sale actions: Print Receipt, WhatsApp Share, New Bill.
Product form
Fields: product name, category, unit, purchase price, selling price, optional MRP, opening stock, reorder level, existing barcode(s). QR/product code is generated by the system.
Visual rules
•	Use readable typography and clear numeric alignment.
•	Keep primary actions obvious.
•	Show loading, empty, success and error states.
•	Confirm destructive actions.
•	Display discount separately from subtotal and final amount.
•	Do not allow cashier price edits unless explicitly authorized.
•	Support English and Hindi labels consistently.
Accessibility and usability
•	Keyboard-friendly scanning and billing.
•	Large touch targets on mobile.
•	Clear focus state for scanner input.
•	Do not rely on color alone to communicate errors or payment status.

 09 — Phase Roadmap
Phase 0 — Product Foundation (current documentation phase)
Requirements, personas, user flows, architecture, conceptual data model, API proposal, UI/UX direction, risks and unresolved decisions.
**Exit criteria:** Owner approves scope, tax assumptions, discount permissions, hardware choices and first-release priorities.
Phase 1 — Backend & Database Foundation
Project setup, environment configuration, database connection, user authentication, roles, validation, API error handling and audit foundations.
Phase 2 — Products & QR/Barcode
Product catalogue, categories, product IDs, QR generation, barcode mapping, unknown-code workflow and label printing.
Phase 3 — POS & Billing
Scanner workflow, cart, quantity logic, price lookup, bill calculations, manual percentage discount and sale completion with stock deduction.
Phase 4 — Customers, Payments & Udhar
Customer records, cash/UPI/credit, customer ledger, due collection and payment history.
Phase 5 — Invoice, Printing & WhatsApp
PDF invoice, thermal receipt, QR label print refinements, WhatsApp Business API and manual fallback.
Phase 6 — Inventory Operations
Purchases, stock IN/OUT, damage, returns, adjustments and movement history.
Phase 7 — Reports & Dashboard
Sales, payment, discount, product, stock and customer due reports.
Phase 8 — Responsive Mobile Experience
Mobile usability, shared data validation and device synchronization checks.
Phase 9 — Security & Quality
Permission audit, end-to-end tests, performance checks, backups, restore drills and error handling.
Phase 10 — Deployment & Launch
Production hosting, domain/HTTPS, environment secrets, hardware acceptance tests, staff training and launch checklist.
Delivery rule
A phase is complete only after implementation, tests and review are actually performed. Documentation alone does not mean the software feature is built.

 10 — Risk and Compliance Register
| Risk | Impact | Mitigation / decision |
|---|---|---|
| 1D scanner selected instead of 2D | QR labels cannot be scanned | Buy/test a USB 2D QR + barcode scanner |
| Printer model/driver incompatibility | Receipts or labels fail | Confirm model, Windows driver, paper width and label size; test before launch |
| Browser cannot silently print | Staff must confirm each print | Start with browser print; evaluate local print bridge/Electron later |
| WhatsApp API setup incomplete | Automatic invoice sending unavailable | Use official API setup and manual fallback |
| Missing customer opt-in | Messaging policy/compliance risk | Record consent and follow current WhatsApp rules |
| Duplicate Complete Sale submission | Duplicate bills and stock deduction | Idempotency key, server transaction and UI loading lock |
| Concurrent sales of last item | Overselling | Atomic stock validation/update |
| Product price changed after sale | Historical bill becomes inaccurate | Store item name/price snapshots in sale |
| Discount abuse | Margin loss | Owner-defined cap, role permission and audit record |
| Incorrect tax configuration | Incorrect invoice/tax reporting | Confirm applicable GST/tax treatment with qualified accountant before production |
| Internet outage | Online POS unavailable | Define outage procedure; offline sync is a separate future design |
| Data loss | Business disruption | Automated backups and tested restore process |
| Weak passwords or leaked secrets | Unauthorized access | Password hashing, MFA where available, secret management and least privilege |
Privacy and security baseline
•	Use HTTPS.
•	Hash passwords.
•	Keep API tokens server-side.
•	Restrict database network access.
•	Apply role-based authorization.
•	Log sensitive actions.
•	Back up and test restoration.
•	Collect only customer data needed for billing and communication.

 11 — Open Decisions
The following must be confirmed before implementation reaches the relevant feature.
| Decision | Proposed starting point | Owner confirmation |
|---|---|---|
| Shop name and invoice details | Configure in Settings | Pending |
| GST/tax applicability | Do not assume; confirm with accountant | Pending |
| Tax inclusive/exclusive pricing | Decide after tax review | Pending |
| Bill discount permission | Owner/Manager by default | Pending |
| Maximum bill discount | Configurable owner setting | Pending |
| Product-level discount | Bill-level discount first; add per-item only if required | Pending |
| Split payments | Decide whether required in first release | Pending |
| WhatsApp mode | Official Business Platform API plus manual fallback | Pending |
| WhatsApp opt-in process | Record customer consent | Pending |
| Receipt printer | Exact model and paper width needed | Pending |
| QR label printer | Exact model and label size needed | Pending |
| Scanner | USB 2D QR/barcode model | Pending |
| Offline billing | Not included in initial scope unless explicitly required | Pending |
| Languages | English + Hindi | Confirmed requirement |
| Devices | Computer + mobile | Confirmed requirement |
| Shared database | Central online database | Confirmed requirement |
| Product selling rate | Fixed master rate; cashier cannot edit by default | Confirmed requirement |
| Manual bill discount | Cashier/authorized user enters percentage; final amount recalculates | Confirmed requirement |
| WhatsApp + printed bill | Both required; automation method depends on API/hardware setup | Confirmed requirement |
Phase 0 approval checklist
•	[ ] Confirm shop profile and invoice format.
•	[ ] Confirm tax/GST rules.
•	[ ] Confirm discount authority and maximum percentage.
•	[ ] Confirm scanner and printer models.
•	[ ] Confirm WhatsApp API approach and opt-in.
•	[ ] Confirm split payment and offline requirements.
•	[ ] Approve Phase 1 scope.
