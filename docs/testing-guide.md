# Testing guide

A practice day at the shop, with the exact figures you should see. It takes about an hour. Everything here uses a practice database on this computer, so nothing can go wrong for the real shop.

Do it in order, because later figures depend on earlier steps. If a figure is different, or anything is confusing, write it down (see [What to note](#what-to-note)).

## 1. Start the app

Open three PowerShell windows in the project folder and leave all three running:

```powershell
cd server; npm run dev:db      # window 1: practice database
cd server; npm run dev         # window 2: the server
cd client; npm run dev         # window 3: the app
```

The first time only, in a fourth window, create your owner account:

```powershell
cd server; npm run create-owner
```

Open http://localhost:5173 and sign in. The **हिन्दी** button at the top changes the language at any time.

**To start again from nothing:** stop all three windows (Ctrl+C), delete the folder `server\.devdb`, start them again and create the owner again.

## 2. Set up the practice shop

1. **Settings**: enter a shop name, address and phone. Leave the tick boxes as they are. Save.
2. **Staff**: add a staff member with the role **Billing staff**. Or let them press **Create account** on the sign-in screen, then approve them here.
3. **Products → Add product**, three times:

| Name | Unit | Purchase price | Selling price | Opening stock |
|---|---|---|---|---|
| Agarbatti | Packet | 18 | 25 | 100 |
| Brass Diya | Piece | 60 | 95 | 50 |
| Camphor | Kg | 800 | 1000 | 10 |

They get the codes P0001, P0002 and P0003.

## 3. Sell

Without a scanner, type the code in **Scan or type a code** and press Enter. A scanner does exactly the same thing.

| Do this | You should see |
|---|---|
| **Bill 1**, signed in as the **billing staff** member (use another browser or a private window): P0001 × 10 and P0002 × 2. Cash, cash received 500 | Payable **₹440.00**, change **₹60.00**, bill INV-000001. No discount is possible. No Reports or Settings in the menu |
| **Bill 2**, as the **owner**: P0003 × 1.5, discount 10, UPI | Discount ₹150.00, payable **₹1,350.00** |
| **Bill 3**, as the owner: P0001 × 20. **Choose customer** → add "Test Customer" with a phone number. **Split**, cash now 300 | Payable ₹500.00, **Rest as Udhar ₹200.00** |
| Type a code that does not exist, such as 999999 | A message that no product has this code, with a way to add or link it |
| Try to sell 1,000 of P0002 | Refused: not enough stock |

After bill 3, try **Print receipt**, **Download PDF** and **Send on WhatsApp** (it opens WhatsApp with the message typed in; nothing is sent until you press Send).

## 4. Udhar, returns and stock

| Do this | You should see |
|---|---|
| **Customers → Test Customer → Receive Udhar payment**: 100, cash | Receipt RCPT-000001. Udhar now **₹100.00** |
| **Bills → INV-000001 → Return items**: 1 Brass Diya, back in stock, refund in cash, any reason | Refund **₹95.00**. **Print return slip** prints a slip |
| **Stock → New purchase**: 50 Agarbatti at ₹19, new supplier "Test Supplier", paid in **Part**: 500 | Total ₹950.00, **₹450.00** left to pay |
| **Stock → Adjust stock**: 2 Brass Diya, damaged | The stock goes down by 2 |

## 5. Check the day adds up

**Products** should show this stock:

| Product | Stock | Why |
|---|---|---|
| Agarbatti | **120** | 100 − 10 − 20 + 50 |
| Brass Diya | **47** | 50 − 2 + 1 − 2 |
| Camphor | **8.5** | 10 − 1.5 |

**Reports → Sales**, today:

| Figure | Amount | Why |
|---|---|---|
| Net sales | **₹2,195.00** | 440 + 1,350 + 500 − 95 returned |
| Cash in | **₹745.00** | 440 + 300 + 100 Udhar paid − 95 refund |
| UPI in | **₹1,350.00** | bill 2 |
| Udhar given / collected | **₹200.00 / ₹100.00** | bill 3 / the payment |
| Profit (estimate) | **₹395.00** | sale price less purchase price, less the return |

In the table below these figures, the **Cash** column shows ₹740.00. That is right: it counts only cash bills, without the Udhar payment and the refund.

**Reports → Suppliers** should show ₹450.00 owed to Test Supplier. The ₹500 paid to the supplier is *not* taken off "Cash in".

## 6. Khata: Udhar like in a khata book

Open **Customers → Test Customer**. The buttons are under the name.

| Do this | You should see |
|---|---|
| **Give Udhar without a bill**: 50, cash, for "Auto fare" | Number UDH-000001. Udhar now **₹150.00**. In **Reports → Sales**, Cash in is **₹695.00** (50 less) |
| **Receive Udhar payment**: 50, cash | Udhar back to **₹100.00**, Cash in back to **₹745.00** |
| **Promised date**: today | "To pay by" under the amount, and "To pay today (1)" on **Home** and **Customers** |
| **WhatsApp reminder** | The message with the name, ₹100.00 and the date. **Open WhatsApp** opens the chat; nothing is sent until you press Send |
| **Account statement (PDF) → Download PDF** | Every entry, ending at **₹100.00** |

## 7. Try the shop rules

These are switches you decide. Change one in **Settings**, then refresh the billing staff member's screen.

| Setting | Try | You should see |
|---|---|---|
| Round bills to the nearest rupee | Add a product priced 94.87 and sell 3 | Payable **₹285.00** instead of ₹284.61, with a round-off line |
| Billing staff may give discounts, with a maximum of 5% | As billing staff, give 10% | Refused; 5% works |
| Billing staff can give Udhar: **off** | Make a bill as billing staff | No Udhar button |
| Billing staff can take returns: **on** | Sign in as billing staff | "Bills" in the menu, and returns work |
| **Udhar limit** on Test Customer: 150 | Sell them ₹75 or more on Udhar | Refused with the reason, because they already owe ₹100 |

## 8. Try to break it

- Press **Complete sale** twice quickly: only one bill.
- Refresh the page in the middle of a bill: the items are still there.
- Stop window 2 (the server) and press Complete sale: a clear message. Start it again and press again: one bill, not two.
- Reprint an old bill: the stock does not change.
- Switch to Hindi and make a whole bill.
- **Settings → Download backup**: a file is saved.

## 9. On a phone

Phone and computer must be on the same Wi-Fi. In window 3 run `npm run dev -- --host` instead, and open the "Network" address it prints on the phone. Use this for practice only, because the connection is not encrypted. If it does not open, allow Node.js in the Windows Firewall question.

Make a bill on the computer and find it on the phone.

## 10. With the real scanner and printers

**Home → Check devices**, then section B of the [launch checklist](launch-checklist.md). None of this has been tried with real hardware yet, so it is the most useful testing you can do.

## What to note

For each problem: what you did, what you expected, what happened, and who was signed in (owner, manager or billing staff). A photo of the screen helps. If an error shows a **reference**, note that too.
