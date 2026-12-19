# One Craving Away

Use Node 24. Run `npm ci` on a fresh checkout. Create a private .env.local containing LOCAL_STAFF_PASSWORD with a unique random value. A password has already been generated for this workspace. Run `npm run dev` and visit http://127.0.0.1:3000/ and /dashboard. Both development and production preview scripts bind to loopback. Run `npm run typecheck` and `npm run build` before `npm start`.

## Reference projects and data flow

Zooq routes guests and dashboard requests through a branch slug. Its order API coordinates branch availability, opening hours, table sessions, offers, limits, delivery pricing, loyalty and verification. Its dashboard checks branch access and staff permissions before dispatching domain handlers.

OCA follows TownTable's single-location Next.js structure. app/page.tsx loads the menu and service rules, matching a table ID or number from the QR link. app/guest.tsx handles search, category navigation, cart, notes, order history and checkout. The server actions call lib/store.ts to validate prices, availability, the table and total. Retrying the same order ID does not create a second ticket. Prices in the menu are in rupees. Dashboard handlers convert to paise for reporting.

The staff login uses an HTTP-only signed cookie. The dashboard API dispatches through lib/dashboard/handlers after checking roles. Menu edits, availability and pins update the guest menu on reload. The order queue lets staff accept and advance tickets. The guest receipt checks status while open. Local preview persists in .local/oca.db and .local settings. The JSON seed initializes an empty database only. Changing it does not replace staff edits.

## Menu and launch checks

Both supplied sheets are represented in data/menu.json and supabase/02_menu.sql, with 149 items in 20 sections. Family combo names distinguish the three sets. The featured fallback is a selection of house specials and other dishes. Pin items in Menu to replace it. The original 149 menu items use AI-generated illustrative images in public/food. Real uploads take priority. New items fall back to Lucide artwork. Check portions and ingredients against actual dishes before publishing. The logo was supplied by OCA. Confirm spelling, dietary information, ingredient details and pricing before public use. Unmarked dishes have no verified dietary designation.

Pickup and dine-in are available for preview. Delivery has no configured area. Confirm contact details, hours, tax, payment methods, delivery rules and staff passcodes before launch. No external credentials, customer records or workflows were migrated. YCloud and n8n are disconnected. Live messaging, OTP and production integrations require separate setup. Local preview supports core ordering and menu management. Cloud-dependent features include image uploads, multi-user staff accounts, inventory and advanced reporting.

For a future Supabase deployment use an independent OCA project. Review the schema scripts in numeric order, configure authentication and staff roles, set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_SERVICE_ROLE_KEY privately and test before switching. Local edits do not sync automatically. Regenerate permanent QR codes on the final HTTPS origin.

## Dashboard update 07

For an existing OCA project with migrations through 06, apply only
[supabase/07_dashboard_repairs.sql](supabase/07_dashboard_repairs.sql) in the Supabase SQL editor **before deploying the updated app**.
Take a backup and schedule a quiet window. Changing the rupee total to two decimal places takes a table lock.
Avoid taking orders between the migration and deployment. Verify the migration on staging first.
Keep the service role key server-side. Browser video uploads use NEXT_PUBLIC_SUPABASE_URL
and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY.
The menu-images bucket stores public menu and promotional media.

- Listed menu prices are the checkout prices. Staff discounts apply to items, with delivery calculated on the original food subtotal. A paid order cannot be edited to a different amount.
- New orders reserve tracked inventory on submission. Cancellation restores the saved quantities. Orders predating the migration have no stock snapshot.
- Save the loyalty program to activate earning. Points accrue at completion. Expiry uses days of account inactivity. Refunded redemptions require a new order to redeem again.
- Manual shift reports and campaigns queue in outbound_messages. Replies queue in chat_messages. A separate delivery worker and schedule are required for WhatsApp. No external worker is installed by this migration.
- Historical discrepancies are left for reconciliation against actual receipts and stock counts. No historic payments or stock quantities are automatically corrected.

### Verification

Run `node tests/dashboard-handlers.cjs` for isolated request payload checks. Run
`tests/dashboard.sql` only on a disposable PostgreSQL instance with the OCA schema and no existing loyalty program.
The SQL test rolls back. For browser tests, build an isolated copy with only LOCAL_STAFF_PASSWORD in .env.local,
install Playwright Chromium, and run `node qa.cjs` with PLAYWRIGHT_PATH pointing to playwright-core if needed.
Use the isolated copy because these tests edit preview delivery settings.
