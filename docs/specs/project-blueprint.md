<!-- Pasted by the owner in chat on 10 Dec 2026, saved here unchanged so the requirements stay with the code. -->

PUJA WHOLESALE BILLING SYSTEM
Complete Project Blueprint & Technical Documentation

A practical specification for a computer + mobile wholesale POS application
Version 1.0  |  Prepared: December 2026

 1. Project overview
The Puja Wholesale Billing System is a shared, online point-of-sale (POS), inventory and customer-account application for a puja wholesale shop. It is intended to run on desktop/laptop computers and mobile devices, using one central database so that products, bills, customers and stock remain consistent across devices.
The system is designed around fast counter billing: scan a product QR/barcode, add it to the current bill, adjust quantity, apply an optional manual bill discount, take payment, complete the sale, update stock, print a receipt and share the invoice through WhatsApp.
Item	Decision / scope
Application type	Web-based POS with responsive computer and mobile UI
Primary users	Shop owner / administrator and billing staff
Languages	English + Hindi interface
Design direction	Premium Professional: clean, fast, readable, business-focused
Database	Central online database; not browser-only localStorage
Hardware	USB 2D QR/barcode scanner and USB thermal label/receipt printer
Delivery status	This package is a project blueprint, not a completed or tested application

2. Main objectives
•	Create and manage products, prices, barcodes/QR codes and stock.
•	Make counter billing fast through continuous scanning.
•	Support manual discount percentage on the complete bill and calculate the discount amount automatically.
•	Record cash, UPI and credit (Udhar) payments.
•	Automatically reduce stock only when a sale is successfully completed.
•	Print a customer receipt and share a PDF invoice through WhatsApp.
•	Track purchases, stock adjustments, damaged goods, returns and customer balances.
•	Provide sales, inventory and outstanding-credit reports.
•	Keep desktop and mobile data synchronized through a shared backend.
3. Recommended technology stack
Layer	Recommended technology	Purpose
Frontend	React + TypeScript	Responsive user interface for desktop and mobile
UI styling	Tailwind CSS	Consistent, clean, responsive design
Backend	Node.js + Express + TypeScript	Business rules, authentication, APIs and transactions
Database	MongoDB Atlas	Central online storage for products, sales, stock and customers
Database access	Mongoose	Schemas, validation and database queries
Authentication	JWT + secure password hashing (bcrypt)	Role-based login and protected APIs
QR generation	qrcode library	Generate unique QR codes for products
Barcode reading	Browser camera library (optional) + USB 2D scanner	Read QR/barcodes at billing counter
PDF invoice	PDFKit or a server-side HTML-to-PDF solution	Generate invoice PDF for WhatsApp and download
Printing	Browser print for first version; local print bridge/Electron for silent printing	Connect to USB thermal printers
WhatsApp	WhatsApp Business Platform / Cloud API	Send invoice PDF automatically with approved templates/opt-in
Hosting	Vercel (frontend) + Render/Railway (API) + MongoDB Atlas	Deploy online; select plans based on reliability and usage
Version control	Git + GitHub	Track code and collaborate

Why this stack: React/TypeScript is suitable for a responsive interface; Node/Express keeps server logic in JavaScript/TypeScript; MongoDB Atlas provides a shared online database. A USB scanner commonly behaves like a keyboard and can type a scanned code into the focused scan field. A 2D scanner is required for QR codes. Silent/reliable thermal printing may need a local print service or Electron desktop wrapper; ordinary browser printing may show the system print dialog.
4. Application modules
Module	What it does
Dashboard	Today’s sales, number of bills, cash/UPI/credit totals, low-stock alerts, top products and outstanding customer balances.
Products	Add/edit products, product code, QR/barcode, name, category, unit, purchase price, fixed wholesale selling rate, MRP, opening stock and reorder level.
QR & barcode centre	Generate unique product IDs (for example P0001), create QR images, print one label or bulk label sheets, and support existing manufacturer barcodes.
Billing / POS	Continuous scanning, product lookup, cart, quantity changes, line totals, bill subtotal, manual bill discount percentage, final payable, payment method and customer selection.
Customers	Name, phone/WhatsApp number, address (optional), purchase history, total due and payment history.
Purchases / Stock IN	Supplier, purchase invoice, products, quantities, purchase rates and stock increase.
Stock OUT / Adjustments	Damage, expiry, internal use, correction and reason-based stock adjustment with audit history.
Returns	Record returned items, reason, refund/store credit and stock-restock decision.
Udhar / Credit ledger	Credit sales, customer payments, balance due, due history and payment receipts.
Bills history	Search by bill number, date, customer or payment type; view, download, reprint or share invoice.
Reports	Daily/monthly sales, product-wise sales, profit estimate, stock valuation, low stock, discount totals, payment summary and outstanding credit.
Settings	Shop details, tax settings if applicable, invoice numbering, language, users/roles, printer settings and WhatsApp API configuration.

