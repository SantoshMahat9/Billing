# Launch checklist

First learn the app and look for problems with the [testing guide](testing-guide.md), on the practice database. This list is for the real shop.

Work through this on the **real** counter computer, phone, scanner and printers, against the **live** address, before the shop starts using the app. Tick each line only after doing it.

"Already tested" means the behaviour is covered by the automated tests (server tests, plus browser tests on a computer-sized and a phone-sized screen). Those tests use a simulated scanner and printer, so every hardware line still has to be done by hand.

## A. Setup (see [deployment.md](deployment.md))

- [ ] Code in a private GitHub repository; `.env` not in it
- [ ] Two-step login on GitHub, Atlas and Render
- [ ] Atlas cluster in Singapore, users `puja_app` (readWrite) and `puja_backup` (read), network access limited
- [ ] Atlas tier's own backups checked and understood
- [ ] Render changed from the free trial plan to the paid Starter plan, so the app never sleeps
- [ ] Render service live; `/api/health` shows `"database":"up"`
- [ ] Own domain with HTTPS (optional)
- [ ] Owner account created; shop name, address, phone, bill footer, receipt width and maximum discount entered in **Settings**, and the four switches there (rounding, and what billing staff can do) decided
- [ ] Staff accounts created with the right roles; each person signs in once and changes nothing they shouldn't be able to
- [ ] UptimeRobot monitor on `/api/health`, alert reaching the owner's phone (test: suspend the Render service for 10 minutes)
- [ ] Nightly backup task on the shop computer, and a backup file found the next morning
- [ ] One restore practised on the local database ([deployment.md §7](deployment.md#7-practising-a-restore-do-this-monthly)), latest bills visible
- [ ] Internet-outage fallback agreed with staff (paper bill book)
- [ ] Only if you want automatic WhatsApp sending: Meta app, permanent token, approved English and Hindi template, Render settings, webhook ([deployment.md §10](deployment.md#10-automatic-whatsapp-sending-optional)); a real bill sent to your own number arrives with its PDF and shows Delivered/Read

## B. Hardware (open **Home → Check devices** on each computer and phone)

| Check | How | Done |
|---|---|---|
| Scanner is a **2D** scanner (reads QR) | Scan a printed product label: the device page shows the code, "Enter key ✓ Received", "fast, as a scanner types" and the right product | [ ] |
| Scanner sends Enter | If the page warns "no Enter key followed", set the scanner to add Enter (CR) using the setup barcode in its manual | [ ] |
| Scanner reads packet barcodes | Scan a few manufacturer barcodes; unknown ones say "no product has this code yet", which is right until they are linked to a product | [ ] |
| Scan with the cursor in the wrong box | On the billing screen click in a quantity box, then scan another product: the product is added and the quantity stays as it was | [ ] |
| Scanner keyboard layout | The code shown matches the label exactly (no swapped characters) | [ ] |
| Receipt printer, paper width | **Print test slip**: the box and ruler are complete with nothing cut off, Hindi and ₹ print clearly. If not, set paper size and margins *None*, scale 100% in the print window, or change the width in Settings | [ ] |
| Receipt printer, a real bill | Make a bill, print it, check alignment, totals and the footer | [ ] |
| Label printer | **Products → Print labels**: print one label on the real label roll, stick it on a packet, scan it with the scanner | [ ] |
| Phone | Open the live address on the shop phone, add it to the home screen, sign in, look up a bill, open its PDF, share it to WhatsApp | [ ] |
| Same data everywhere | Make a bill on the counter computer and see it (and the lower stock) on the phone | [ ] |

## C. The Blueprint testing checklist

| Test | Already tested | Still to do by hand |
|---|---|---|
| Scan a known QR code → correct product added | Yes (simulated scanner) | With the real scanner and labels |
| Scan the same code five times → quantity 5 | Yes | With the real scanner |
| Unknown code → offers product creation/mapping | Yes | With a real packet barcode |
| Change quantity → totals update | Yes | — |
| 10% discount on ₹10,000 → discount ₹1,000, net ₹9,000 (before tax) | Yes | — |
| Invalid discounts (negative, blank, text, above the maximum) refused | Yes, on screen and on the server: negative, text, above the maximum and more than 2 decimals are refused. A **blank** box means no discount (0%), by design | — |
| Complete a sale → stock reduces exactly once | Yes | — |
| Double-click Complete sale / retry after a network delay → no duplicate bill | Yes (same request sent again returns the same bill) | — |
| Split bill: ₹300 cash + ₹200 UPI, and ₹500 cash + ₹300 Udhar → each part on the bill and in reports; Udhar goes up only by the unpaid part | Yes | Print one split receipt on the real printer |
| Cash lent without a bill → Udhar goes up, "Cash in" goes down, and the statement PDF adds up | Yes | — |
| Udhar reminder on WhatsApp → opens the right chat with the right amount | The link and message only | **Yes**: send one to your own number |
| Purchase part paid, then a payment to the supplier → the account adds up and can't be overpaid | Yes | Enter each supplier's old balance before opening |
| Rounding, Udhar limit and the billing staff switches: the server refuses what is switched off, even if the screen is out of date | Yes | — |
| Return slip prints, and reprinting it records no second return | Only in the browser | Print one on the real printer |
| Print the receipt on the real thermal printer, check alignment and width | Only in the browser | **Yes**: section B |
| Print QR labels and scan them from real packaging | Only as a print file | **Yes**: section B |
| Send a test bill to an opted-in number via WhatsApp | Sending by hand: tested. Automatic sending: tested against a simulated Meta only | **Yes**: send one from the counter computer and one from the phone |
| Reprint an old bill → stock unchanged | Yes | — |
| Computer and phone show the same products, bills and stock | Yes (one database) | **Yes**: section B, "Same data everywhere" |
| Backup restoration | Yes: full restore drill in the server tests, and a restore from the command line compared record by record | **Yes**: section A, one restore on the shop computer |
| User permission restrictions | Yes: every API route checked for every role, and every screen opened as owner, manager and billing staff on a phone and a computer, in English and Hindi | Each staff member signs in once |

## D. Decisions still open before launch

See [decisions.md](decisions.md#still-open). In particular: **GST** (bills currently have no tax), and the shop details that print on every bill. Rounding, and whether billing staff can give Udhar or take returns, are switches in Settings: check they are the way you want.
