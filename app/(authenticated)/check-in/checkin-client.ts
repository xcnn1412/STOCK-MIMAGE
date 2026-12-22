import { shiftDay, hhmm } from '../salary/compute'

// ตัวช่วยฝั่งหน้าจอเช็คอิน (ไม่มี React — ตรวจด้วย checkin-client.check.ts)

export const NET_ERROR = 'เชื่อมต่อไม่สำเร็จ — รายการอาจบันทึกไปแล้ว ตรวจรายการก่อนกดซ้ำ'

/** เรียก server action โดยไม่ throw — เน็ตหลุดแล้วปุ่มต้องไม่ค้างที่ "กำลังบันทึก..." */
export async function runAction(fn: () => Promise<{ error?: string }>): Promise<{ error?: string }> {
  try {
    return await fn()
  } catch (e) {
    console.error('[check-in] action failed:', e)
    return { error: NET_ERROR }
  }
}

/**
 * รอบนี้ "ลืมเช็คเอาต์" แล้วหรือยัง = เลย 06:00 (เวลาไทย) ของวันถัดจากวันที่เช็คอิน
 * ก่อนหน้านั้นถือว่ายังทำงานข้ามคืนอยู่ — ห้ามปิดด่วน เพราะจะตัดเวลาเป็น 23:59 และเสีย OT
 */
export function isForgottenSession(checkedInAt: string, now: number): boolean {
  const HOUR = 3_600_000
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  return day(now + (7 - 6) * HOUR) > day(Date.parse(checkedInAt) + 7 * HOUR)
}

export const UNDO_WINDOW_MS = 5 * 60 * 1000

/** รอบที่เพิ่งเช็คเอาต์และยังยกเลิกได้ — กติกาเดียวกับ undoCheckout ฝั่งเซิร์ฟเวอร์ */
export function undoableCheckouts<T extends { check_type: string; checked_out_at: string | null; note: string | null; paid_slip_id?: string | null }>(
  history: T[],
  activeTypes: Set<string>,
  now: number
): T[] {
  return history.filter(c =>
    !!c.checked_out_at
    && now - Date.parse(c.checked_out_at) <= UNDO_WINDOW_MS
    && !c.paid_slip_id
    && !activeTypes.has(c.check_type)
    && !c.note?.includes('[Auto]'))
}

/** อีเวนต์ที่แอดมินเลือก → วัน/เวลาเริ่มต้นของฟอร์มย้อนหลัง (ไม่มีวันหรือเวลา = null ไม่เติมให้) */
export function retroSchedule(ev: { event_date: string | null; event_time?: string | null; event_end_time?: string | null } | undefined) {
  if (!ev?.event_date || !ev.event_time) return null
  const date = ev.event_date.slice(0, 10) // ตาราง events เก็บเป็น timestamptz
  const time = hhmm(ev.event_time)
  const outTime = hhmm(ev.event_end_time ?? null)
  return { date, time, outTime, outDate: outTime ? (outTime <= time ? shiftDay(date, 1) : date) : '' }
}