5. Billing workflow (counter process)
1.	Staff logs in and opens the Billing / POS screen.
2.	Select or search the customer, or use a walk-in customer option.
3.	Scan the QR/barcode. The scanner types the code into the focused scan field.
4.	The backend looks up the product and returns its name, fixed selling rate, unit and stock availability.
5.	The product is added to the cart. Scanning the same product again increases its quantity by one.
6.	Staff can change quantities or remove a line. The selling rate is controlled by product settings and is not editable by ordinary billing staff.
7.	The system calculates the subtotal automatically.
8.	Staff optionally enters a manual discount percentage for the whole bill. The system calculates the discount amount and net payable immediately.
9.	Select payment method: cash, UPI, credit, or split payment if enabled.
10.	On Complete Sale, the backend validates stock and payment, creates the bill and stock movements in one database transaction where supported.
11.	After successful completion, stock is reduced, the invoice/PDF is generated, and the bill is saved in history.
12.	Print the receipt and send the PDF invoice via WhatsApp according to the configured sending mode.
6. Manual bill discount rules
The billing screen must include a manually editable Discount (%) field. The discount applies to the complete bill subtotal before any configured tax calculation. The system must show subtotal, discount percentage, discount amount and final payable as separate values.
Example	Value
Subtotal	₹10,000.00
Manual discount	10%
Discount amount	₹1,000.00
Final payable before tax (if tax is configured)	₹9,000.00

Formula: discountAmount = subtotal × discountPercentage ÷ 100; netBeforeTax = subtotal − discountAmount. If tax is enabled, the owner/accountant must decide whether tax is calculated before or after discount to match local tax rules. Do not assume tax treatment; confirm it before production use.
•	Allow only a valid percentage from 0 to the configured maximum (default maximum can be 100%, owner may set a lower limit).
•	Recalculate instantly when the percentage changes.
•	Show the discount clearly on the on-screen bill, printed receipt, PDF and reports.
•	Store both the percentage and the exact discount amount in the saved sale record.
•	Do not change the master product selling rate when a bill discount is applied.
•	Optionally restrict discount permission to owner/manager roles and log who applied it.
7. QR and barcode design
Products without a barcode receive a system-generated unique ID such as P0001, P0002 and P0003. The QR code should contain only that stable product ID (or a non-guessable product token), not the price or product name. Product details remain in the database. This allows prices to change without reprinting labels.
•	Create one QR code when a new product is saved.
•	Allow printing a single label or bulk labels for selected products.
•	Support existing EAN/UPC or other supported barcodes as alternate scan codes.
•	If a scanned code is unknown, show an Add New Product / Map Existing Product flow.
•	Prevent duplicate product IDs and duplicate barcode mappings.
•	Use a 2D USB scanner for QR codes; a 1D-only scanner cannot read QR.
8. WhatsApp and printing requirements
WhatsApp options
Method	Behaviour	Trade-off
Official WhatsApp Business Platform / Cloud API	Backend sends the PDF/document message to the customer after bill completion, subject to customer opt-in and WhatsApp rules.	Best for automatic sending; requires business setup, API credentials, approved templates where applicable and ongoing charges/policies.
Click-to-chat fallback	Open WhatsApp with a prepared message; staff manually attaches/sends the PDF or uses a supported share flow.	Simpler to start, but not fully automatic and requires staff action.

