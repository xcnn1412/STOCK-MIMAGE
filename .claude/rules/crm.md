---
paths:
  - "**/crm/**"
  - "**/sales-board/**"
  - "lib/crm-*.ts"
  - "scripts/crm-*"
  - "supabase/migrations/*crm*"
---

### CRM module (โครงหลัง refactor 2026-10-07, v1.43.2–v1.45.3)

- `crm/types.ts` เป็นที่เดียวของ type และกติกา: `CrmLead` (เต็ม), `BoardLead` (`Pick` ตาม `BOARD_LEAD_KEYS` + `total_installments_paid` + `installments`), `CrmSetting`, `SystemUser`, `boardStatuses/unknownStatuses` (คอลัมน์บอร์ด = สถานะที่ตั้งค่า + สถานะที่มีในข้อมูลจริง — การ์ดห้ามหายจากบอร์ด), `isWonStatus/isFirstWon/NOT_WON_STATUSES` (นิยาม "ปิดการขาย" เดียวทั้งระบบ **ห้ามเทียบ `=== 'accepted'`** — jobs/tracking/reports/sales-board/pl ใช้ตัวนี้ผ่าน re-export ใน `sales-board/commission-logic.ts`), `staleLeadIds` (กฎเก็บเข้าคลัง), `bangkokToday/addDays`
- `getLeads({ window: { days }, full, includeArchived })`: บอร์ด /crm โหลดเฉพาะงานที่แตะใน 60 วันหรือวันงานยังไม่ถึง (`?all=1`, `?days=`, `?q=`) ด้วยคอลัมน์แบบเบา `BOARD_COLUMNS` — มุมมองที่รับ `BoardLead` อ่านคอลัมน์ที่ไม่ได้โหลดจะไม่ผ่าน tsc · dashboard และ download โหลดทุกแถวรวม archived (download ใช้ `full: true`)
- สถานะ kanban ที่ยังมี lead ใช้อยู่ ลบ/ปิดไม่ได้ (`kanbanStatusInUse`) · เก็บเข้าคลังเป็นชุด (`archiveStaleLeads`) = แอดมิน · `deleteLead` (v1.73.0) = `lib/crm-permissions.ts::canDeleteLead` — แอดมิน หรือรายชื่อใน `app_settings.crm_deleters` (ตั้งค่า > CRM, รูปเดียวกับสิทธิ์อีเวนต์) และต้องมีโมดูล crm · ก่อนลบจะเก็บ snapshot ลง `crm_deleted_leads` (migration `20261101`) แสดงที่ `/crm/trash` — เก็บไม่ได้ = ไม่ลบ · สร้างใบงานอัตโนมัติเมื่อเข้าสถานะ won ครั้งแรก (`isFirstWon`)
- หน้า lead: `crm/[id]/lead-detail.tsx` เป็นตัวคุม state (≤ 500 บรรทัด) ส่วนแสดงผลอยู่ใน `crm/[id]/components/*` + `shared.tsx` · กล่องยืนยันใช้ `finance/use-confirm.tsx` + `toast` ห้าม `window.confirm/alert` · ไม่ต้อง `router.refresh()` หลัง action ที่ `revalidatePath('/crm/[id]')` อยู่แล้ว
- `crm_*` ยังไม่อยู่ใน `types/database.types.ts` (regenerate ต้องใช้ Supabase access token) — ใช้ type เขียนมือใน `crm/types.ts` และ `.overrideTypes<T>()` / `.single<T>()` ที่ขอบเขต query
- migration `20261007_crm_status_seed_and_credit.sql` เพิ่มแถวสถานะ `lead`/`rejected` และเปลี่ยนค่าสถานะ "รายรับเงินสดย่อย Office" เป็น `credit` — รันซ้ำได้ โค้ดมี fallback ให้บอร์ดถูกก่อนรัน
