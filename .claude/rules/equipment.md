---
paths:
  - "**/{packing,packages,stock,kits,events,pickup,items,shelves}/**"
  - "lib/{stock,kit-bookings,event-permissions}.ts"
  - "scripts/{packing,package,packages,usage,event,stock}-*"
---

### อุปกรณ์ / ใบจัดของ (เฟส 1–6, v1.47–v1.52)

- ประเภทอุปกรณ์ (`equipment_categories`) → แพ็กเกจ (`packages`, ทีมขายเลือกต่องานผ่าน `lead_packages`) → **ใบจัดของอีเวนต์ละ 1 ใบ** (`packing_lists`/`packing_list_items`, สถานะ เลือกของ → กำลังหยิบ → พร้อมรับ → ออกงาน → คืนแล้ว → คืนชั้นแล้ว) · แผนเต็ม `docs/specs/equipment-flow.md`
- สถานะอุปกรณ์เปลี่ยนตั้งแต่ **หยิบ** (`in_use`) จนถึง **คืนชั้น** (ตามสภาพ) — ช่วงวางที่จุดรับของยังเป็น `in_use` โดยตั้งใจ · บรรทัดกระเป๋าในใบเขียน `event_kits` ให้เอง
- คืนของตามใบ = ปิดอีเวนต์ผ่าน core เดียวกับ flow กระเป๋าเดิม (`processEventReturn` โหมดไม่แตะ `items.status`) · `/events/[id]/return` ของอีเวนต์ที่มีใบแสดงสรุปจากใบ ไม่มีใบ = หน้าเดิม
- **ยกเลิกอีเวนต์** (v1.74.0, แผน `docs/specs/event-cancel.md`): `events/actions.ts::cancelEvent(id, reason)` = ผู้มีสิทธิ์ปิดงาน/แอดมิน, เฉพาะ `upcoming` ที่ใบจัดของยังไม่ออกงาน → ยกเลิกใบผ่าน `packing/cancel-core.ts` (แกนเดียวกับ `cancelPackingList`/`reopenPacking`), ลบ `event_kits` + `recomputeKitPointers`, บันทึก `crm_activities`, แจ้ง `event_staff` (`event_cancelled`), log `CANCEL_EVENT` · `restoreEvent` แอดมิน · `CLOSED_EVENT_STATUSES` รวม `cancelled` แล้ว — ทุกจุดต้องใช้ `isClosedEvent` ไม่เทียบ `completed` ตรงๆ · `updateEvent` ปฏิเสธอีเวนต์ที่ยกเลิก และเมื่อวัน/เวลาเปลี่ยนแจ้ง `event_rescheduled` · migration `20261102_event_cancel.sql`
- **การจองกระเป๋าตรงถูกถอดแล้ว** (v1.52.0): ฟอร์มสร้าง/แก้อีเวนต์ไม่มี KitPicker, `createEvent/updateEvent` ไม่แตะ `event_kits`, พูลไม่มีปุ่มจอง (`bookKitForLead/unbookKitForLead` ลบแล้ว) — การจองแบบเดิมของอีเวนต์เก่าแสดงอ่านอย่างเดียว · QR กระเป๋าและ `/events/[id]/check-kits` ยังใช้ (มีใบ = แบนเนอร์ลิงก์ไปใบ)
- `items.category` (text) เป็นค่า derived จาก `category_id` — เขียนได้เฉพาะ `stock/categories.ts::resolveCategory` และ sync ใน `updateCategory` ห้าม hardcode รายชื่อประเภท · `crm_settings` หมวด `package` เลิกใช้ (migration `20261014_crm_package_names.sql` แปลง `package_name` เป็นชื่อ) ผู้อ่าน `package_name` ทุกจุดต้องแสดงค่าดิบเมื่อไม่มี mapping
