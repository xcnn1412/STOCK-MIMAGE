import { requireAuth } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { getCheckinReportData, getActiveDuties } from '../actions'
import { getJobEventsForSelect } from '../../finance/actions'
import CheckinReportView from './report-view'

export const metadata = {
  title: 'รายงาน Check-in',
  description: 'สรุปรายงานการเข้างาน',
}

export const revalidate = 0

export default async function CheckinReportPage() {
  const session = await requireAuth()
  const role = session?.role ?? 'staff'
  const userId = session?.userId
  if (!userId) redirect('/login')
  const isAdmin = role === 'admin'

  // Default: current month
  const now = new Date()
  const bangkokNow = new Date(now.getTime() + 7 * 60 * 60 * 1000)
  const year = bangkokNow.getFullYear()
  const month = String(bangkokNow.getMonth() + 1).padStart(2, '0')
  const startDate = `${year}-${month}-01`
  const lastDay = new Date(year, bangkokNow.getMonth() + 1, 0).getDate()
  const endDate = `${year}-${month}-${String(lastDay).padStart(2, '0')}`

  const [data, allEvents, duties] = await Promise.all([
    getCheckinReportData(startDate, endDate),
    getJobEventsForSelect(),
    getActiveDuties(),
  ])

  return (
    <CheckinReportView
      initialRecords={data.records as any[]}
      staff={data.staff as any[]}
      allEvents={allEvents}
      duties={duties}
      defaultStart={startDate}
      defaultEnd={endDate}
      initialError={'error' in data ? data.error : undefined}
      isAdmin={isAdmin}
      currentUserId={userId}
    />
  )
}
