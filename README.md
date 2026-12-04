# DairyFarm Manager

A web app for dairy farmers to register cows, record milk at each milking (morning, lunch, evening),
and see daily, weekly and monthly production with PDF and Excel reports.

**Stack:** React + Vite, React Router, Lucide icons, Recharts, jsPDF, SheetJS (XLSX), Supabase (PostgreSQL, Auth, Row Level Security, Storage).

## 1. Create the Supabase project
1. Go to <https://supabase.com>, create a project and wait for it to finish starting.
2. Open **SQL Editor** and run, in this order (paste the whole file each time):
   1. `supabase/migrations/001_schema.sql` — tables, constraints, indexes, triggers, security policies, photo storage.
   2. `supabase/migrations/002_sample_data_functions.sql` — optional sample-data helpers (needed for the Settings "Load sample data" button).
   3. `supabase/migrations/003_animal_lifecycle.sql` — additive animal fields, lifecycle events and farm-scoped policies/functions.
   4. `supabase/migrations/004_herd_display_backfill.sql` — one-time correction for herd group and lactation counts.
   5. `supabase/migrations/005_health_withdrawal.sql` — adds a withdrawal-until date to existing health records.
   6. `supabase/migrations/006_health_treatment_details.sql` — adds medicine, dosage, route, withdrawal-day and attachment fields.
3. **Project Settings → API**: copy the **Project URL** and the **anon / publishable key**.
4. *(Optional, recommended while testing)* **Authentication → Providers → Email**: turn off "Confirm email" so new accounts can log in straight away. If you leave it on, new users get a confirmation email first (the app handles both).
5. **Authentication → URL Configuration**: add `http://localhost:5173` (and your live address later) to *Site URL / Redirect URLs*. Password-reset emails link back to `/reset-password`.

## 2. Run it locally
```bash
npm install
cp .env.example .env      # then edit .env with your URL and anon key
npm run dev               # http://localhost:5173
```
Register a farm account, then optionally go to **Settings → Load sample data** to see 12 sample animals
(including calves and a bull) and 45 days of milk records for the dairy cows. Sample rows are marked "Sample"
and can be removed at any time without touching your own records.

The Herd area includes the animal register, calf register, movement history, lifecycle events, and linked family
records. Animals marked sold, dead, culled, or transferred remain visible in history but are excluded from milk entry.

`npm run build` creates a production build in `dist/` that you can host on any static host (Netlify, Vercel, Cloudflare Pages…).
Configure a redirect of all paths to `index.html` so links like `/reset-password` work.

## 6. Installable PWA
The production build uses `vite-plugin-pwa` with Workbox `injectManifest`. The custom worker precaches the app shell
(including locally bundled Figtree fonts and generated icons), uses network-first navigation with an offline fallback,
and only keeps per-user herd reads and explicitly date-bounded milk-record reads for up to seven days. Auth, worker,
storage, audit, expense and other Supabase requests do not match a cache route. When offline, milk records and
veterinary treatments can be queued in IndexedDB and sync in order after reconnecting. The outbox excludes costs,
attachments, worker data and signed URLs. Feed usage and sale/payment entry are not available offline because those
recording features are not present in this app.

Generate or refresh the app icons from the cow logo, then build:
```bash
npm run generate-pwa-assets
npm run build
```
Deploy the contents of `dist/` to an HTTPS host (service workers and installation require HTTPS, except on localhost).
To check the install experience, open the deployed app twice in Chrome, then inspect **Application → Manifest** and
**Application → Service Workers** in DevTools. Run Lighthouse against the deployed URL and check installability and
offline navigation. The install prompt is offered after the second visit and is hidden on sign-in pages. For offline
entry, sign in while online, open Record Milk or Log Treatment, switch to airplane mode, save a record, and confirm it
appears with a "Not synced" label. Reconnect and confirm it syncs once; a rejected record stays under "Needs attention"
until corrected or discarded. Also verify the outbox is empty after logout.

Manual device check: install on Android Chrome and iOS Safari, sign in while online, turn on airplane mode, submit
three milk entries and one treatment, reconnect, and confirm there are no duplicates. Feed usage and sale/payment
cannot be included in this check because the app has no such entry forms.

