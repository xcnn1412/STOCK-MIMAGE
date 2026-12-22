/**
 * scripts/documents-certificate.check.ts — หนังสือรับรอง SC/EC: พนักงานแก้ตัวเลขเองไม่ได้
 * เรียก saveDraft จริงกับฐานข้อมูลจำลอง (ไม่แตะ DB จริง)
 *   npx tsx scripts/documents-certificate.check.ts
 */
import assert from 'node:assert/strict'
import Module from 'node:module'

const session = { userId: 'u1', role: 'staff' }
let docRow: Record<string, unknown> = {}
let saved: Record<string, any> = {}

const rows: Record<string, () => unknown> = {
  documents: () => docRow,
  profiles: () => ({ full_name: 'สมหญิง ตั้งใจดี', national_id: '1103700123456', address: null, phone: '081', department: 'ช่าง' }),
  salary_profiles: () => ({ position: 'ช่างเทคนิค', start_date: '2023-03-01', base_salary: 20000 }),
}
const supabase = {
  from(table: string) {
    const q: any = {
      select: () => q, eq: () => q, delete: () => q, insert: () => q,
      update: (v: Record<string, unknown>) => { if (table === 'documents') saved = v; return q },
      single: async () => ({ data: rows[table]?.() ?? null, error: null }),
      maybeSingle: async () => ({ data: rows[table]?.() ?? null, error: null }),
      then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok),
    }
    return q
  },
}

const mocks: Record<string, unknown> = {
  'next/cache': { revalidatePath() {} },
  '@/lib/supabase-server': { createServiceClient: () => supabase },
  '@/lib/logger': { logActivity: async () => {} },
  '@/lib/notifications': { createNotifications: async () => {} },
  './session': { requireDocuments: async () => session },
}
const M = Module as any
const load = M._load
M._load = function (req: string, ...rest: unknown[]) {
  return req in mocks ? mocks[req] : load.call(this, req, ...rest)
}

async function main() {
  const { saveDraft } = await import('../app/(authenticated)/documents/actions')
  const forged = {
    party_name: 'คนอื่น',
    meta: { position: 'CEO', base_salary: 999999, other_income: 888888, job_description: 'ดูแลตู้', purpose: 'ขอวีซ่า' },
  }
  const doc = (doc_type: string, meta = {}) => ({ id: 'd1', doc_type, status: 'draft', created_by: 'u1', meta })
  const save = async () => assert.deepEqual(await saveDraft('d1', forged), { success: true })

  for (const type of ['SC', 'EC']) {
    session.role = 'staff'
    docRow = doc(type)
    await save()
    assert.equal(saved.party_name, 'สมหญิง ตั้งใจดี', type)
    assert.equal(saved.meta.base_salary, 20000, type)
    assert.equal(saved.meta.position, 'ช่างเทคนิค', type)
    assert.equal('other_income' in saved.meta, false, `${type}: รายได้อื่นจากพนักงานต้องถูกทิ้ง`)
    assert.equal(saved.meta.purpose, 'ขอวีซ่า')
    assert.equal(saved.meta.job_description, 'ดูแลตู้')
  }

  // ค่าที่ admin กรอกไว้ต้องอยู่ต่อเมื่อพนักงานบันทึก
  docRow = doc('EC', { other_income: 3000 })
  await save()
  assert.equal(saved.meta.other_income, 3000)

  // admin แก้ได้ทุกช่อง
  session.role = 'admin'
  await save()
  assert.equal(saved.meta.other_income, 888888)
  assert.equal(saved.meta.base_salary, 999999)

  console.log('documents-certificate: ผ่านทั้งหมด')
}
main().catch(e => { console.error(e); process.exit(1) })
