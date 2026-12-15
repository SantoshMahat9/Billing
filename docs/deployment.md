# Putting the shop online

How to run the app on the internet with MongoDB Atlas (database) and Render (server), take nightly backups, and restore them. Nothing here has been done yet: it needs your Atlas, Render and GitHub accounts.

**How it is set up:** one Render web service serves both the shop app and the API from a single `https://` address. The phone and the counter computer open the same address and see the same data. (The original plan had the app on Vercel and the API on Render. That still works; see [Separate app and API](#separate-app-and-api-optional). One address is simpler and safer: no cross-site settings, one HTTPS certificate.)

## 1. Accounts and security first

- Use a strong, unique password and turn on two-step login for the GitHub, MongoDB Atlas and Render accounts. Anyone who gets into one of them can read or delete the shop's data.
- The code goes into a **private** GitHub repository. `server/.env`, `backups/` and the dev database are in `.gitignore` and must never be committed.

## 2. MongoDB Atlas (the database)

1. Create a project and a cluster. Choose **AWS, Singapore (ap-southeast-1)**, the same region as the Render server below. Each sale makes several database round trips, so the server and database must be close.
2. **Backups and tier:** the free M0 tier has **no automatic backups**. Check what backups your chosen tier includes on the Atlas pricing page. Whatever the tier, also keep the nightly backup files from step 6, because those are under your control.
3. **Database Access** → add two users:
   - `puja_app`, role *readWrite* on database `puja_billing`. The server uses this one.
   - `puja_backup`, role *read* on database `puja_billing`. The shop computer uses this one for nightly backups, so a leaked backup password cannot change or delete data.
4. **Network Access** → allow only:
   - the Render service's outbound IP addresses (Render lists them in the service's dashboard, under *Connect* → *Outbound*);
   - the shop's internet IP address, for backups and for creating the owner account.

   If the shop's IP changes often (common with home broadband), you will need to update it here. Allowing `0.0.0.0/0` (everywhere) works but then only the password protects the database.
5. **Connect** → *Drivers* → copy the connection string and **add the database name** `puja_billing` after `.net/`:

   ```
   mongodb+srv://puja_app:PASSWORD@cluster0.xxxxx.mongodb.net/puja_billing?retryWrites=true&w=majority
   ```

   If `/puja_billing` is left out, the server uses `puja_billing` anyway.

## 3. Render (the server)

1. Push the code to the private GitHub repository.
2. In Render: **New** → **Blueprint** → choose the repository. Render reads [`render.yaml`](../render.yaml):
   - region Singapore, the **free** instance, for the trial. It goes to sleep when idle, and the first scan after that waits about a minute, which is not usable at a counter. **Before the shop opens**, change `plan: free` to `plan: starter` (paid) in `render.yaml`, push, and sync the Blueprint in Render;
   - builds the app and the server, then starts the server;
   - checks `/api/health` and restarts the server if it stops answering;
   - creates a random `JWT_SECRET` itself.
3. When asked, paste the Atlas connection string (with the `puja_app` user) into `MONGODB_URI`. It is stored only in Render, never in the code.
4. After the deploy, open `https://<service>.onrender.com/api/health`. It should show `{"status":"ok","database":"up"}`.

`autoDeploy` is off, so pushing code does not change the live shop by itself. To update: take a backup (step 6), then press **Manual Deploy** in Render, preferably outside shop hours.

## 4. First owner account and shop details

On a computer with this code (the shop computer is fine), with its IP allowed in Atlas, in PowerShell:

```powershell
cd server
npm install
$env:MONGODB_URI = "<the Atlas string with the puja_app user>"   # only for this window
npm run create-owner                                            # asks for a username, your name and a password
```

This uses the Atlas database only in that window; `server\.env` is not changed. Close the window afterwards. Choose a new, strong password: this is the account that can see and change everything.

Sign in at the Render address, open **Settings**, and enter the shop name, address, phone, bill footer, receipt paper width and maximum discount. Add staff under **Staff**.

For the nightly backups (step 6), put the Atlas string with the **`puja_backup`** user in that computer's `server\.env`, so the computer keeps only read access.

**After the first sign-in**, check that the server sees each device's own internet address, because the sign-in limit counts wrong passwords per address. Sign in, then read the newest audit log entries with the owner's login (`GET /api/audit-logs?limit=5`, there is no screen for it yet): the `ip` of the `auth.login` entry should be your internet address. If it is one of Render's own addresses, set `TRUST_PROXY` on Render to `2` (then `3`) and check again; otherwise a stranger's wrong passwords could block sign-in for the whole shop for 15 minutes.

## 5. Your own domain (optional)

In Render → the service → **Settings** → **Custom Domains**, add for example `billing.yourshop.in`, then add the DNS record Render shows at your domain provider. Render issues and renews the HTTPS certificate automatically. Use only the `https://` address; the server tells browsers to always use HTTPS.

## 6. Nightly backups on the shop computer

The command saves the whole database to a file and keeps the newest N files:

```powershell
cd server
npm run backup -- --out D:\PujaBackups --keep 30
```

To run it every night with **Windows Task Scheduler**:

1. *Create Basic Task* → name "Puja backup" → *Daily* → a time when the computer is on, e.g. 21:30.
2. *Start a program* → Program: `cmd.exe`, Arguments (change the folders to yours):

   ```
   /c cd /d D:\puja-billing\server && npm run backup -- --out D:\PujaBackups --keep 30 >> D:\PujaBackups\backup-log.txt 2>&1
   ```

3. In the task's properties, tick *Run whether user is logged on or not* and *Run task as soon as possible after a scheduled start is missed*.
4. The next day, check that a new `puja-billing-backup-<date>-<time>.jsonl.gz` file is there and `backup-log.txt` says "Backup saved".

Keep a second copy away from the shop: once a week copy the newest file to a pen drive kept at home, or point `--out` at a cloud-synced folder such as OneDrive. The files contain customer phone numbers and staff login data (passwords are stored only as hashes), so keep them private.

The owner can also download a backup at any time from **Settings → Backup** on any device.

## 7. Practising a restore (do this monthly)

A backup is only useful if it can be restored. Practise on the **local** database, never on the live one:

```powershell
cd server
npm run dev:db                     # terminal 1: local database
# terminal 2: restore the newest backup into the local database
$env:MONGODB_URI = "mongodb://127.0.0.1:27017/puja_billing?replicaSet=rs0&directConnection=true"
npm run restore -- D:\PujaBackups\puja-billing-backup-2026-01-31-21-30.jsonl.gz --replace
npm run dev                        # terminal 2, then in terminal 3: cd client; npm run dev
```

Open http://localhost:5173, sign in with your normal username and password, and check the latest bills, stock and Udhar. The restore checks that every record was written and rebuilds the indexes.

## 8. Restoring the live shop (only after data loss)

1. In Render, **Suspend** the service so nobody can bill while the data is replaced.
2. On the shop computer, set `MONGODB_URI` to the Atlas string with the **`puja_app`** user (the backup user cannot write), then:

   ```powershell
   npm run restore -- D:\PujaBackups\<newest file> --replace
   ```

   It asks you to type the database name to confirm. Everything in the database is replaced by the backup.
3. **Resume** the service in Render. Everyone has to sign in again.
4. Bills made after that backup are not in it. Re-enter them from the printed receipts.
5. Put `MONGODB_URI` back to the `puja_backup` user.

Restore refuses to write into a database that already has data unless `--replace` is given, and refuses files that are not backups from this app.

## 9. Knowing when it is down (monitoring)

- **Uptime:** create a free [UptimeRobot](https://uptimerobot.com) HTTP monitor for `https://<your address>/api/health`, every 5 minutes, alerting the owner by email or the app. It turns red if the server is down **or** cannot reach the database (the health check answers 503 then).
- **Render:** turn on email notifications for failed deploys in the account's notification settings.
- **Logs:** Render → the service → **Logs** shows one line per request (time, path, result, how long it took, which user; never passwords or tokens). If someone sees *"Something went wrong (ref 1a2b3c4d)"*, search the logs for `1a2b3c4d` to find the error.

## 10. Automatic WhatsApp sending (optional)

Without this, bills are sent by hand (WhatsApp opens with the message typed in and a person presses Send), which needs no setup. With it, an opted-in customer's bill PDF is sent from the shop's WhatsApp Business number at the press of **Send bill now**, through Meta's official WhatsApp Cloud API. Meta charges per message; check the current WhatsApp Business pricing.

**Status:** built from Meta's documentation and tested against a simulated Meta, **not yet against a real WhatsApp Business account**. One detail, the exact form Meta expects for the PDF in the template header, could not be confirmed from Meta's documentation. The first real test (step 6) settles it; if Meta refuses, the bill page shows Meta's reason.

1. **Meta account and number.** In [Meta for Developers](https://developers.facebook.com), create an app of the *Business* type and add the *WhatsApp* product, linked to the shop's Meta Business account. Add the shop's business phone number. A number that is in use on the WhatsApp phone app has to be moved over or replaced; read Meta's notes on this first.
2. **A permanent access token.** The token shown on the app's first page expires within a day. In *Business Settings → System users*, create a system user, give it the app and the WhatsApp account, and generate a token with the `whatsapp_business_messaging` and `whatsapp_business_management` permissions. Treat it like a password.
3. **The bill template.** In *WhatsApp Manager → Message templates*, create one template, category **Utility**, name for example `bill_with_pdf`:
   - Header: **Document**
   - Body (English): `Namaste {{1}}, thank you for shopping at {{2}}. Your bill {{3}} for {{4}} is attached.`
   - Add a **Hindi** version under the same name: `नमस्ते {{1}}, {{2}} से खरीदारी के लिए धन्यवाद। आपका बिल {{3}} ({{4}}) साथ में है।`

   The app fills {{1}} customer name, {{2}} shop name, {{3}} bill number, {{4}} amount (e.g. ₹1,450.00), and attaches the bill PDF. Wait until both languages show *Approved*. The bill is sent in the language chosen on screen.
4. **Settings on Render** (the service → *Environment*):

   | Variable | Value |
   |---|---|
   | `WHATSAPP_ACCESS_TOKEN` | the token from step 2 |
   | `WHATSAPP_PHONE_NUMBER_ID` | *WhatsApp → API Setup*: "Phone number ID" (not the phone number itself) |
   | `WHATSAPP_TEMPLATE_NAME` | `bill_with_pdf` |
   | `WHATSAPP_TEMPLATE_LANG_EN`, `WHATSAPP_TEMPLATE_LANG_HI` | the language codes shown on the template, if not `en` and `hi` (e.g. `en_US`) |
   | `WHATSAPP_API_VERSION` | optional; default `v27.0` |

   All three of token, phone number id and template must be set, or the server refuses to start and says which is missing. Leave all three empty to keep automatic sending off.
5. **Delivery updates (webhook).** Set `WHATSAPP_APP_SECRET` (*App settings → Basic → App secret*) and `WHATSAPP_VERIFY_TOKEN` (any long random text you make up). In the app's *WhatsApp → Configuration*, set the callback URL to `https://<your address>/api/whatsapp/webhook` with the same verify token, and subscribe to the **messages** field. The server ignores any update that is not signed with the app secret. Without this step bills still send, but stay at "Accepted by WhatsApp" instead of showing Delivered or Read.
6. **First test.** Add yourself as a customer with your own WhatsApp number and tick the WhatsApp agreement. Make a bill, open it, **Send on WhatsApp → Send bill now**. Check that the PDF arrives and opens, then press **Check delivery**. Try it in Hindi too.

Who can send: anyone who can open the bill (billing staff their own bills; owner and manager any bill). Only to customers who agreed, to the WhatsApp number saved on the customer. Every attempt is listed on the bill with its result and recorded in the audit log.

## If the internet is down at the shop

The app needs the internet; there is no offline billing. Agree a fallback with the staff before launch, for example a numbered paper bill book, with the bills entered into the app once the connection is back (they will carry that day's entry time). A phone hotspot is a quick way to get the counter computer back online.

## Settings reference (server environment variables)

| Variable | On Render | Meaning |
|---|---|---|
| `NODE_ENV` | `production` | Turns on production behaviour (request logs, secret check) |
| `MONGODB_URI` | entered by hand | Atlas connection string with `/puja_billing` |
| `JWT_SECRET` | generated | Signs logins. Changing it signs everyone out |
| `TRUST_PROXY` | `1` | Render sits in front of the server; needed for correct IPs and the login limit |
| `CLIENT_DIR` | `../client/dist` | The built app, served from the same address |
| `SHOP_TIMEZONE` | `Asia/Kolkata` | Which day a sale counts in reports, dates on bills, backup file names |
| `SESSION_HOURS` | `12` | How long a login lasts |
| `LOG_REQUESTS` | (unset) | `0` turns request logs off |
| `CORS_ORIGIN` | (unset) | Only for the separate setup below |
| `WHATSAPP_*` | (unset) | Automatic WhatsApp sending, see §10 |

## Separate app and API (optional)

To host the app elsewhere (for example Vercel): build the client with `VITE_API_URL=https://<api address>`, leave `CLIENT_DIR` unset on the server, and set `CORS_ORIGIN` to the app's address. Then the app and the API each need their own HTTPS address.
