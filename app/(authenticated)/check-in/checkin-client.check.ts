// ตัวช่วยหน้าจอเช็คอิน — ไม่แตะฐานข้อมูล
// Run:  npx tsx "app/(authenticated)/check-in/checkin-client.check.ts"
// บรรทัดสุดท้ายต้องเป็น "checkin-client: ผ่านทั้งหมด"

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isForgottenSession, NET_ERROR, retroSchedule, runAction, undoableCheckouts } from './checkin-client'

async function main() {
  // เน็ตหลุด → ได้ข้อความ ไม่ throw · ผลปกติผ่านตามเดิม
  const realError = console.error
  console.error = () => {}
  assert.deepEqual(await runAction(async () => { throw new TypeError('Failed to fetch') }), { error: NET_ERROR })
  console.error = realError
  assert.deepEqual(await runAction(async () => ({ error: 'x' })), { error: 'x' })
  assert.equal((await runAction(async () => ({}))).error, undefined)

  // ทุก action ที่หน้าเช็คอินเรียกต้องผ่าน runAction
  const src = readFileSync(join(__dirname, 'check-in-view.tsx'), 'utf8')
  for (const fn of ['checkIn', 'checkOut', 'adminCheckIn', 'undoCheckout', 'quickCheckoutStale', 'adminDeleteCheckin', 'adminEditCheckin', 'updateMyCheckinLocation']) {
    assert.ok(src.includes(`runAction(() => ${fn}(`), `${fn}: ต้องเรียกผ่าน runAction`)
    assert.ok(!src.includes(`await ${fn}(`), `${fn}: ห้าม await ตรง`)
  }

  // ยกเลิกเช็คเอาต์
  const now = Date.parse('2026-12-10T05:00:00Z')
  const at = (min: number) => new Date(now - min * 60_000).toISOString()
  const base = { id: 'a', check_type: 'office', checked_out_at: at(4), note: null as string | null, paid_slip_id: null as string | null }
  const count = (c: Partial<typeof base>, active: string[] = []) => undoableCheckouts([{ ...base, ...c }], new Set(active), now).length
  assert.equal(count({}), 1, 'นาทีที่ 4')
  assert.equal(count({ checked_out_at: at(6) }), 0, 'นาทีที่ 6')
  assert.equal(count({ paid_slip_id: 's' }), 0, 'คิดสลิปแล้ว')
  assert.equal(count({}, ['office']), 0, 'เปิดรอบใหม่แล้ว')
  assert.equal(count({}, ['onsite']), 1, 'คนละประเภท')

  // ข้ามคืน vs ลืมเช็คเอาต์ (เวลาไทย)
  const forgot = (inAt: string, nowAt: string) => isForgottenSession(new Date(`${inAt}+07:00`).toISOString(), Date.parse(`${nowAt}+07:00`))
  assert.equal(forgot('2026-12-22T09:00:00', '2026-12-22T23:59:00'), false)
  assert.equal(forgot('2026-12-22T09:00:00', '2026-12-23T00:00:00'), false, 'เที่ยงคืน = ยังทำงาน')
  assert.equal(forgot('2026-12-22T09:00:00', '2026-12-23T05:59:59'), false)
  assert.equal(forgot('2026-12-22T09:00:00', '2026-12-23T06:00:00'), true)
  assert.equal(forgot('2026-12-23T00:30:00', '2026-12-23T09:00:00'), false, 'เริ่มหลังเที่ยงคืน = งานของวันใหม่')
  assert.equal(forgot('2026-12-31T20:00:00', '2027-01-01T07:00:00'), true, 'ข้ามปี')

  // ฟอร์มย้อนหลัง
  const ev = { event_date: '2026-12-31T00:00:00+00:00', event_time: '18:00:00', event_end_time: '02:00:00' }
  assert.deepEqual(retroSchedule(ev), { date: '2026-12-31', time: '18:00', outTime: '02:00', outDate: '2027-01-01' })
  assert.deepEqual(retroSchedule({ ...ev, event_date: '2026-12-31', event_end_time: '22:00' }), { date: '2026-12-31', time: '18:00', outTime: '22:00', outDate: '2026-12-31' })
  assert.deepEqual(retroSchedule({ ...ev, event_end_time: null }), { date: '2026-12-31', time: '18:00', outTime: '', outDate: '' })
  assert.equal(retroSchedule({ ...ev, event_time: null }), null)
  assert.equal(retroSchedule(undefined), null)

  console.log('checkin-client: ผ่านทั้งหมด')
}
main().catch(e => { console.error(e); process.exit(1) })
