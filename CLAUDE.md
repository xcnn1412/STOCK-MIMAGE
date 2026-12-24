# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev      # Next.js dev server → http://localhost:3000 (Turbopack by default in Next 15+)
npm run build    # Production build (plain `next build` — no --turbopack flag is passed)
npm run start    # Run the production build
npm run lint     # ESLint (next/core-web-vitals + next/typescript)
npx tsc --noEmit # Type-check without emitting (no test runner is configured)
```

There is no test suite. `.env.local` must contain `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `LICENSE_EXPIRES_AT`, and `LICENSE_EXPIRED_REDIRECT_URL`. `next.config.ts` sets `typescript.ignoreBuildErrors: true` — this is a deliberate workaround for OOM on Windows, **not** a license to merge code with TS errors; always validate with `npx tsc --noEmit`.

One-off operational scripts live in `scripts/` (e.g., `create-admin.js`, `hash-existing-pins.ts`, `seed-advance-test.ts`). They are not wired to `package.json` — invoke them directly via `node` / `tsx` as needed.

### ชุดตรวจ (ไม่มี test runner — ใช้สคริปต์ `*.check.ts`)

- หลังแก้โมดูลไหน ให้รันชุดตรวจทุกตัวที่ import ไฟล์นั้น (grep path ใน `scripts/` และ `*.check.ts` ข้างไฟล์) ด้วย `npx tsx <ไฟล์>` บรรทัดสุดท้ายต้องเป็น `<ชื่อ>: ผ่านทั้งหมด`
- **อ่าน header ก่อนรัน — บางตัวแตะ DB จริง** เช่น `scripts/salary-check.ts`, `scripts/mcp-e2e.check.ts`, `scripts/tracking-snapshot-check.ts`
- ไฟล์ที่แตะต้องไม่มี error ของ tsc/eslint เพิ่มจาก baseline
- รายการชุดตรวจ, SCHEMA ของฐานข้อมูลจำลอง และตัวเลข baseline: อ่าน `.claude/rules/checks.md` ก่อนรันหรือแก้ชุดตรวจ

## Versioning & release (semver `MAJOR.MINOR.PATCH`)

เลข version ตาม semver — ขยับเลขไหนดูจากขนาดของงาน:

| งาน | ขยับ | ตัวอย่าง |
|---|---|---|
| fix เล็กๆ / แก้บั๊ก / ปรับข้อความ UI | **PATCH** (ตัวท้าย) | v1.4.1 → v1.4.2 |
| ฟีเจอร์ใหม่ / โมดูลใหม่ (ไม่พังของเดิม) | **MINOR** (ตัวกลาง, PATCH กลับเป็น 0) | v1.4.2 → v1.5.0 |
| เปลี่ยนแบบพังของเดิม (schema/auth/โครงใหญ่) | **MAJOR** | v1.5.0 → v2.0.0 |

ขั้นตอน release (ทำตามลำดับ ทุกครั้ง):

1. แตก branch จาก `main` — fix ใช้ `hotfix-vX.Y.Z`, ฟีเจอร์ใช้ `feature/<name>` (**ห้ามตั้งชื่อ `hotfix/...`** — มี branch ชื่อ `hotfix` เดิมค้างอยู่ ทำให้ git สร้างชื่อซ้อนไม่ได้)
2. bump `"version"` ใน `package.json` ให้ตรงกับ tag ใน commit เดียวกับงาน
3. commit → `git tag vX.Y.Z`
4. `git merge --no-ff` เข้า `main`
5. push เฉพาะเมื่อผู้ใช้สั่ง: `git push origin main <branch> vX.Y.Z` (tag ไม่ push อัตโนมัติ)

`.claude/settings.local.json` ห้ามรวมเข้า commit งาน — เป็นไฟล์ตั้งค่า local

## Stack

Next.js 16 (App Router, Turbopack, `reactCompiler: true`) · React 19 · TypeScript strict · Tailwind v4 · shadcn/ui (style "new-york", base "neutral") · Supabase (Postgres + Storage) · Recharts · TipTap · @react-pdf/renderer. Path alias: `@/*` → repo root. UI text is Thai-first with English fallbacks via `contexts/language-context.tsx`.

## Architecture

### Auth, routing และ Supabase client (กติกาหลัก)

รายละเอียดเต็มอยู่ใน `.claude/rules/auth.md` — อ่านก่อนแก้ auth, routing, `app/api` หรือไฟล์ใน private bucket

- Middleware คือ `proxy.ts` (ไม่ใช่ `middleware.ts`) และไม่ครอบ `/api` · **เพิ่ม route ให้โมดูล ต้องแก้ทั้ง `MODULE_ROUTES` ใน `proxy.ts` และ `lib/nav-config.ts`**
- proxy กันแค่หน้า ไม่กัน server action: ทุก action ที่อ่านหรือเขียนข้อมูลโมดูลต้องเรียก `requireModule(key | key[])` จาก `lib/auth.ts` — `requireAuth()` พิสูจน์แค่ว่าล็อกอิน
- ตัวตนมาจาก `requireAuth()` และ role มาจาก `profiles.role` เท่านั้น ห้ามอ่านจาก cookie `session_user_id` / `session_role`
- `createServiceClient()` ใน `lib/supabase-server.ts` **bypass RLS** ห้าม import เข้า client component และห้ามสร้าง browser client กลับมา
- ไฟล์จาก `checkin-photos`, `receipts`, `crm-payment-proofs`, `login_selfies` ต้องแสดงผ่าน `lib/file-url.ts::appFileUrl`

