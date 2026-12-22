'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  Building2, MapPin, Home, MapPinCheck, LogOut,
  Navigation, AlertCircle, CheckCircle2, CalendarDays, Users, History,
  ShieldCheck, UserPlus, Clock, Fingerprint, Sparkles, Undo2, Trash2, RotateCcw,
  Camera, X, ImageIcon, Edit3
} from 'lucide-react'
import { checkIn, checkOut, adminCheckIn, undoCheckout, quickCheckoutStale, adminDeleteCheckin, adminEditCheckin, updateMyCheckinLocation } from './actions'
import LeaveSection from './leave-section'
import type { LeaveRecord } from './leave-actions'
import { hhmm, shiftDay, type DutyInput } from '../salary/compute'
import { THAI_PROVINCES } from '@/lib/thai-address'
import { isForgottenSession, retroSchedule, runAction, undoableCheckouts } from './checkin-client'
import EventSelectCombobox from '../finance/new/event-select-combobox'
import Link from 'next/link'
import { appFileUrl } from '@/lib/file-url'

// ─── Image compression for smartphone photos ──────────────────────
function compressImage(file: File, maxSize: number, quality: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      let { width, height } = img

      // Scale down to maxSize while preserving aspect ratio
      if (width > height) {
        if (width > maxSize) { height = Math.round((height * maxSize) / width); width = maxSize }
      } else {
        if (height > maxSize) { width = Math.round((width * maxSize) / height); height = maxSize }
      }

      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) { reject(new Error('Canvas not supported')); return }
      ctx.drawImage(img, 0, 0, width, height)

      // Try WebP first, then JPEG fallback
      let dataUrl = canvas.toDataURL('image/webp', quality)
      if (!dataUrl.startsWith('data:image/webp')) {
        dataUrl = canvas.toDataURL('image/jpeg', quality)
      }
      resolve(dataUrl)
    }
    img.onerror = () => reject(new Error('Failed to load image'))
    img.src = URL.createObjectURL(file)
  })
}

// True if the session was checked in BEFORE today (Bangkok time). Takes `now`
// as a parameter so callers can pass a stable timestamp (e.g. the ticking
// `currentTime` state) — calling `Date.now()` inline during render violates
// React 19's purity rule.
function isSessionStale(checkedInAt: string, now: number): boolean {
  const bangkokOffset = 7 * 60 * 60 * 1000
  const todayStr = new Date(now + bangkokOffset).toISOString().split('T')[0]
  const checkinStr = new Date(new Date(checkedInAt).getTime() + bangkokOffset).toISOString().split('T')[0]
  return checkinStr !== todayStr
}

interface CheckinRecord {
  id: string
  user_id: string
  check_type: string
  checked_in_at: string
  checked_out_at: string | null
  latitude: number | null
  longitude: number | null
  accuracy: number | null
  note: string | null
  photo_url: string | null
  checkout_photo_url: string | null
  // ── โมดูลเงินเดือน (มีเฉพาะ onsite) ──
  duties?: string[] | null
  province?: string | null
  district?: string | null
  out_of_province?: boolean | null
  paid_slip_id?: string | null
  profiles?: { id: string; full_name: string; nickname: string | null } | null
  events?: { id: string; name: string } | null
}