Recommended implementation: design the application around the official WhatsApp Business Platform, but build a manual WhatsApp fallback. Store the customer's WhatsApp number with consent/opt-in status. Never expose API tokens in frontend code.
Printing options
•	Thermal receipt printer: print the final customer bill.
•	Thermal label printer: print QR/product stickers.
•	First version: browser print dialog, with tested printer paper size and receipt layout.
•	Advanced version: local print bridge or Electron desktop app for more reliable direct/silent printing.
•	Keep a Reprint button in Bill History; reprinting must not create a new sale or deduct stock again.
9. Core data model (database collections)
Collection	Important fields (illustrative)
users	name, email/username, passwordHash, role, active, createdAt
products	productCode, name, categoryId, unit, purchasePrice, sellingPrice, mrp, stockQty, reorderLevel, qrValue, barcodes[], active
categories	name, description
customers	name, phone, whatsappNumber, whatsappOptIn, address, openingBalance
suppliers	name, phone, address, notes
sales	billNumber, customerId, items[], subtotal, discountPercent, discountAmount, tax, grandTotal, paidAmount, dueAmount, paymentStatus, paymentMethods[], createdBy, createdAt
stockMovements	productId, type, quantity, referenceType, referenceId, reason, createdBy, createdAt
purchases	supplierId, purchaseNumber, items[], total, createdBy, createdAt
customerPayments	customerId, saleId, amount, method, reference, createdAt
returns	saleId, items[], reason, refundAmount, restockDecision, createdBy, createdAt
settings	shopName, address, phone, invoicePrefix, language, taxConfig, discountLimit, printerConfig, whatsappConfig

Important: keep stock movement records as an audit trail. Do not rely only on a single stock number. The current stock should be updated safely on the server, and stock movements should explain every increase/decrease.
10. Suggested API routes
Method + route	Purpose
POST /api/auth/login	Sign in
GET /api/products?search=	Search products by name, product code or barcode
POST /api/products	Create product and assign product code
PATCH /api/products/:id	Update product details
POST /api/products/:id/labels	Prepare QR label data/PDF
POST /api/sales	Validate and complete a sale; save bill and deduct stock
GET /api/sales/:id	Fetch bill details
GET /api/sales	Search bill history
POST /api/sales/:id/print-data	Prepare receipt/PDF data
POST /api/sales/:id/whatsapp	Send invoice via configured WhatsApp provider
POST /api/purchases	Record purchase and increase stock
POST /api/stock-adjustments	Record damage/correction/stock movement
POST /api/customers/:id/payments	Record customer payment against due
GET /api/reports/sales	Sales report
GET /api/reports/stock	Stock and low-stock report

11. Security, reliability and business rules
•	Use HTTPS in production and store secrets only in backend environment variables.
•	Hash passwords; never store plain-text passwords.
•	Use role permissions (Owner/Admin, Manager, Billing Staff).
•	Validate all prices, quantities, discounts and stock on the server; frontend validation alone is not enough.
•	Use database transactions or equivalent safeguards for sale creation and stock deduction.
•	Use an idempotency key or duplicate-submit protection so a double click does not create two bills.
•	Keep audit logs for price changes, discounts, stock adjustments, returns and user actions.
•	Back up the database regularly and test restoration.
•	Do not store full card details. UPI should be recorded as a payment method/reference, not treated as card processing.
•	Define how to handle internet outages. A true offline mode needs a separate sync/conflict design and should not be assumed in the first version.
12. Recommended development phases
Phase	Build items	Acceptance check
1. Foundation	React app, API server, database, login, roles, shop settings	User can log in; frontend reaches API; data persists in cloud database.
2. Products & QR	Categories, products, fixed prices, stock opening, QR generation, barcode mapping, label printing	Create a product, print its QR, scan it and retrieve the correct product.
3. POS billing	Scanner input, cart, quantity changes, subtotal, manual discount percentage, payment selection, bill completion	Repeated scan increments quantity; discount math is correct; completed sale saves once and reduces stock once.
4. Customers & Udhar	Customer records, credit sales, payment collection, balance ledger	Customer due and payment history reconcile correctly.
5. Print & WhatsApp	Receipt/PDF, reprint, WhatsApp Cloud API integration and manual fallback	A completed bill can be printed and shared; reprint does not affect stock.
6. Inventory & reports	Purchases, stock adjustments, damage, returns, daily/monthly reports	Every stock change has a traceable movement; reports match saved sales.
7. Testing & deployment	Responsive testing, permissions, backups, monitoring, production deployment	Tested on target computer/mobile and actual scanner/printers before shop launch.