To clear local PWA data manually, open **Application → Storage → Clear site data**, then **Application → Service
Workers → Unregister** in DevTools. Logging out also clears Cache Storage, IndexedDB databases, and push subscriptions
for this origin. Authentication sessions are not cached. IndexedDB is used only for the allowlisted milk/treatment
outbox; all other application data remains network-only.

The focused cache-policy tests can be run with:
```bash
npm run test:pwa
```

## 3. Security model
* The browser only ever uses the **anon/publishable key**. Never put the `service_role` key in `.env`.
* Row Level Security is on for `profiles`, `farms`, `cows`, `milk_records` and `animal_events`. A user can only read or change rows belonging to their own farm.
* A database trigger stops anyone recording milk against a cow from another farm, even if they send a forged request.
* Sign-up creates the profile and farm inside the database (trigger on `auth.users`), so it works even with email confirmation on.
* Cows cannot be deleted (only deactivated) and a cow that has milk records can never be removed, so history is kept.
* Data is validated in the forms **and** in the database (`quantity > 0`, session is one of MORNING/LUNCH/EVENING, unique cow+date+session, unique ear tag per farm).
* Cow photos live in a public storage bucket under `<farm_id>/…`; only the farm owner can upload, replace or delete them. Anyone with a photo's exact (random) URL can view it.
* Worker records use the pre-existing `farm_workers` table and the private `worker-ids` bucket; this project adds no worker migration. The UI and routes allow owners and managers, while the supplied database RLS policies must remain the server-side access control.
* Worker ID photos are checked and compressed in the browser, then accessed with 60-second signed URLs. Configure the private bucket's server-side file-size and MIME restrictions as well; client checks are not a substitute for storage enforcement.
* Worker audit writes use `audit_log(farm_id, user_id, action, entity, entity_id, old_values, new_values, created_at)` with `entity = 'worker'`. Audit JSON records changed field names only, never ID values, storage paths, or signed URLs.

## 4. Project structure
```
src/
  components/  Layout, charts, modals, forms, shared UI
  context/     Auth, toasts, "data changed" refresh signal
  pages/       Login, Register, ForgotPassword, ResetPassword, Dashboard, Cows, CowDetail,
               RecordMilk, MilkRecords, Reports, Settings
  services/    All Supabase queries (no queries inside UI components)
  utils/       Dates (farm-local), aggregation, validation, report builder, PDF/Excel export
  styles/      app.css
supabase/
  migrations/  001_schema.sql through 006_health_treatment_details.sql
  seed.sql     Optional sample data from the SQL editor
```

## 5. Notes
* **Dates** are plain local calendar days (`YYYY-MM-DD`) taken from the farmer's device, so "today" matches the farm, not UTC. Weeks run Monday–Sunday.
* **Average per cow** on the dashboard = today's milk ÷ active cows. In reports it is the period total ÷ active cows.
* Lists and charts fetch in pages of 1,000 rows, so large histories are not silently cut off by Supabase's default limit.
* The `xlsx` package from npm is version 0.18.5, the last one published there. It is used only to *write* files in this app.
* Migration 003 preserves the original `cows.status` values (`ACTIVE` / `INACTIVE`) for existing screens and adds `lifecycle_status` for sale, death, culling and transfer. It copies `ear_tag` into `tag_number` and keeps both in sync. To reverse this schema change, first export any movement records you need, then run `supabase/migrations/003_animal_lifecycle_rollback.sql`; this removes the newly added lifecycle data.
* Migration 004 is a one-time backfill to classify adult female animals as cows and mark active females with milk records in the last 30 days as milking. Run it after migration 003 in the Supabase SQL Editor.
* Migration 005 adds only `health_records.withdrawal_until` for milk-withdrawal tracking. Veterinary expenses use the existing `expenses` table and are linked to each health record; no expenses migration is needed. Treatment entries for multiple animals split fees per animal to the cent. Cost fields and veterinary cost reports are shown only to farm owners and managers.
* Run migration 006 after 005 to add the optional treatment-detail fields used by the veterinary form.
