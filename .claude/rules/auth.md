---
paths:
  - "proxy.ts"
  - "lib/{auth,session,license,nav-config,file-url,supabase-server,oauth,master-token,stock,safe-next}.ts"
  - "app/login/**"
  - "app/oauth/**"
  - "app/api/**"
  - "next.config.ts"
  - "scripts/{session-hardening,proxy-session,file-url,items-access,login-hardening,oauth-flow}*"
---

### Middleware lives in `proxy.ts`, not `middleware.ts`

The Next.js middleware file is named `proxy.ts` and exports `proxy(request)` (matcher excludes `/api`, `_next/*`, and any path with a dot). It is the **only** place that enforces module routing. Three gates run in order:

1. **License gate** — `getLicenseStatus()` reads `LICENSE_EXPIRES_AT`; fail-closed (missing/malformed env = expired). Expired instances redirect everywhere (even `/login`) to `LICENSE_EXPIRED_REDIRECT_URL`.
2. **Session gate** — verifies the HMAC-signed `session_token` cookie via Web Crypto (Edge runtime, see `verifySessionTokenEdge`), then reads `profiles` with the service-role key to confirm `is_approved`, `!is_blocked`, and that a **non-null** `active_session_id` equals the cookie's `session_id` (single-session enforcement — logging in elsewhere kicks the previous session; logout nulls it). No token, no `session_id`, or a null `active_session_id` → `/login`.
3. **Module gate** — maps the path to a `ModuleKey` via the inlined `MODULE_ROUTES` table and checks `profiles.allowed_modules`. The `admin` key additionally requires `profiles.role === 'admin'` (from the DB row, never from a cookie). One narrow exception: a kit QR path matching exactly `/kits/<id>/check` passes with `stock` **or** `events` (the rest of `/kits` still needs `stock`). The `stock` module also covers the equipment routes `/packages`, `/packing`, `/stock/settings`, `/stock/usage`. A second exception: the pickup-spot QR `/pickup/<id>` is not in `MODULE_ROUTES` and passes with `stock` **or** `events`.

`MODULE_ROUTES` in `proxy.ts` is **duplicated** from `lib/nav-config.ts` because the middleware runs in the Edge runtime and cannot import the lucide-react icons used in nav-config. **If you add a route to a module, update both.**

Since v1.71.0 `MODULE_ROUTES` covers every nav module including `overview`, `jobs`, `checkin` (admins are auto-granted `overview`, `admin`, `salesboard`, `content`, `documents`, `salary` in the proxy — the rest of an admin's modules still come from `allowed_modules`). Route enforcement is for **pages only**: a server action can be POSTed from any page, so every action that reads or writes module data must call `lib/auth.ts::requireModule(key | key[])` (admin passes; others need one of the keys in `profiles.allowed_modules`, read once per request) — `requireAuth()` alone only proves login. `lib/stock.ts::hasModule` is the older `{ userId } | null` shape of the same check. Reference: `docs/SECURITY_REPORT.md` (รอบ 2026-10-29) and the fix plan `docs/specs/security-fix-plan.md`.

**Private storage buckets (v1.72.0):** `checkin-photos`, `receipts`, `crm-payment-proofs`, `login_selfies` are private once migration `20261031_private_buckets.sql` runs. Stored URLs stay in the public-URL format; every render site wraps them with `lib/file-url.ts::appFileUrl(url)` → `/api/file/<bucket>/<path>` (route = `requireAuth` → 5-minute signed URL → 302). Server-side readers use `storage.download()` (see `lib/claim-files.ts`), never HTTP fetch of the public URL. New code that shows a file from these buckets must go through `appFileUrl`; `scripts/file-url.check.ts` statically scans the known view files.

### Authentication: signed token + session id only

Since v1.24.2 a user is recognised **only** by:

- `session_token` = `userId:timestamp:hex-hmac-sha256` (7-day expiry), signed with `SESSION_SECRET`. Created by `lib/session.ts::createSessionToken`, verified server-side by `verifySessionToken` and in Edge by `verifySessionTokenEdge` in `proxy.ts`; **and**
- `session_id`, which must equal the profile's non-null `active_session_id`.

The old unsigned cookies `session_user_id` and `session_role` are **never read** — anyone can set them. Login no longer writes them; login/logout/proxy only delete leftovers. Role and admin rights always come from `profiles.role`. `scripts/session-hardening.check.ts` and `scripts/proxy-session.check.ts` enforce this (including a static scan for cookie reads).

Server-side auth helpers in `lib/auth.ts`:
- `requireAuth()` — the single verified session (token + `session_id` + DB row: `is_approved`, non-null matching `active_session_id`), `cache()`d per request. Use it everywhere identity or role matters.
- `getSessionLight()` — same result as `requireAuth()` reduced to `{ userId, role, sessionId }`; kept for older call sites (it is DB-backed now, but cached).
- Module helpers (`finance/viewer.ts`, `documents/session.ts`, `salary/session.ts`) delegate to `requireAuth()`; new code should call it directly.

`SESSION_SECRET` falls back to `SUPABASE_SERVICE_ROLE_KEY` when unset (v1.70.5 — never the public anon key; neither set = `lib/session.ts` throws and the proxy accepts no token). Production should still set a real `SESSION_SECRET`; changing/adding it logs everyone out once. Related env added by the security rounds: `MASTER_API_TOKEN` (shared secret for `/api/schema/*` + `/api/migrations/*`, unset = those routes always 403) and `OAUTH_REDIRECT_HOSTS` (comma list overriding the default `claude.ai, claude.com, chatgpt.com` redirect allowlist for OAuth client registration).

### One Supabase client, server-side only

- `lib/supabase-server.ts` → `createServiceClient()` (service role key, **bypasses RLS**). Use in server actions, server components, and route handlers. The exported `supabaseServer` is a Proxy that re-creates the client per access — never assume a stable singleton. **Never** import `supabase-server.ts` into a client component.
- There is **no browser client** since v1.72.1 (`lib/supabase.ts` was deleted — nothing imported it, and RLS denies the anon key everywhere). Client components get data through server components / server actions only; do not reintroduce `createBrowserClient`.