13. Testing checklist
•	Scan a known QR code and confirm the correct product is added.
•	Scan the same code five times and confirm quantity becomes five.
•	Scan an unknown code and confirm the system offers product creation/mapping.
•	Change quantity and confirm totals update correctly.
•	Enter 10% discount on ₹10,000 and confirm discount ₹1,000 and net ₹9,000 (before tax).
•	Try invalid discount values such as negative, blank, text or above configured maximum.
•	Complete a sale and confirm stock reduces exactly once.
•	Double-click Complete Sale / retry after network delay and confirm duplicate bill is not created.
•	Print receipt on the actual thermal printer and verify alignment and paper width.
•	Print QR labels and scan them from actual product packaging.
•	Send a test invoice to an opted-in test number through the configured WhatsApp method.
•	Reprint an old bill and confirm stock does not change.
•	Check desktop and mobile show the same updated products, bills and stock.
•	Test backup restoration and user permission restrictions.
14. Suggested project folder structure
puja-wholesale-billing/
├── client/                    # React + TypeScript frontend
│   ├── src/
│   │   ├── components/
│   │   ├── pages/              # Dashboard, POS, Products, Customers, Reports
│   │   ├── features/           # billing, inventory, QR, customers
│   │   ├── services/           # API client
│   │   ├── i18n/               # English and Hindi translations
│   │   └── types/
│   └── package.json
├── server/                    # Node.js + Express + TypeScript API
│   ├── src/
│   │   ├── config/
│   │   ├── models/
│   │   ├── routes/
│   │   ├── controllers/
│   │   ├── services/           # sales, stock, PDF, WhatsApp
│   │   ├── middleware/
│   │   └── utils/
│   └── package.json
├── docs/                      # requirements, setup, testing
├── .env.example               # placeholder variable names only
├── .gitignore
└── README.md
15. Build and deployment method
13.	Create a GitHub repository and keep frontend and backend in the same repository (monorepo) for a beginner-friendly start.
14.	Develop locally on Windows using VS Code, Node.js LTS, Git and a MongoDB Atlas development database.
15.	Build the frontend and backend in separate folders; configure the frontend API base URL through environment variables.
16.	Deploy the frontend to Vercel and the API to a Node-compatible host such as Render or Railway; host MongoDB on Atlas.
17.	Configure production environment variables, CORS allowlist, HTTPS, database access rules and backups.
18.	Test with the actual 2D scanner, receipt printer and label printer before using it for live billing.
19.	Start with browser printing and manual WhatsApp fallback; add direct printing and official WhatsApp API once the basic billing flow is stable.
16. Costs and operational considerations
Exact costs depend on hosting plans, database usage, WhatsApp conversation/template pricing, printer models, label rolls and receipt paper. Confirm current provider pricing before purchase. WhatsApp API access may require Meta Business setup, number verification and compliance with opt-in and messaging rules. A regular WhatsApp personal account should not be automated using unofficial scripts.
17. Decisions still required before production
•	Shop name, address, phone number and invoice header/footer details.
•	Whether GST/tax applies, the applicable tax configuration and whether prices are tax-inclusive.
•	Whether discount is allowed for all staff or only owner/manager, and the maximum discount percentage.
•	Exact scanner, receipt printer and label printer models; receipt paper width and label size.
•	Whether WhatsApp automatic sending will use the official Business Platform, and confirmation of customer opt-in process.
•	Whether split payments (for example cash + UPI) are required in the first release.
•	Whether offline billing is required during internet outages.
18. Final recommendation
Build the system in phases rather than attempting every feature at once. First complete login, product master, QR/barcode scanning, POS billing, manual percentage discount, stock deduction and receipt printing. Then add customers/Udhar, WhatsApp API, purchases, returns and reports. This order gets the most important shop-counter workflow working early and reduces debugging complexity.
This document is a requirements and architecture blueprint. It does not contain a finished application, production credentials, configured WhatsApp account, printer drivers or deployed hosting environment. Those must be implemented and tested separately.