/** ป้ายหน้าที่ + จังหวัด/เขต + "ตจว." ของเช็คอิน onsite (แสดงอย่างเดียว) */
function CheckinTags({
  record,
  dutyNames,
  onEditLocation,
}: {
  record: CheckinRecord
  dutyNames: Record<string, string>
  onEditLocation?: () => void
}) {
  if (record.check_type !== 'onsite') return null
  const codes = record.duties || []
  const locationLabel = record.province
    ? `${record.province}${record.district ? ` · ${record.district}` : ''}`
    : 'ไม่ระบุจังหวัด'

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {codes.map(code => (
        <span key={code}
          className="inline-flex items-center px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 text-[10px] font-semibold">
          {dutyNames[code] || code}
        </span>
      ))}
      {record.out_of_province && (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
          ตจว.
        </span>
      )}
      {onEditLocation ? (
        <button type="button" onClick={onEditLocation}
          title="แก้ไขจังหวัด/เขต"
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold transition-colors ${
            record.province
              ? 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
              : 'border-dashed border-amber-300 dark:border-amber-800 text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30'
          }`}>
          📍 {locationLabel} <Edit3 className="h-2.5 w-2.5" />
        </button>
      ) : (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-zinc-200 dark:border-zinc-700 text-zinc-500 text-[10px] font-semibold">
          📍 {locationLabel}
        </span>
      )}
    </div>
  )
}

interface TodayEvent {
  id: string
  name: string
  event_date: string
  location: string | null
  status: string
  event_time: string | null
  event_end_time: string | null
  assigned_roles?: { role: string; label: string; color: string }[]
  /** ยังไม่มีใครถูกจัดเข้าทีมของงานนี้ */
  no_team?: boolean
}

interface JobEventOption {
  id: string
  event_name: string
  event_date: string | null
  event_location: string | null
  status: string
  /** มีเฉพาะอีเวนต์ที่มาจากตาราง events — ใช้เติมวัน/เวลาในฟอร์มลงย้อนหลัง */
  event_time?: string | null
  event_end_time?: string | null
}

/** '10:00–18:00' (ไม่มีเวลาจบ = '10:00') · ไม่มีเวลาเริ่ม = '' */
function eventRange(ev: { event_time?: string | null; event_end_time?: string | null }): string {
  if (!ev.event_time) return ''
  return ev.event_end_time ? `${hhmm(ev.event_time)}–${hhmm(ev.event_end_time)}` : hhmm(ev.event_time)
}

interface StaffMember {
  id: string
  full_name: string
  nickname: string | null
}

const CHECK_TYPES = [
  { key: 'office' as const, icon: Building2, label: 'เข้าออฟฟิศ', desc: 'มาทำงานที่บริษัท', emoji: '🏢' },
  { key: 'onsite' as const, icon: MapPin, label: 'ไปหน้างาน', desc: 'ออกไปจัดงาน event', emoji: '📍' },
  { key: 'remote' as const, icon: Home, label: 'WFH', desc: 'ทำงานนอกสถานที่', emoji: '🏠' },
] as const

export default function CheckInView({
  todayCheckins,
  myHistory,
  todayEvents,
  allEvents,
  staffList,
  userId,
  role,
  myLeaves,
  pendingLeaves,
  duties,
}: {
  todayCheckins: CheckinRecord[]
  myHistory: CheckinRecord[]
  todayEvents: TodayEvent[]
  allEvents: JobEventOption[]
  staffList: StaffMember[]
  userId: string
  role: string
  myLeaves: LeaveRecord[]
  pendingLeaves: LeaveRecord[]
  duties: DutyInput[]
}) {
  const router = useRouter()
  const isAdmin = role === 'admin'
  // code → ชื่อไทย สำหรับ render ป้ายหน้าที่ (หน้าที่ที่ถูกปิดไปแล้วจะโชว์ code ดิบ)
  const dutyNames: Record<string, string> = {}
  duties.forEach(d => { dutyNames[d.code] = d.name_th })
  // All of today's check-ins by current user (for display)
  const myTodayCheckins = todayCheckins.filter(c => c.user_id === userId)
  // Active sessions — one per check_type can run concurrently. Sorted oldest-first.
  const myActiveCheckins = myTodayCheckins
    .filter(c => !c.checked_out_at)
    .sort((a, b) => a.checked_in_at.localeCompare(b.checked_in_at))
  // Set of types currently active — used to disable matching buttons in the form
  const activeTypes = new Set(myActiveCheckins.map(c => c.check_type))
  const allTypesActive = activeTypes.size >= 3

  // Default check type — pick first non-active type so the form is usable on load
  const initialCheckType = (() => {
    const initialActive = new Set(myActiveCheckins.map(c => c.check_type))
    if (!initialActive.has('office')) return 'office'
    if (!initialActive.has('onsite')) return 'onsite'
    return 'remote'
  })()
  const [checkType, setCheckType] = useState<'office' | 'onsite' | 'remote'>(initialCheckType)
  // Auto-pick the only event when there's exactly one today — saves a tap.
  // งานที่ยังไม่จัดทีมไม่เลือกให้เอง — ไม่รู้ว่าเป็นงานของเราหรือเปล่า
  const teamedEvents = todayEvents.filter(e => !e.no_team)
  const autoEventId = teamedEvents.length === 1 ? teamedEvents[0].id : ''
  const [eventId, setEventId] = useState(autoEventId)
  const [note, setNote] = useState('')
  // หน้าที่หน้างานของรอบที่กำลังจะเช็คอิน (บังคับ ≥ 1 เมื่อ onsite)
  // null = ผู้ใช้ยังไม่แตะ → ใช้ค่า default ที่คำนวณจากอีเวนต์ที่เลือก (ดู dutiesDefault)
  const [selectedDuties, setSelectedDuties] = useState<string[] | null>(null)
  // แก้จังหวัด/เขตของเช็คอินตัวเอง — เก็บ record ที่กำลังแก้ (null = ปิด modal)
  const [editingLocation, setEditingLocation] = useState<CheckinRecord | null>(null)

  // Most recent remote note — surfaced as a one-tap "ใช้ note ครั้งก่อน"
  // shortcut so WFH-from-the-same-place users don't retype every day.
  const lastRemoteNote = myHistory.find(c => c.check_type === 'remote' && c.note?.trim())?.note?.trim() || ''
  const [gps, setGps] = useState<{ lat: number; lng: number; accuracy: number } | null>(null)
  const [gpsLoading, setGpsLoading] = useState(false)
  const [gpsError, setGpsError] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Photo capture (check-in)
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [photoBase64, setPhotoBase64] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [showPhotoLightbox, setShowPhotoLightbox] = useState<string | null>(null)
  const [compressing, setCompressing] = useState(false)
  const [photoSize, setPhotoSize] = useState<string | null>(null)
  const [cameraMode, setCameraMode] = useState<'user' | 'environment'>('user')

  // Shared across <ActiveSessionCard>s: when user captures a checkout photo
  // for one session, sibling cards offer a one-tap "ใช้รูปเดียวกัน" so the
  // user doesn't need to re-shoot when closing multiple rounds back-to-back.
  const [lastCheckoutPhoto, setLastCheckoutPhoto] = useState<string | null>(null)

  // Reminder modal is scoped per check_type. Office, onsite, and remote run
  // independently — one open session does NOT block the others. The modal only
  // appears when the user tries to check in to a type that is already running,
  // and shows only that type's open session (for onsite, the specific event).
  const [reminderType, setReminderType] = useState<'office' | 'onsite' | 'remote' | null>(null)

  // Checkout photo state lives inside <ActiveSessionCard> — each card is independent.

  // Admin retroactive
  const [showRetroactive, setShowRetroactive] = useState(false)
  const [adminTargetUser, setAdminTargetUser] = useState('')
  const [adminCheckType, setAdminCheckType] = useState<'office' | 'onsite' | 'remote'>('onsite')
  const [adminEventId, setAdminEventId] = useState('')
  const [adminDate, setAdminDate] = useState('')
  const [adminTime, setAdminTime] = useState('09:00')
  const [adminNote, setAdminNote] = useState('')
  const [adminCheckoutTime, setAdminCheckoutTime] = useState('')
  // '' = วันเดียวกับวันที่เข้า
  const [adminCheckoutDate, setAdminCheckoutDate] = useState('')
  const [adminDuties, setAdminDuties] = useState<string[]>([])
  const [adminProvince, setAdminProvince] = useState('')
  const [adminDistrict, setAdminDistrict] = useState('')
  const [adminOutOfProvince, setAdminOutOfProvince] = useState(false)
  const [adminLoading, setAdminLoading] = useState(false)
  const [adminError, setAdminError] = useState('')
  const [adminSuccess, setAdminSuccess] = useState('')

  // Current time display
  const [currentTime, setCurrentTime] = useState(new Date())
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => { requestGPS() }, [])

  // Keep `checkType` in sync with active sessions: when the currently selected
  // type becomes active (e.g. right after a successful check-in), auto-switch
  // to the next non-active type. Without this, useState's initial-only value
  // stays stale across router.refresh() and the form re-submits the same type
  // — server then rejects it. Re-runs whenever the set of active types changes.
  const activeTypesKey = [...activeTypes].sort().join('|')
  useEffect(() => {
    if (activeTypes.has(checkType)) {
      if (!activeTypes.has('office')) setCheckType('office')
      else if (!activeTypes.has('onsite')) setCheckType('onsite')
      else if (!activeTypes.has('remote')) setCheckType('remote')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTypesKey])

  // When the user picks onsite and there's exactly one event today, auto-pick
  // it. Re-runs if the user clears `eventId` and the form returns to onsite.
  useEffect(() => {
    if (checkType === 'onsite' && autoEventId && !eventId) {
      setEventId(autoEventId)
    }
  }, [checkType, autoEventId, eventId])

  // Default หน้าที่: ติ๊ก "ออกงานสตาฟ" ให้เองเมื่ออีเวนต์ที่เลือกมีบทบาทของเราอยู่แล้ว
  // คิดตอน render (ไม่ใช่ effect) — พอผู้ใช้แตะเองครั้งแรก selectedDuties จะไม่เป็น null
  // อีกต่อไป ค่าที่ผู้ใช้เลือกจึงชนะ default เสมอ
  const selectedEventHasRoles = checkType === 'onsite'
    && (todayEvents.find(e => e.id === eventId)?.assigned_roles?.length ?? 0) > 0
  const dutiesDefault = selectedEventHasRoles && duties.some(d => d.code === 'onsite_staff')
    ? ['onsite_staff']
    : []
  const effectiveDuties = selectedDuties ?? dutiesDefault

  function toggleDuty(code: string) {
    setSelectedDuties(prev => {
      const base = prev ?? dutiesDefault
      return base.includes(code) ? base.filter(c => c !== code) : [...base, code]
    })
  }

  // Single entry point for picking a check_type from the form. Resets the
  // event selection when leaving onsite, and auto-opens the camera the first
  // time so the user doesn't need a second tap on "แตะเพื่อถ่ายรูป". Skips
  // the auto-camera if a photo is already taken (user is just adjusting type).
  function selectType(newType: 'office' | 'onsite' | 'remote') {
    setCheckType(newType)
    if (newType !== 'onsite') { setEventId(''); setSelectedDuties(null) }
    if (!photoBase64 && !compressing) {
      requestAnimationFrame(() => fileInputRef.current?.click())
    }
  }

  function requestGPS() {
    if (!navigator.geolocation) { setGpsError('เบราว์เซอร์ไม่รองรับ GPS'); return }
    setGpsLoading(true); setGpsError('')
    navigator.geolocation.getCurrentPosition(
      (pos) => { setGps({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }); setGpsLoading(false) },
      (err) => { setGpsError(err.code === 1 ? 'กรุณาเปิดสิทธิ์ Location' : 'ไม่สามารถดึงตำแหน่งได้'); setGpsLoading(false) },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  async function handlePhotoCapture(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setCompressing(true)
    try {
      const compressed = await compressImage(file, 800, 0.7)
      setPhotoPreview(compressed)
      setPhotoBase64(compressed)
      // Calculate size in KB
      const sizeKB = Math.round((compressed.length * 3) / 4 / 1024)
      setPhotoSize(sizeKB > 1024 ? `${(sizeKB / 1024).toFixed(1)} MB` : `${sizeKB} KB`)
    } catch {
      // Fallback: use raw file
      const reader = new FileReader()
      reader.onloadend = () => {
        const result = reader.result as string
        setPhotoPreview(result)
        setPhotoBase64(result)
        setPhotoSize(null)
      }
      reader.readAsDataURL(file)
    }
    setCompressing(false)
  }

  function clearPhoto() {
    setPhotoPreview(null)
    setPhotoBase64(null)
    setPhotoSize(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function switchCamera() {
    const next = cameraMode === 'user' ? 'environment' : 'user'
    setCameraMode(next)
    // Auto-trigger camera after switching
    setTimeout(() => fileInputRef.current?.click(), 100)
  }

  async function handleCheckIn() {
    // Office and onsite run independently — only block when the SAME type is
    // already open. The scoped reminder names that specific session (for
    // onsite, including the event) so the user can close it before retrying.
    const conflicting = myActiveCheckins.find(c => c.check_type === checkType)
    if (conflicting) {
      // Clear any stale inline messages so the popup is the sole signal —
      // otherwise a leftover red error from a previous server response sits
      // under the form and competes with the popup.
      setError(''); setSuccess('')
      setReminderType(checkType)
      return
    }
    // No confirm() — the user has already supplied a photo + (for onsite)
    // an event + (for remote) a note, which is enough commitment signal.
    // Browser-native confirm() is jarring on mobile; the dynamic button text
    // already names what's about to happen.
    setLoading(true); setError(''); setSuccess('')
    const fd = new FormData()
    fd.set('check_type', checkType)
    if (checkType === 'onsite' && eventId) fd.set('event_id', eventId)
    // duties ส่งเป็น entry ซ้ำชื่อเดียวกัน — server อ่านด้วย formData.getAll('duties')
    if (checkType === 'onsite') effectiveDuties.forEach(code => fd.append('duties', code))
    if (gps) { fd.set('latitude', String(gps.lat)); fd.set('longitude', String(gps.lng)); fd.set('accuracy', String(gps.accuracy)) }
    if (note) fd.set('note', note)
    if (photoBase64) fd.set('photo', photoBase64)
    const result = await runAction(() => checkIn(fd))
    if (result.error) setError(result.error)
    else { setSuccess('Check-in สำเร็จ!'); setPhotoPreview(null); setPhotoBase64(null); setSelectedDuties(null); router.refresh() }
    setLoading(false)
  }

  // Check-out + Undo handlers moved into <ActiveSessionCard> — each card runs them
  // independently so the user can manage office and event sessions in parallel.

  async function handleAdminDelete(id: string, name: string) {
    if (!confirm(`ลบ Check-in ของ "${name}"?\nจะไม่สามารถกู้คืนได้`)) return
    const result = await runAction(() => adminDeleteCheckin(id))
    if (result.error) alert(result.error)
    else router.refresh()
  }

  async function handleAdminClearCheckout(id: string, name: string) {
    if (!confirm(`ล้าง Check-out ของ "${name}"?\nจะกลับเป็นสถานะ "กำลังทำงาน"`)) return
    const fd = new FormData()
    fd.set('checkin_id', id)
    fd.set('clear_checkout', 'true')
    const result = await runAction(() => adminEditCheckin(fd))
    if (result.error) alert(result.error)
    else router.refresh()
  }

  // ยกเลิกเช็คเอาต์ที่เพิ่งกด (ภายใน 5 นาที)
  const [undoingId, setUndoingId] = useState<string | null>(null)
  const [undoError, setUndoError] = useState('')
  async function handleUndoCheckout(id: string) {
    setUndoingId(id); setUndoError('')
    const result = await runAction(() => undoCheckout(id))
    if (result.error) setUndoError(result.error)
    else router.refresh()
    setUndoingId(null)
  }

  async function handleAdminCheckIn() {
    setAdminLoading(true); setAdminError(''); setAdminSuccess('')
    const fd = new FormData()
    fd.set('target_user_id', adminTargetUser)
    fd.set('check_type', adminCheckType)
    if (adminCheckType === 'onsite' && adminEventId) fd.set('event_id', adminEventId)
    if (adminCheckType === 'onsite') {
      adminDuties.forEach(code => fd.append('duties', code))
      if (adminProvince) fd.set('province', adminProvince)
      if (adminDistrict) fd.set('district', adminDistrict)
      fd.set('out_of_province', adminOutOfProvince ? 'true' : 'false')
    }
    fd.set('checkin_date', adminDate)
    fd.set('checkin_time', adminTime)
    if (adminCheckoutTime) {
      fd.set('checkout_time', adminCheckoutTime)
      fd.set('checkout_date', adminCheckoutDate || adminDate)
    }
    if (adminNote) fd.set('note', adminNote)
    const result = await runAction(() => adminCheckIn(fd))
    if (result.error) setAdminError(result.error)
    else {
      setAdminSuccess('สร้าง Check-in สำเร็จ!')
      setAdminTargetUser(''); setAdminDate(''); setAdminNote(''); setAdminCheckoutTime(''); setAdminCheckoutDate('')
      setAdminDuties([]); setAdminProvince(''); setAdminDistrict(''); setAdminOutOfProvince(false)
      router.refresh()
    }
    setAdminLoading(false)
  }

  async function handleSaveLocation(checkinId: string, province: string, district: string) {
    const result = await runAction(() => updateMyCheckinLocation(checkinId, province || null, district || null))
    if (result.error) { alert(result.error); return }
    setEditingLocation(null)
    router.refresh()
  }

  const formatTime = (dateStr: string) => new Date(dateStr).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr)
    return `${d.getDate()} ${d.toLocaleDateString('th-TH', { month: 'short' })} ${d.getFullYear() + 543}`
  }

  const timeStr = currentTime.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const dateStr = currentTime.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

  // Sticky banner trigger — derived once per render from the ticking clock so
  // the user can't miss a session that crossed midnight without checking out.
  const nowMs = currentTime.getTime()
  const undoable = undoableCheckouts(myHistory, activeTypes, nowMs)
  const firstStaleSession = myActiveCheckins.find(s => isForgottenSession(s.checked_in_at, nowMs))

  return (
    <div className="space-y-6 pb-24 md:pb-6 max-w-2xl mx-auto">

      {/* ══════════════ STICKY STALE-SESSION BANNER ══════════════ */}
      {firstStaleSession && (
        <div className="sticky top-0 z-30 -mx-4 md:mx-0 md:rounded-xl px-4 py-2.5 bg-amber-500 dark:bg-amber-600 text-white shadow-lg flex items-center gap-2 animate-in slide-in-from-top duration-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="text-xs font-semibold flex-1 truncate">
            มีรอบ &quot;{CHECK_TYPES.find(t => t.key === firstStaleSession.check_type)?.label}&quot; ค้างจากวันก่อน — ยังไม่ได้ Check-out
          </span>
          <button
            onClick={() => document.getElementById(`active-session-${firstStaleSession.id}`)
              ?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
            className="text-xs font-bold underline whitespace-nowrap shrink-0">
            ไป Checkout →
          </button>
        </div>
      )}

      {/* ══════════════ HERO CLOCK — compact, single-row layout ══════════════ */}
      <div className="relative overflow-hidden rounded-2xl bg-zinc-900 dark:bg-zinc-800/80 px-4 md:px-5 py-3.5 text-white">
        <div className="absolute -top-12 -right-12 w-32 h-32 rounded-full bg-gradient-to-br from-white/[0.06] to-transparent blur-2xl" />

        <div className="relative z-10 flex items-center gap-3">
          {/* Time + date stacked tightly on the left */}
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-1">
              <span className="text-3xl md:text-4xl font-bold tracking-tighter font-mono tabular-nums leading-none">
                {timeStr.slice(0, 5)}
              </span>
              <span className="text-base md:text-lg font-light text-zinc-400 tabular-nums leading-none">
                :{timeStr.slice(6)}
              </span>
              <span className="text-zinc-600 mx-1">·</span>
              <span className="text-[11px] md:text-xs text-zinc-400 truncate">{dateStr}</span>
            </div>
            {/* GPS inline on a slim second row */}
            <div className="mt-1.5 flex items-center gap-2 text-[11px]">
              {gpsLoading ? (
                <span className="flex items-center gap-1.5 text-zinc-400">
                  <span className="relative flex h-1.5 w-1.5"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-zinc-400 opacity-75" /><span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-zinc-400" /></span>
                  ค้นหาตำแหน่ง...
                </span>
              ) : gps ? (
                <span className="flex items-center gap-1.5 text-emerald-400">
                  <span className="relative flex h-1.5 w-1.5"><span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400" /></span>
                  GPS ±{Math.round(gps.accuracy)}m
                </span>
              ) : gpsError ? (
                <button onClick={requestGPS} className="flex items-center gap-1.5 text-amber-400 hover:text-amber-300 transition-colors">
                  <span className="relative flex h-1.5 w-1.5"><span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-400" /></span>
                  {gpsError} · ลองอีกครั้ง
                </button>
              ) : null}
            </div>
          </div>
          <Link href="/check-in/report"
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-sm transition-all duration-200 border border-white/10 shrink-0"
          >
            <History className="h-3.5 w-3.5" /> รายงาน
          </Link>
        </div>
      </div>

      {/* ══════════════ ACTIVE SESSIONS (1 per type allowed concurrently) ══════════════ */}
      {myActiveCheckins.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-zinc-500 uppercase tracking-wider">
              กำลังทำงาน ({myActiveCheckins.length})
            </p>
            {myActiveCheckins.length > 1 && (
              <span className="text-[10px] text-zinc-400">
                💡 หลายประเภทพร้อมกันได้ — checkout แยกของใคร ของมัน
              </span>
            )}
          </div>
          {myActiveCheckins.map(session => (
            <ActiveSessionCard
              key={session.id}
              session={session}
              cameraMode={cameraMode}
              onLightbox={setShowPhotoLightbox}
              onRefresh={() => router.refresh()}
              now={nowMs}
              sharedPhoto={lastCheckoutPhoto}
              onSharedPhotoCapture={setLastCheckoutPhoto}
              dutyNames={dutyNames}
              onEditLocation={() => setEditingLocation(session)}
            />
          ))}
        </div>
      )}

      {/* ══════════════ UNDO CHECK-OUT (5 นาทีหลังกด) ══════════════ */}
      {(undoable.length > 0 || undoError) && (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-4 py-3 space-y-2">
          {undoable.map(c => (
            <div key={c.id} className="flex items-center justify-between gap-3">
              <span className="text-xs text-zinc-600 dark:text-zinc-300 min-w-0 truncate">
                เช็คเอาต์{CHECK_TYPES.find(t => t.key === c.check_type)?.label} {formatTime(c.checked_out_at!)} แล้ว
              </span>
              <button type="button" onClick={() => handleUndoCheckout(c.id)} disabled={undoingId !== null}
                className="shrink-0 flex items-center gap-1.5 min-h-10 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 transition-colors">
                <Undo2 className="h-3.5 w-3.5" /> {undoingId === c.id ? 'กำลังยกเลิก...' : 'ยกเลิก Check-out'}
              </button>
            </div>
          ))}
          {undoError && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{undoError}</p>}
        </div>
      )}

      {/* ══════════════ COMPLETED ROUNDS — collapsible footer above form ══════════════ */}
      {myTodayCheckins.filter(c => c.checked_out_at).length > 0 && (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/40 dark:bg-zinc-900/40 px-4 py-2.5">
          <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-1.5">
            วันนี้เสร็จแล้ว ({myTodayCheckins.filter(c => c.checked_out_at).length})
          </p>
          <div className="space-y-1">
            {myTodayCheckins.filter(c => c.checked_out_at).map(c => (
              <div key={c.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs text-zinc-500">
                  <span>{CHECK_TYPES.find(t => t.key === c.check_type)?.emoji} {CHECK_TYPES.find(t => t.key === c.check_type)?.label}</span>
                  <span className="font-mono tabular-nums">{formatTime(c.checked_in_at)} — {formatTime(c.checked_out_at!)}</span>
                </div>
                {/* หน้าที่ + จังหวัด ของรอบ onsite ที่ปิดไปแล้ววันนี้ (ยังแก้จังหวัดได้) */}
                <CheckinTags record={c} dutyNames={dutyNames} onEditLocation={() => setEditingLocation(c)} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ══════════════ LEAVE REQUESTS ═══════════════
          Sits between the today-summary footer and the check-in form so
          users see "what's pending for me" alongside today's check-in flow. */}
      <LeaveSection
        myLeaves={myLeaves}
        pendingLeaves={pendingLeaves}
        isAdmin={isAdmin}
      />

      {/* ══════════════ CHECK-IN FORM ══════════════ */}
      {!allTypesActive ? (
        <div className="space-y-4">
          {/* Type Cards — compact (emoji + label). Description moves to title
              attribute to reduce visual noise; status pill anchors below the
              label. Selecting auto-opens the camera (saves a tap). */}
          <div className="grid grid-cols-3 gap-2.5">
            {CHECK_TYPES.map(type => {
              const selected = checkType === type.key
              const noEventToday = type.key === 'onsite' && todayEvents.length === 0
              const alreadyActive = activeTypes.has(type.key)
              const disabled = noEventToday || alreadyActive
              const tooltip = alreadyActive ? `${type.desc} — กำลังทำงานอยู่`
                : noEventToday ? `${type.desc} — ไม่มีงานวันนี้`
                : type.desc
              return (
                <button key={type.key} type="button" disabled={disabled}
                  onClick={() => selectType(type.key)}
                  title={tooltip}
                  className={`relative rounded-xl py-3 px-2 text-center transition-all duration-200 ${
                    disabled ? 'opacity-40 cursor-not-allowed bg-zinc-100 dark:bg-zinc-800/50' :
                    selected
                      ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 shadow-md scale-[1.02]'
                      : 'bg-white dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 hover:border-zinc-300 dark:hover:border-zinc-600'
                  }`}>
                  <span className="text-xl block leading-none">{type.emoji}</span>
                  <p className={`text-xs md:text-sm font-bold mt-1.5 ${selected ? '' : 'text-zinc-900 dark:text-zinc-100'}`}>{type.label}</p>
                  {alreadyActive && (
                    <p className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">● ทำงานอยู่</p>
                  )}
                </button>
              )
            })}
          </div>

          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900 p-5 space-y-4">
            {/* Event selector */}
            {checkType === 'onsite' && todayEvents.length > 0 && (
              <div className="space-y-3">
                <label className="text-sm font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                  <CalendarDays className="h-3.5 w-3.5 text-zinc-400" /> เลือกอีเวนต์วันนี้
                </label>
                <select value={eventId} onChange={e => setEventId(e.target.value)}
                  className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-zinc-50 dark:bg-zinc-800 text-sm focus:border-zinc-400 dark:focus:border-zinc-500 focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700 outline-none transition-all">
                  <option value="">— เลือกอีเวนต์ —</option>
                  {todayEvents.map(ev => (
                    <option key={ev.id} value={ev.id}>{ev.no_team ? '[ยังไม่จัดทีม] ' : ''}{ev.name}{ev.event_time ? ` · ${eventRange(ev)}` : ''} {ev.location ? `· ${ev.location}` : ''}</option>
                  ))}
                </select>
                {(() => {
                  const range = eventRange(todayEvents.find(e => e.id === eventId) ?? {})
                  return range ? (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">ค่าแรงหน้างานคิดตามวัน-เวลาของอีเวนต์นี้ ({range})</p>
                  ) : null
                })()}
                {/* Show assigned roles for selected event */}
                {eventId && (() => {
                  const selectedEv = todayEvents.find(e => e.id === eventId)
                  if (!selectedEv || !selectedEv.assigned_roles || selectedEv.assigned_roles.length === 0) return null
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 mt-1 rounded-xl bg-zinc-50/80 dark:bg-zinc-800/50 border border-zinc-200/80 dark:border-zinc-700/80 animate-in fade-in slide-in-from-top-2 duration-300 shadow-[inset_0_1px_2px_rgba(0,0,0,0.02)]">
                      <div className="flex items-center gap-2 text-zinc-700 dark:text-zinc-300">
                        <Users className="h-4 w-4 text-zinc-400 dark:text-zinc-500" />
                        <span className="text-sm font-bold tracking-wide">หน้าที่ของคุณ</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {selectedEv.assigned_roles.map((r, i) => (
                          <span key={i} className="inline-flex items-center px-2.5 py-1 rounded-md border text-xs font-bold tracking-wide shadow-sm"
                                style={{ backgroundColor: `${r.color}15`, borderColor: `${r.color}30`, color: r.color }}>
                            {r.label}
                          </span>
                        ))}
                      </div>
                    </div>
                  )
                })()}
              </div>
            )}

            {/* หน้าที่หน้างาน — ใช้คิดค่าสตาฟในโมดูลเงินเดือน (ติ๊กได้หลายอย่าง) */}
            {checkType === 'onsite' && (
              <div className="space-y-2">
                <label className="text-sm font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                  🧰 หน้าที่หน้างาน <span className="text-red-500 text-xs">(จำเป็น · เลือกได้หลายอย่าง)</span>
                </label>
                {duties.length === 0 ? (
                  <p className="flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/20 rounded-xl px-3 py-2.5 border border-amber-100 dark:border-amber-900/30">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" /> ยังไม่มีรายการหน้าที่หน้างานในระบบ — กรุณาติดต่อ Admin
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      {duties.map(d => {
                        const checked = effectiveDuties.includes(d.code)
                        return (
                          <button key={d.code} type="button" onClick={() => toggleDuty(d.code)}
                            className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-left text-xs font-semibold transition-all duration-200 active:scale-[0.98] ${
                              checked
                                ? 'border-zinc-900 dark:border-white bg-zinc-900 dark:bg-white text-white dark:text-zinc-900'
                                : 'border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-600'
                            }`}>
                            <span className={`h-4 w-4 rounded-[5px] border flex items-center justify-center shrink-0 text-[10px] leading-none ${
                              checked ? 'border-white/70 dark:border-zinc-900/70' : 'border-zinc-300 dark:border-zinc-600'
                            }`}>
                              {checked ? '✓' : ''}
                            </span>
                            <span className="truncate">{d.name_th}</span>
                          </button>
                        )
                      })}
                    </div>
                    {effectiveDuties.length === 0 && (
                      <p className="text-xs text-amber-600 dark:text-amber-400">
                        เลือกหน้าที่อย่างน้อย 1 อย่างก่อนเช็คอิน
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Photo Capture */}
            <div className="space-y-2">
              <label className="text-sm font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                <Camera className="h-3.5 w-3.5 text-zinc-400" /> ถ่ายรูป Check-in <span className="text-red-500 text-xs">(จำเป็น)</span>
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture={cameraMode}
                onChange={handlePhotoCapture}
                className="hidden"
              />
              {compressing ? (
                <div className="w-full flex flex-col items-center justify-center gap-2 py-8 px-4 rounded-xl border-2 border-dashed border-zinc-200 dark:border-zinc-700 bg-zinc-50/50 dark:bg-zinc-800/30">
                  <div className="h-6 w-6 border-2 border-zinc-300 border-t-zinc-600 dark:border-zinc-600 dark:border-t-zinc-300 rounded-full animate-spin" />
                  <span className="text-xs text-zinc-400">กำลังบีบอัดรูป...</span>
                </div>
              ) : photoPreview ? (
                <div className="space-y-2">
                  <div className="relative inline-block">
                    <img
                      src={photoPreview}
                      alt="Check-in photo preview"
                      className="w-full max-w-[240px] h-auto rounded-xl border border-zinc-200 dark:border-zinc-700 object-cover shadow-sm"
                    />
                    <button
                      type="button"
                      onClick={clearPhoto}
                      className="absolute -top-2 -right-2 h-7 w-7 rounded-full bg-red-500 text-white flex items-center justify-center shadow-md hover:bg-red-600 transition-colors active:scale-90"
                    >
                      <X className="h-4 w-4" />
                    </button>
                    {photoSize && (
                      <span className="absolute bottom-2 left-2 text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-black/50 text-white backdrop-blur-sm">
                        {photoSize}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 transition-colors py-1"
                  >
                    <Camera className="h-3.5 w-3.5" /> ถ่ายใหม่
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full flex items-center justify-center gap-2.5 py-5 px-4 rounded-xl border-2 border-dashed border-zinc-300 dark:border-zinc-600 text-zinc-500 hover:border-zinc-400 dark:hover:border-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 transition-all duration-200 bg-zinc-50/50 dark:bg-zinc-800/30 active:scale-[0.98]"
                  >
                    <Camera className="h-6 w-6" />
                    <span className="text-sm font-semibold">แตะเพื่อถ่ายรูป</span>
                  </button>
                  <div className="flex items-center justify-center">
                    <button
                      type="button"
                      onClick={switchCamera}
                      className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 transition-colors py-1"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      {cameraMode === 'user' ? 'กล้องหน้า' : 'กล้องหลัง'} — แตะเพื่อสลับ
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Note */}
            <div className="space-y-2">
              <label className="text-sm font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                💬 หมายเหตุ {checkType === 'remote' && <span className="text-red-500 text-xs">(จำเป็น)</span>}
              </label>
              <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
                placeholder={checkType === 'remote' ? 'ระบุว่าอยู่ที่ไหน ทำอะไร...' : 'เพิ่มหมายเหตุ (ไม่บังคับ)'}
                className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-zinc-50 dark:bg-zinc-800 text-sm focus:border-zinc-400 dark:focus:border-zinc-500 focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700 outline-none resize-none transition-all placeholder:text-zinc-300 dark:placeholder:text-zinc-600" />
              {/* One-tap shortcut for WFH: paste the most recent remote note. */}
              {checkType === 'remote' && lastRemoteNote && !note && (
                <button type="button" onClick={() => setNote(lastRemoteNote)}
                  className="flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 transition-colors py-0.5">
                  <Undo2 className="h-3 w-3" />
                  ใช้ note ครั้งก่อน: &quot;{lastRemoteNote.length > 40 ? lastRemoteNote.slice(0, 40) + '…' : lastRemoteNote}&quot;
                </button>
              )}
            </div>

            {/* Messages */}
            {error && (
              <div className="flex items-center gap-2.5 text-sm text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/20 rounded-xl px-4 py-3 border border-red-100 dark:border-red-900/30">
                <AlertCircle className="h-4 w-4 shrink-0" /> {error}
              </div>
            )}
            {success && (
              <div className="flex items-center gap-2.5 text-sm text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/20 rounded-xl px-4 py-3 border border-emerald-100 dark:border-emerald-900/30">
                <Sparkles className="h-4 w-4 shrink-0" /> {success}
              </div>
            )}

            {/* Check-in Button — text is dynamic per type so the user knows
                exactly what's about to be submitted. For onsite, includes the
                event name so a misclick on the wrong event is obvious before
                hitting Submit. */}
            <button onClick={handleCheckIn}
              disabled={loading || !photoBase64 || (checkType === 'onsite' && (!eventId || effectiveDuties.length === 0)) || (checkType === 'remote' && !note)}
              className="w-full flex items-center justify-center gap-2.5 py-4 px-4 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 font-bold text-base hover:bg-zinc-800 dark:hover:bg-zinc-100 transition-all duration-200 disabled:opacity-30 disabled:cursor-not-allowed shadow-lg shadow-zinc-900/20 dark:shadow-white/10 hover:shadow-xl hover:scale-[1.01] active:scale-[0.99]">
              <Fingerprint className="h-5 w-5" />
              {loading ? 'กำลังบันทึก...' : (() => {
                if (checkType === 'office') return 'เช็คอินเข้าออฟฟิศ'
                if (checkType === 'remote') return 'เช็คอิน WFH'
                const ev = todayEvents.find(e => e.id === eventId)
                return ev ? `เช็คอินไปหน้างาน · ${ev.name}` : 'เช็คอินไปหน้างาน'
              })()}
            </button>
          </div>
        </div>
      ) : (
        /* All 3 types are active — no more rounds available */
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20 px-5 py-6 text-center">
          <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
            ✓ ทุกประเภทกำลังทำงานอยู่
          </p>
          <p className="text-xs text-emerald-600/70 mt-1">
            กด "Check-out" จากการ์ดด้านบนก่อน ถึงจะเริ่มรอบใหม่ของประเภทนั้นได้
          </p>
        </div>
      )}

      {/* ══════════════ ADMIN: RETROACTIVE ══════════════ */}
      {isAdmin && (
        <div>
          <button onClick={() => setShowRetroactive(!showRetroactive)}
            className="flex items-center gap-2 text-sm font-medium text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors py-2">
            <ShieldCheck className="h-4 w-4" />
            <span>{showRetroactive ? '▼' : '▶'} สร้าง Check-in ย้อนหลัง</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-400">Admin</span>
          </button>

          {showRetroactive && (
            <div className="mt-2 rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50/50 dark:bg-zinc-800/30 p-5 space-y-4">
              <div className="flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/20 rounded-xl px-4 py-2.5 border border-amber-100 dark:border-amber-900/30">
                <AlertCircle className="h-4 w-4 shrink-0" /> สำหรับกรณีพนักงานลืม Check-in — จะบันทึก [Admin] ไว้
              </div>

              {/* Staff */}
              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-zinc-600 dark:text-zinc-400">เลือกพนักงาน <span className="text-red-500">*</span></label>
                <select value={adminTargetUser} onChange={e => setAdminTargetUser(e.target.value)}
                  className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-900 text-sm outline-none focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700">
                  <option value="">— เลือกพนักงาน —</option>
                  {staffList.map(s => <option key={s.id} value={s.id}>{s.nickname || s.full_name}</option>)}
                </select>
              </div>

              {/* Date + Time */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-sm font-semibold text-zinc-600 dark:text-zinc-400">วันที่เข้า <span className="text-red-500">*</span></label>
                  <input type="date" value={adminDate} onChange={e => {
                    const next = e.target.value
                    // งานข้ามคืนยังข้ามคืนต่อเมื่อเลื่อนวันเข้า
                    setAdminCheckoutDate(next && adminDate && adminCheckoutDate > adminDate ? shiftDay(next, 1) : '')
                    setAdminDate(next)
                  }}
                    className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-900 text-sm outline-none focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-semibold text-zinc-600 dark:text-zinc-400">เวลาเข้า <span className="text-red-500">*</span></label>
                  <input type="time" value={adminTime} onChange={e => setAdminTime(e.target.value)}
                    className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-900 text-sm outline-none focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-semibold text-zinc-600 dark:text-zinc-400">วันที่ออก <span className="text-[10px] text-zinc-400">(ข้ามคืนเลือกวันถัดไป)</span></label>
                  <input type="date" aria-label="วันที่ออก" value={adminCheckoutDate || adminDate} min={adminDate || undefined} onChange={e => setAdminCheckoutDate(e.target.value)}
                    className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-900 text-sm outline-none focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-semibold text-zinc-600 dark:text-zinc-400">เวลาออก <span className="text-[10px] text-zinc-400">(ไม่บังคับ)</span></label>
                  <input type="time" value={adminCheckoutTime} onChange={e => setAdminCheckoutTime(e.target.value)}
                    placeholder="--:--"
                    className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-900 text-sm outline-none focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700" />
                </div>
              </div>

              {/* Type */}
              <div className="flex gap-2">
                {CHECK_TYPES.map(type => (
                  <button key={type.key} onClick={() => {
                      setAdminCheckType(type.key)
                      if (type.key !== 'onsite') {
                        setAdminEventId(''); setAdminDuties([])
                        setAdminProvince(''); setAdminDistrict(''); setAdminOutOfProvince(false)
                      }
                    }}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                      adminCheckType === type.key
                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900'
                        : 'bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-500'
                    }`}>
                    {type.emoji} {type.label}
                  </button>
                ))}
              </div>

              {adminCheckType === 'onsite' && (
                <EventSelectCombobox events={allEvents} value={adminEventId} onChange={id => {
                  setAdminEventId(id)
                  // เติมวัน/เวลาจากตารางอีเวนต์ (ค่าแรงหน้างานคิดตามนี้) — แก้ต่อเองได้
                  const s = retroSchedule(allEvents.find(e => e.id === id))
                  if (s) {
                    setAdminDate(s.date)
                    setAdminTime(s.time)
                    setAdminCheckoutTime(s.outTime)
                    setAdminCheckoutDate(s.outDate)
                  }
                }} />
              )}

              {/* หน้าที่หน้างาน + จังหวัด/เขต + ต่างจังหวัด (เฉพาะ onsite) */}
              {adminCheckType === 'onsite' && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label className="text-sm font-semibold text-zinc-600 dark:text-zinc-400">
                      หน้าที่หน้างาน <span className="text-red-500">*</span>
                    </label>
                    {duties.length === 0 ? (
                      <p className="text-xs text-amber-600 dark:text-amber-400">ยังไม่มีรายการหน้าที่หน้างานในระบบ</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        {duties.map(d => {
                          const checked = adminDuties.includes(d.code)
                          return (
                            <button key={d.code} type="button"
                              onClick={() => setAdminDuties(prev => prev.includes(d.code) ? prev.filter(c => c !== d.code) : [...prev, d.code])}
                              className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-left text-xs font-semibold transition-all ${
                                checked
                                  ? 'border-zinc-900 dark:border-white bg-zinc-900 dark:bg-white text-white dark:text-zinc-900'
                                  : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300'
                              }`}>
                              <span className={`h-4 w-4 rounded-[5px] border flex items-center justify-center shrink-0 text-[10px] leading-none ${
                                checked ? 'border-white/70 dark:border-zinc-900/70' : 'border-zinc-300 dark:border-zinc-600'
                              }`}>
                                {checked ? '✓' : ''}
                              </span>
                              <span className="truncate">{d.name_th}</span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-sm font-semibold text-zinc-600 dark:text-zinc-400">จังหวัด</label>
                      <select value={adminProvince} onChange={e => setAdminProvince(e.target.value)}
                        className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-900 text-sm outline-none focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700">
                        <option value="">— ไม่ระบุ —</option>
                        {THAI_PROVINCES.map(p => <option key={p} value={p}>{p}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-sm font-semibold text-zinc-600 dark:text-zinc-400">เขต / อำเภอ</label>
                      <input type="text" value={adminDistrict} onChange={e => setAdminDistrict(e.target.value)}
                        placeholder="เช่น บางรัก"
                        className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-900 text-sm outline-none focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700 placeholder:text-zinc-300 dark:placeholder:text-zinc-600" />
                    </div>
                  </div>

                  <button type="button" onClick={() => setAdminOutOfProvince(v => !v)}
                    className={`w-full flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-semibold transition-all ${
                      adminOutOfProvince
                        ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
                        : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-500'
                    }`}>
                    <span className={`h-4 w-4 rounded-[5px] border flex items-center justify-center shrink-0 text-[10px] leading-none ${
                      adminOutOfProvince ? 'border-amber-500' : 'border-zinc-300 dark:border-zinc-600'
                    }`}>
                      {adminOutOfProvince ? '✓' : ''}
                    </span>
                    ต่างจังหวัด (คิดเบิ้ลต่างจังหวัด)
                  </button>
                </div>
              )}

              <textarea value={adminNote} onChange={e => setAdminNote(e.target.value)} rows={2}
                placeholder="เหตุผล เช่น พนักงานลืม check-in..."
                className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-900 text-sm outline-none resize-none focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700 placeholder:text-zinc-300 dark:placeholder:text-zinc-600" />

              {adminError && <div className="text-sm text-red-600 bg-red-50 dark:bg-red-950/20 rounded-xl px-4 py-3 border border-red-100 dark:border-red-900/30"><AlertCircle className="h-4 w-4 inline mr-1.5" />{adminError}</div>}
              {adminSuccess && <div className="text-sm text-emerald-600 bg-emerald-50 dark:bg-emerald-950/20 rounded-xl px-4 py-3 border border-emerald-100 dark:border-emerald-900/30"><Sparkles className="h-4 w-4 inline mr-1.5" />{adminSuccess}</div>}

              <button onClick={handleAdminCheckIn}
                disabled={adminLoading || !adminTargetUser || !adminDate || !adminTime || (adminCheckType === 'onsite' && adminDuties.length === 0)}
                className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-zinc-700 dark:bg-zinc-300 text-white dark:text-zinc-900 font-semibold hover:bg-zinc-600 dark:hover:bg-zinc-400 transition-all disabled:opacity-30 disabled:cursor-not-allowed">
                <UserPlus className="h-4.5 w-4.5" /> {adminLoading ? 'กำลังสร้าง...' : 'สร้าง Check-in'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* ══════════════ TODAY'S OVERVIEW (Admin) ══════════════ */}
      {isAdmin && todayCheckins.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 uppercase tracking-wider flex items-center gap-2">
              <Users className="h-4 w-4 text-zinc-400" /> เข้างานวันนี้
            </h2>
            <div className="flex items-center gap-1.5">
              {(['office', 'onsite', 'remote'] as const).map(t => {
                const count = todayCheckins.filter(c => c.check_type === t).length
                if (count === 0) return null
                const emoji = CHECK_TYPES.find(ct => ct.key === t)?.emoji
                return (
                  <span key={t} className="text-xs px-2 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-500 font-medium">
                    {emoji} {count}
                  </span>
                )
              })}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900 overflow-hidden divide-y divide-zinc-100 dark:divide-zinc-800">
            {todayCheckins.map(c => {
              const type = CHECK_TYPES.find(t => t.key === c.check_type)
              const staffName = (c.profiles as any)?.nickname || (c.profiles as any)?.full_name || '—'
              return (
                <div key={c.id} className="flex items-center gap-3 px-4 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors group">
                  {c.photo_url ? (
                    <button onClick={() => setShowPhotoLightbox(c.photo_url)}
                      className="h-8 w-8 rounded-full overflow-hidden shrink-0 border border-zinc-200 dark:border-zinc-700 hover:ring-2 hover:ring-zinc-300 transition-all">
                      <img src={appFileUrl(c.photo_url)} alt="" className="h-full w-full object-cover" />
                    </button>
                  ) : (
                    <span className="text-lg shrink-0">{type?.emoji || '🏢'}</span>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">{staffName}</p>
                    <p className="text-xs text-zinc-400 truncate">
                      {type?.label}{c.events && ` · ${(c.events as any).name}`}{c.note && ` · ${c.note}`}
                    </p>
                    {c.check_type === 'onsite' && (
                      <div className="mt-1">
                        <CheckinTags record={c} dutyNames={dutyNames} />
                      </div>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-mono font-semibold text-zinc-700 dark:text-zinc-300 tabular-nums">{formatTime(c.checked_in_at)}</p>
                    {c.checked_out_at
                      ? <div className="flex items-center justify-end gap-1.5">
                          {c.checkout_photo_url && (
                            <button onClick={() => setShowPhotoLightbox(c.checkout_photo_url)}
                              className="h-4 w-4 rounded-sm overflow-hidden border border-emerald-300 dark:border-emerald-700 hover:ring-1 hover:ring-emerald-400 transition-all shrink-0">
                              <img src={appFileUrl(c.checkout_photo_url)} alt="" className="h-full w-full object-cover" />
                            </button>
                          )}
                          <p className="text-[10px] text-emerald-500 font-medium">ออก {formatTime(c.checked_out_at)}</p>
                        </div>
                      : <p className="text-[10px] text-zinc-400">กำลังทำงาน</p>
                    }
                  </div>
                  {/* Admin actions */}
                  <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                    {c.checked_out_at && (
                      <button onClick={() => handleAdminClearCheckout(c.id, staffName)}
                        title="ล้าง Check-out"
                        className="p-1.5 rounded-lg text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors">
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button onClick={() => handleAdminDelete(c.id, staffName)}
                      title="ลบ Check-in"
                      className="p-1.5 rounded-lg text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ══════════════ MY RECENT HISTORY ══════════════ */}
      {myHistory.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 uppercase tracking-wider flex items-center gap-2">
            <Clock className="h-4 w-4 text-zinc-400" /> ประวัติล่าสุด
          </h2>
          <div className="rounded-2xl border border-zinc-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900 overflow-hidden divide-y divide-zinc-100 dark:divide-zinc-800">
            {myHistory.slice(0, 5).map(c => {
              const type = CHECK_TYPES.find(t => t.key === c.check_type)
              return (
                <div key={c.id} className="flex items-center justify-between px-4 py-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-base">{type?.emoji || '🏢'}</span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">{type?.label || c.check_type}</p>
                      {c.events && <p className="text-[11px] text-zinc-400 truncate max-w-[160px]">{(c.events as any).name}</p>}
                      {c.check_type === 'onsite' && (
                        <div className="mt-1">
                          <CheckinTags record={c} dutyNames={dutyNames} onEditLocation={() => setEditingLocation(c)} />
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-zinc-400">{formatDate(c.checked_in_at)}</p>
                    <p className="text-xs font-mono font-semibold text-zinc-700 dark:text-zinc-300 tabular-nums">
                      {formatTime(c.checked_in_at)}{c.checked_out_at && ` — ${formatTime(c.checked_out_at)}`}
                    </p>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {/* ══════════════ CHECKOUT REMINDER MODAL — scoped to one check_type ══════════════ */}
      {(() => {
        if (!reminderType) return null
        const sessions = myActiveCheckins.filter(c => c.check_type === reminderType)
        if (sessions.length === 0) return null
        const meta = CHECK_TYPES.find(t => t.key === reminderType)
        return (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
            onClick={() => setReminderType(null)}>
            <div className="relative w-full max-w-sm rounded-2xl bg-white dark:bg-zinc-900 shadow-2xl border border-zinc-200 dark:border-zinc-800 p-6 space-y-5 animate-in zoom-in-95 duration-200"
              onClick={e => e.stopPropagation()}>
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-full bg-amber-100 dark:bg-amber-950/40 flex items-center justify-center shrink-0">
                  <AlertCircle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                </div>
                <div className="flex-1 space-y-1">
                  <p className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                    ยังมีรอบ "{meta?.label}" ที่ค้างอยู่
                  </p>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    กรุณา Check-out รอบนี้ก่อน ถึงจะเริ่ม "{meta?.label}" รอบใหม่ได้
                    {reminderType !== 'onsite' && ' (ประเภทอื่นไม่ถูกบล็อก)'}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                {sessions.map(session => (
                  <div key={session.id}
                    className="flex items-center gap-3 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-800/40">
                    <span className="text-2xl shrink-0">{meta?.emoji}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-zinc-900 dark:text-zinc-100 truncate">
                        {meta?.label}
                      </p>
                      <p className="text-xs text-zinc-500 truncate">
                        เริ่ม {formatTime(session.checked_in_at)}
                        {session.events && ` · ${(session.events as { name: string }).name}`}
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        const id = session.id
                        setReminderType(null)
                        // Defer scroll so the modal unmounts first
                        setTimeout(() => {
                          document.getElementById(`active-session-${id}`)
                            ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                        }, 80)
                      }}
                      className="flex items-center gap-1 px-3 py-2 rounded-lg bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-xs font-semibold hover:bg-zinc-800 dark:hover:bg-zinc-100 transition-colors shrink-0 shadow-sm">
                      <LogOut className="h-3.5 w-3.5" /> Checkout
                    </button>
                  </div>
                ))}
              </div>

              <button onClick={() => setReminderType(null)}
                className="w-full py-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-sm font-semibold hover:bg-zinc-50 dark:hover:bg-zinc-700 transition-colors">
                ปิด
              </button>
            </div>
          </div>
        )
      })()}

      {/* ══════════════ แก้ไขจังหวัด/เขต (ของตัวเอง) ══════════════ */}
      {editingLocation && (
        <LocationEditModal
          record={editingLocation}
          onCancel={() => setEditingLocation(null)}
          onSave={(province, district) => handleSaveLocation(editingLocation.id, province, district)}
        />
      )}

      {/* ══════════════ PHOTO LIGHTBOX ══════════════ */}
      {showPhotoLightbox && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowPhotoLightbox(null)}>
          <div className="relative max-w-lg w-full" onClick={e => e.stopPropagation()}>
            <img src={appFileUrl(showPhotoLightbox)} alt="Check-in photo"
              className="w-full h-auto rounded-2xl shadow-2xl" />
            <button onClick={() => setShowPhotoLightbox(null)}
              className="absolute -top-3 -right-3 h-8 w-8 rounded-full bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white flex items-center justify-center shadow-lg hover:scale-105 transition-transform">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────
// <LocationEditModal> — พนักงานแก้จังหวัด/เขตของเช็คอิน onsite ตัวเอง
// (ระบบเดาจากพิกัดตอนเช็คอิน ซึ่งพลาดได้ถ้า GPS เพี้ยนหรืออยู่คาบเส้น)
// ─────────────────────────────────────────────────────────────────────

function LocationEditModal({
  record,
  onCancel,
  onSave,
}: {
  record: CheckinRecord
  onCancel: () => void
  onSave: (province: string, district: string) => Promise<void>
}) {
  const [province, setProvince] = useState(record.province || '')
  const [district, setDistrict] = useState(record.district || '')
  const [saving, setSaving] = useState(false)

  // ค่าที่ระบบเดามาอาจไม่ตรงชื่อจังหวัดมาตรฐาน — ใส่เป็นตัวเลือกแรกไว้ไม่ให้หายตอนบันทึก
  const provinceList: readonly string[] =
    record.province && !(THAI_PROVINCES as readonly string[]).includes(record.province)
      ? [record.province, ...THAI_PROVINCES]
      : THAI_PROVINCES

  const dateLabel = new Date(record.checked_in_at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })
  const timeLabel = new Date(record.checked_in_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => { if (!saving) onCancel() }}>
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl w-full max-w-sm"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-5 border-b border-zinc-100 dark:border-zinc-800">
          <div>
            <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">แก้ไขจังหวัด / เขต</h3>
            <p className="text-xs text-zinc-400 mt-0.5">{dateLabel} {timeLabel}</p>
          </div>
          <button onClick={onCancel} disabled={saving}
            className="h-8 w-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors disabled:opacity-40">
            <X className="h-4 w-4 text-zinc-500" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-zinc-500 uppercase tracking-wider">จังหวัด</label>
            <select value={province} onChange={e => setProvince(e.target.value)}
              className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-900 text-sm outline-none focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700">
              <option value="">— ไม่ระบุ —</option>
              {provinceList.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-zinc-500 uppercase tracking-wider">เขต / อำเภอ</label>
            <input type="text" value={district} onChange={e => setDistrict(e.target.value)}
              placeholder="เช่น บางรัก (ไม่บังคับ)"
              className="w-full px-4 py-3 border border-zinc-200 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-900 text-sm outline-none focus:ring-2 focus:ring-zinc-200 dark:focus:ring-zinc-700 placeholder:text-zinc-300 dark:placeholder:text-zinc-600" />
          </div>
          <p className="text-[10px] text-zinc-400">
            ระบบเดาจากตำแหน่งตอนเช็คอิน — ถ้าไม่ตรงแก้ได้ที่นี่ (แก้ได้เฉพาะเช็คอินของตัวเอง)
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 p-5 pt-0">
          <button onClick={onCancel} disabled={saving}
            className="h-10 px-4 rounded-lg border border-zinc-200 dark:border-zinc-700 text-sm text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors disabled:opacity-40">
            ยกเลิก
          </button>
          <button disabled={saving}
            onClick={async () => { setSaving(true); await onSave(province, district); setSaving(false) }}
            className="h-10 px-5 rounded-lg bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-sm font-semibold hover:bg-zinc-800 dark:hover:bg-zinc-100 disabled:opacity-40 transition-colors active:scale-[0.98]">
            {saving ? 'กำลังบันทึก...' : 'บันทึก'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────
// <ActiveSessionCard> — one card per un-checked-out session.
// Each card owns its checkout-photo state so multiple active sessions
// (e.g. office + onsite) can be managed independently.
// ─────────────────────────────────────────────────────────────────────

function ActiveSessionCard({
  session,
  cameraMode,
  onLightbox,
  onRefresh,
  now,
  sharedPhoto,
  onSharedPhotoCapture,
  dutyNames,
  onEditLocation,
}: {
  session: CheckinRecord
  cameraMode: 'user' | 'environment'
  onLightbox: (url: string) => void
  onRefresh: () => void
  // code → ชื่อไทยของหน้าที่หน้างาน (สำหรับป้ายบนการ์ด onsite)
  dutyNames: Record<string, string>
  onEditLocation: () => void
  // Bangkok-clock timestamp from the parent's ticking state — passed in so the
  // stale check stays a pure render (no `Date.now()` mid-render).
  now: number
  // Shared with sibling cards: when one card captures a checkout photo, the
  // others can offer a one-tap reuse instead of forcing another shot.
  sharedPhoto: string | null
  onSharedPhotoCapture: (photo: string) => void
}) {
  const [photoPreview, setPhotoPreview] = useState<string | null>(null)
  const [photoBase64, setPhotoBase64] = useState<string | null>(null)
  const [photoSize, setPhotoSize] = useState<string | null>(null)
  const [compressing, setCompressing] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)

  const formatTime = (dateStr: string) => new Date(dateStr).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })
  const typeMeta = CHECK_TYPES.find(t => t.key === session.check_type)

  async function handlePhotoCapture(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setCompressing(true)
    try {
      const compressed = await compressImage(file, 800, 0.7)
      setPhotoPreview(compressed)
      setPhotoBase64(compressed)
      onSharedPhotoCapture(compressed)
      const sizeKB = Math.round((compressed.length * 3) / 4 / 1024)
      setPhotoSize(sizeKB > 1024 ? `${(sizeKB / 1024).toFixed(1)} MB` : `${sizeKB} KB`)
    } catch {
      const reader = new FileReader()
      reader.onloadend = () => {
        const result = reader.result as string
        setPhotoPreview(result)
        setPhotoBase64(result)
        onSharedPhotoCapture(result)
        setPhotoSize(null)
      }
      reader.readAsDataURL(file)
    }
    setCompressing(false)
  }

  function reuseSharedPhoto() {
    if (!sharedPhoto) return
    setPhotoPreview(sharedPhoto)
    setPhotoBase64(sharedPhoto)
    const sizeKB = Math.round((sharedPhoto.length * 3) / 4 / 1024)
    setPhotoSize(sizeKB > 1024 ? `${(sizeKB / 1024).toFixed(1)} MB` : `${sizeKB} KB`)
  }

  function clearPhoto() {
    setPhotoPreview(null)
    setPhotoBase64(null)
    setPhotoSize(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  async function handleCheckOut() {
    if (!photoBase64) {
      setError('กรุณาถ่ายรูป Check-out ก่อน')
      return
    }
    // No confirm() — the photo already establishes intent, and the parent
    // shows an "ยกเลิก Check-out" row for 5 minutes after an accidental click.
    setLoading(true); setError('')
    const fd = new FormData()
    fd.set('checkin_id', session.id)
    fd.set('photo', photoBase64)
    const result = await runAction(() => checkOut(fd))
    if (result.error) { setError(result.error); setLoading(false); return }
    clearPhoto()
    setLoading(false)
    onRefresh()
  }

  async function handleQuickCheckout() {
    const checkinDate = new Date(session.checked_in_at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })
    if (!confirm(`Check-out ด่วนรอบนี้?\n\n· จะตัดเวลาเป็น 23:59 ของวันที่ ${checkinDate}\n· จะไม่มีรูป Check-out\n· จะไม่คิด OT จนกว่าแอดมินใส่เวลาออกจริง`)) return
    setLoading(true); setError('')
    const result = await runAction(() => quickCheckoutStale(session.id))
    if (result.error) { setError(result.error); setLoading(false); return }
    setLoading(false)
    onRefresh()
  }

  // Detect stale sessions — checked in before today (00:00 Bangkok). These are
  // typically overnight shifts that crossed midnight or forgotten check-ins.
  // `now` is threaded down from the parent's ticking clock so this stays pure
  // (React 19's purity rule rejects `Date.now()` during render).
  const isStale = isSessionStale(session.checked_in_at, now)
  // ข้ามเที่ยงคืนแต่ยังไม่ถึง 06:00 = ยังทำงานอยู่ ไม่ใช่ลืม
  const isForgotten = isForgottenSession(session.checked_in_at, now)
  const daysAgo = isStale
    ? Math.max(1, Math.floor((now - new Date(session.checked_in_at).getTime()) / (24 * 60 * 60 * 1000)))
    : 0

  // Tone the card differently per type
  const accent = session.check_type === 'office'
    ? 'border-sky-200 dark:border-sky-900/50 from-sky-50/60 dark:from-sky-950/20'
    : session.check_type === 'onsite'
      ? 'border-amber-200 dark:border-amber-900/50 from-amber-50/60 dark:from-amber-950/20'
      : 'border-violet-200 dark:border-violet-900/50 from-violet-50/60 dark:from-violet-950/20'

  return (
    <div id={`active-session-${session.id}`} className={`relative overflow-hidden rounded-2xl border bg-gradient-to-br to-white dark:to-zinc-900 p-5 space-y-4 ${accent} ${isForgotten ? 'ring-2 ring-amber-300 dark:ring-amber-700' : ''}`}>
      {isStale && !isForgotten && (
        <p className="px-3 py-2 rounded-lg bg-white/70 dark:bg-zinc-800/60 text-xs font-semibold text-zinc-700 dark:text-zinc-200">
          กำลังทำงานข้ามคืน — กด Check-out ปกติเมื่อเลิกงาน ระบบนับเวลาต่อเนื่องให้
        </p>
      )}
      {/* Stale warning banner — ลืมเช็คเอาต์ (เลย 06:00 ของวันถัดไป) */}
      {isForgotten && (
        <div className="flex items-center gap-2 px-3 py-2 -mx-2 -mt-2 mb-1 rounded-lg bg-amber-100 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-300 text-xs font-semibold">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>
            ⚠ ค้างจาก{daysAgo === 1 ? 'เมื่อวาน' : `${daysAgo} วันที่แล้ว`} — กรุณา Check-out รอบนี้ก่อนเริ่มรอบใหม่
          </span>
        </div>
      )}

      <div className="relative flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-xl bg-white dark:bg-zinc-800 flex items-center justify-center text-2xl shadow-sm">
            {typeMeta?.emoji}
          </div>
          <div>
            <p className="font-bold text-base text-zinc-900 dark:text-zinc-100">{typeMeta?.label}</p>
            <p className="text-xs text-zinc-500">
              {isStale
                ? `${new Date(session.checked_in_at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })} ${formatTime(session.checked_in_at)}`
                : `เริ่ม ${formatTime(session.checked_in_at)}`}
              {session.events && ` · ${(session.events as { name: string }).name}`}
            </p>
          </div>
        </div>
        {session.photo_url && (
          <button onClick={() => onLightbox(session.photo_url!)}
            className="block rounded-lg overflow-hidden border border-white/60 dark:border-zinc-700/60 hover:shadow-md transition-shadow shrink-0">
            <img src={appFileUrl(session.photo_url)} alt="Check-in photo" className="h-12 w-12 object-cover" />
          </button>
        )}
      </div>

      {/* หน้าที่หน้างาน + จังหวัด (แก้ได้) — เฉพาะ onsite */}
      <CheckinTags record={session} dutyNames={dutyNames} onEditLocation={onEditLocation} />

      {session.note && (
        <div className="text-sm text-zinc-600 dark:text-zinc-300 bg-white/60 dark:bg-zinc-800/40 rounded-xl px-4 py-2.5">
          💬 {session.note}
        </div>
      )}

      {/* Checkout photo capture */}
      <div className="space-y-2">
        <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
          <Camera className="h-3.5 w-3.5 text-zinc-400" /> ถ่ายรูป Check-out <span className="text-red-500 text-[10px]">(จำเป็น)</span>
        </label>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture={cameraMode}
          onChange={handlePhotoCapture}
          className="hidden"
        />
        {compressing ? (
          <div className="w-full flex items-center justify-center gap-2 py-4 px-4 rounded-xl border-2 border-dashed border-zinc-200 dark:border-zinc-700 bg-zinc-50/50 dark:bg-zinc-800/30">
            <div className="h-5 w-5 border-2 border-zinc-300 border-t-zinc-600 rounded-full animate-spin" />
            <span className="text-xs text-zinc-400">กำลังบีบอัดรูป...</span>
          </div>
        ) : photoPreview ? (
          <div className="space-y-2">
            <div className="relative inline-block">
              <img src={photoPreview} alt="Check-out preview" className="w-full max-w-50 h-auto rounded-xl border border-zinc-200 dark:border-zinc-700 object-cover shadow-sm" />
              <button type="button" onClick={clearPhoto}
                className="absolute -top-2 -right-2 h-6 w-6 rounded-full bg-red-500 text-white flex items-center justify-center shadow-md hover:bg-red-600 active:scale-90">
                <X className="h-3.5 w-3.5" />
              </button>
              {photoSize && (
                <span className="absolute bottom-2 left-2 text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-black/50 text-white backdrop-blur-sm">
                  {photoSize}
                </span>
              )}
            </div>
            <button type="button" onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-600 transition-colors py-1">
              <Camera className="h-3.5 w-3.5" /> ถ่ายใหม่
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <button type="button" onClick={() => fileInputRef.current?.click()}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl border-2 border-dashed border-zinc-300 dark:border-zinc-600 text-zinc-500 hover:border-zinc-400 hover:text-zinc-700 transition-all bg-white/40 dark:bg-zinc-800/30 active:scale-[0.98]">
              <Camera className="h-5 w-5" />
              <span className="text-sm font-semibold">แตะเพื่อถ่ายรูป</span>
            </button>
            {/* Reuse the photo a sibling card just captured — typically the
                user is closing several rounds in the same place at once. */}
            {sharedPhoto && (
              <button type="button" onClick={reuseSharedPhoto}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 bg-white/60 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700 rounded-lg transition-colors">
                <ImageIcon className="h-3.5 w-3.5" /> ใช้รูปเดียวกับรอบก่อนหน้า
              </button>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/20 rounded-lg px-3 py-2 border border-red-100 dark:border-red-900/30">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" /> {error}
        </div>
      )}

      <div className="flex items-center gap-2">
        <button onClick={handleCheckOut} disabled={loading || !photoBase64}
          className="flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-semibold hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-all duration-200 disabled:opacity-30 disabled:cursor-not-allowed shadow-sm">
          <LogOut className="h-4 w-4" />
          {loading ? 'กำลัง Check-out...' : `Check-out จาก${typeMeta?.label}`}
        </button>
      </div>

      {/* Quick Check-out — เฉพาะ session ค้างจากวันก่อน. ตัดที่ 23:59 ของวันนั้น
          โดยไม่ต้องใส่รูป — ใช้กรณีลืม checkout จริงๆ ที่รูปย้อนหลังไม่ใช่ proof */}
      {isForgotten && (
        <button onClick={handleQuickCheckout} disabled={loading}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/50 transition-colors disabled:opacity-50">
          <AlertCircle className="h-3.5 w-3.5" />
          Check-out ด่วน — ตัดเวลา 23:59 ของวันนั้น (ไม่ใส่รูป)
        </button>
      )}
    </div>
  )
}