### Route layout

```
app/
├── layout.tsx              root: Inter font + <Providers>
├── page.tsx                redirects → /dashboard or /login based on cookie
├── login/                  public
├── api/                    not auth-guarded by proxy.ts (matcher excludes /api)
│   ├── pdf/                react-pdf renderers (gets X-Frame-Options: SAMEORIGIN)
│   ├── ai-analyze/         Gemini integration
│   ├── migrations/, schema/, health/
└── (authenticated)/        all routes here are session-guarded
    ├── layout.tsx          Sidebar + NotificationBell + LicenseBanner + ProfileCompletionChecker
    └── <module>/
        ├── page.tsx        Server Component — fetches data, reads cookies, passes to view
        ├── *-view.tsx      Client Component — interactive UI
        └── actions.ts      'use server' — all mutations for the module
```

The `page.tsx` (server) + `*-view.tsx` (client) split is the standard pattern — preserve it when adding pages. Each module owns its own `actions.ts`; some are very large (`jobs/actions.ts` ~1.4k LOC, `finance/actions.ts` ~1.6k LOC, `crm/actions.ts` ~1k LOC) — when adding actions, keep them colocated with the module rather than centralizing.

### Module-based RBAC

`profiles.allowed_modules` is a Postgres text[] of `ModuleKey` values: `overview`, `crm`, `events`, `stock`, `costs`, `finance`, `kpi`, `jobs`, `checkin`, `admin`. `lib/nav-config.ts` is the source of truth for **nav visibility** (`NAV_GROUPS`, `hasAccessToRoute`); `proxy.ts::MODULE_ROUTES` is the source of truth for **route enforcement**. Admins are auto-granted `admin` and `overview` in the authenticated layout regardless of `allowed_modules`. Individual nav items can be flagged `adminOnly: true` (e.g., KPI templates/assignments/evaluate) — these are hidden in nav and should additionally be guarded in their `page.tsx` (proxy alone won't block them since they live under the `kpi` module).

### Activity logging

`lib/logger.ts::logActivity(action, details, targetUserId?, overrideUserId?)` writes to `activity_logs` and is the audit trail. The `ActionType` union is exhaustive — when adding a new mutating action, **add a new `ActionType` literal and call `logActivity`**. `overrideUserId` exists because login/register run before the cookie is set. Geo enrichment reads `x-vercel-ip-*` / `cf-ip*` / `x-geo-*` headers; the inline GeoIP lookup is commented out due to serverless constraints.

### Data flow between modules

```
CRM (lead) ──► Events ──► Event Closures ──► Costs ──► Finance (expense claims) ──► PDF
              └► Jobs ─────────────────────────┘                                └► KPI
```

CRM leads can spawn Events (`crm_lead_id` FK) and Jobs (`CREATE_JOBS_FROM_LEAD`). Events can be imported into the Costs module (`IMPORT_EVENT_TO_COSTS`, `job_cost_events` table). Finance generates PDF expense vouchers with QR codes via `@react-pdf/renderer` under `/api/pdf/*`. When touching these handoffs, log the link/unlink with the matching `LINK_*`/`UNLINK_*`/`SYNC_*` action types.

### PostgREST ตัดทุกคำขอที่ 1,000 แถว (db-max-rows)

Supabase ของโปรเจกต์นี้คืนไม่เกิน 1,000 แถวต่อคำขอ **แม้ใส่ `.range(0, 4999)`** และไม่แจ้งเตือน (เคยทำให้ /finance และ /crm เห็นข้อมูลไม่ครบ) การอ่านใดที่อาจเกิน 1,000 แถวต้องวน `.range()` ทีละหน้าผ่าน `lib/read-all-rows.ts::readAllRows(build)` โดย `build(from, to)` ต้องเรียงแบบคงที่ (เช่น `created_at` + `id`) — Finance ใช้ `finance/claim-db.ts::readAllRows` ของตัวเอง (มี retry คอลัมน์ที่ยังไม่ migrate) ส่วนโค้ดอื่นใช้ตัวใน `lib/` · dropdown ที่ใส่ `.limit()` ตั้งใจไว้ไม่นับ

โค้ดอ่านใหม่ **ไม่ใช้ `.or()`** — ฐานข้อมูลจำลองในชุดตรวจ throw ทันที ให้อ่านแยกชุดแล้วรวมด้วย id แทน (แบบ `getQueueClaims`, `getOutstandingClaims`, `getLeads` แบบ window)

### Database conventions

Supabase types are generated to `types/database.types.ts` and re-exported from `types/index.ts`. The repo accumulates **two flavors of SQL files**: ad-hoc patches archived in `docs/legacy-sql/` (`add_*.sql`, `create_*.sql`, `update_*.sql` — historical) and proper migrations in `supabase/migrations/` (datestamped, current convention). New schema changes go in `supabase/migrations/` only; the legacy SQL files are kept in `docs/legacy-sql/` for reference.

### กติการายโมดูล

โหลดเองเมื่ออ่านไฟล์ของโมดูลนั้น ถ้าวางแผนหรือแตะข้อมูลของโมดูลจากที่อื่น ให้เปิดอ่านเอง:

- CRM / sales board: `.claude/rules/crm.md` — ใช้ `isWonStatus` **ห้ามเทียบ `=== 'accepted'`**
- อุปกรณ์ / ใบจัดของ / อีเวนต์: `.claude/rules/equipment.md` — ใช้ `isClosedEvent` ไม่เทียบ `completed` ตรง ๆ
- Finance / Salary: `.claude/rules/finance-salary.md`

### What's New (/whats-new)

หน้า "มีอะไรใหม่" แสดง changelog ฝั่งผู้ใช้ เข้าจากลิงก์ล่างซ้ายของ sidebar (ไอคอน Sparkles) — อยู่ใต้ `(authenticated)` แต่**ไม่อยู่ใน `MODULE_ROUTES`** ดังนั้นทุก user ที่ล็อกอินเห็นได้ (ตั้งใจ ไม่ต้องเพิ่ม module key)

วิธีทำงาน: ข้อมูลทั้งหมดเป็น static array ใน `app/(authenticated)/whats-new/updates.ts` (ไม่มี DB, ไม่มี admin UI) หน้า `page.tsx` เป็น server component ล้วน render จาก array ตรงๆ จัดกลุ่มตามวันที่

**กติกาสำหรับ Claude: ทุกครั้งที่ ship การเปลี่ยนแปลงที่ผู้ใช้สัมผัสได้ (ฟีเจอร์ใหม่ / ปรับปรุง / แก้บั๊กที่ user เห็น) ให้เติม `UpdateEntry` ไว้ "บนสุด" ของ `UPDATES` ใน commit เดียวกัน** โดย:
- `date` = วันที่ ship (YYYY-MM-DD ค.ศ.), `tag` = `'ใหม่' | 'ปรับปรุง' | 'แก้บั๊ก'`
- `title`/`points` เขียนภาษาไทยมุมมองผู้ใช้ — ห้ามศัพท์เทคนิค (❌ "refactor buildHealth" ✅ "แก้ตัวเลขการ์ดให้ถูกต้อง")
- งาน internal ล้วน (refactor, security ภายใน, script) ไม่ต้องลง

### Module-specific design docs

Several module-level design/spec markdowns live in `docs/` (`Finance.md`, `KPI.md`, `job.md`, `jobs.md`, `notification.md`, `ACCESS_CONTROL.md`, `SECURITY_REPORT.md`, `PROJECT_ANALYSIS.md`). They are not part of the build; treat them as the closest thing to per-module requirements docs when changing those modules.

### Security headers

`next.config.ts` applies `X-Frame-Options: DENY` site-wide except `/api/pdf/*` (which uses `SAMEORIGIN` so PDFs can be embedded in the app's preview UI). Server actions accept up to 10mb (`serverActions.bodySizeLimit`).

## Agent Workflow (Plan → Execute → Verify Loop)

งานใหญ่ใช้ Fable วางแผน → Opus ลงมือ → Fable ตรวจ (สูงสุด 5 รอบ) อ่าน `docs/agents/plan-execute-verify.md` ก่อนเริ่ม loop หรือใช้ worktree

- **ก่อน `git worktree remove --force` ต้องลบ junction `node_modules` ก่อน** ด้วย PowerShell `[IO.Directory]::Delete('<wt>\node_modules')` ไม่งั้น `node_modules` จริงถูกลบ
- ก่อน bump version ให้ `git fetch` แล้วดู version บน `main` ก่อนเสมอ

## Conventions worth following

- Thai user-facing copy is normal — error messages returned from server actions are often Thai (e.g., `'เฉพาะ admin เท่านั้นที่สร้างอีเวนต์ได้'`). Use `useLanguage()` / `t()` for new UI strings rather than hardcoding.
- Buddhist Era (พ.ศ.) is used for date display in some modules — see `components/thai-date-picker.tsx`.
- Server actions return `{ error: string }` on failure or redirect/`revalidatePath` on success. The codebase is inconsistent here (some throw); prefer the `{ error }` shape for new actions to match the dominant pattern.
- shadcn components live in `components/ui/`. Shared business components (sidebar, navbar, notification bell, PDF renderers) live in `components/`. Per-module components live under `app/(authenticated)/<module>/components/`.
- Use `cn()` from `lib/utils.ts` for class merging; `compressImage()` in the same file is the standard pre-upload step (caps at 1600px, ~0.75 JPEG quality).

## Agent skills

### Issue tracker

Issues live in GitHub Issues for `xcnn1412/STOCK-MIMAGE` (via the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` + `docs/adr/` at the repo root (created lazily by `/domain-modeling`). See `docs/agents/domain.md`.
