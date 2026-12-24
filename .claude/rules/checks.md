---
paths:
  - "**/*.check.ts"
  - "scripts/**"
---

### ชุดตรวจ (ไม่มี test runner — ใช้สคริปต์ `*.check.ts`)

ทุกโมดูลสำคัญมีชุดตรวจแบบไม่แตะฐานข้อมูลจริง รันด้วย `npx tsx <ไฟล์>` บรรทัดสุดท้ายต้องเป็น `<ชื่อ>: ผ่านทั้งหมด` (อ่าน header ของแต่ละไฟล์ก่อน — บางตัวแตะ DB จริง เช่น `scripts/salary-check.ts`, `scripts/mcp-e2e.check.ts`, `scripts/tracking-snapshot-check.ts`):
- กติกาบริสุทธิ์ข้างไฟล์: `app/(authenticated)/finance/*.check.ts`, `crm/types.check.ts`, `salary/compute-event-schedule.check.ts`, `jobs/**/*-logic.check.ts`, `shelves/*-logic.check.ts`, `reports/report-stats.check.ts`, `lib/finance/*.check.ts`, `packing/packing-logic.check.ts`, `packing/usage-logic.check.ts`, `packages/package-logic.check.ts`, `stock/settings/category-logic.check.ts`
- flow กับฐานข้อมูลจำลองในหน่วยความจำ (ดัก `Module._load` แทน `next/*`, `@/lib/supabase-server`, `@/lib/logger`): `scripts/finance-*.check.ts`, `scripts/claim-*.check.ts`, `scripts/crm-leads-load.check.ts`, `scripts/purchasing-flow.check.ts`, `scripts/salary-edit-flow.check.ts`, `scripts/layout-requests.check.ts`, `scripts/session-hardening.check.ts`, `scripts/proxy-session.check.ts`, `scripts/packing-flow.check.ts` (ใบจัดของทั้งเส้น เลือกของ → คืนชั้น)
- static render เทียบ HTML: `scripts/crm-lead-detail-render.check.ts` (หน้า lead 3 ชุดข้อมูล + การ์ดการเงินโหมดแก้ไข) — แก้ส่วนแสดงผลที่ไม่ตั้งใจเปลี่ยนหน้าตา ให้ render ก่อน/หลังแล้ว `cmp` ต้องเท่ากันทุกไบต์ · อุปกรณ์: `scripts/packing-render.check.ts`, `scripts/package-picker-render.check.ts`, `scripts/packages-render.check.ts`, `scripts/usage-render.check.ts`, `scripts/stock-settings-render.check.ts`

**ฐานข้อมูลจำลองมีรายการคอลัมน์ของแต่ละตาราง (SCHEMA) และตัดผลที่ 1,000 แถวเหมือน PostgREST** — เพิ่มคอลัมน์ใน select ของโค้ดจริงแล้วต้องเติมใน SCHEMA ของสคริปต์ที่เกี่ยว ไม่งั้นชุดตรวจล้ม (เคยพลาดกับ `events.event_time` ใน finance-access/finance-integrity) และเปลี่ยนกติกาธุรกิจ (เช่น บล็อกเบิกเมื่อมีใบค้าง) ต้องไล่แก้ fixture ที่คาดผลเดิม · หลังแก้โมดูลไหน ให้รันชุดตรวจทุกตัวที่ import ไฟล์นั้น (grep path ใน `scripts/`)

**Baseline ที่ใช้เทียบ:** `npx tsc --noEmit --incremental false` = error เดิม 1 จุด (`check-update-view.tsx`) · eslint: โฟลเดอร์ `kits`, `events`, `crm` ต้องเป็น 0 **error** ตลอด (ณ 2026-10-29 toolchain `eslint-plugin-react-hooks` 7.x ทำให้ไฟล์เดิมขึ้น warning ใหม่: kits+events 18 warning, crm 25 warning + 1 error เก่าใน `components/kanban-board.tsx:354` — ไม่ใช่ของงานใหม่) ส่วนที่เหลือมี error เก่าราว 300 จุด กติกาคือ "ไฟล์ที่แตะต้องไม่มี error เพิ่ม" · ชุดตรวจความปลอดภัย: `scripts/session-hardening.check.ts`, `scripts/proxy-session.check.ts`, `scripts/items-access.check.ts`, `scripts/master-api-metrics.check.ts`, `scripts/oauth-flow.check.ts`, `scripts/crm-leads-load.check.ts` (AC2.4), `lib/rich-text-utils.check.ts` · นับ eslint จากบรรทัดสรุป `✖ N problems` หรือ `-f json` — อย่า grep path ด้วย `^[^:]*:` เพราะ drive letter ของ Windows มี `:` (เคยได้ 0 ปลอม)
