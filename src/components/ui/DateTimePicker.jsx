import { useEffect, useRef, useState } from 'react'

const DAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December']

function daysInMonth(year, month) {
  return new Date(year, month + 1, 0).getDate()
}

function firstDayOfMonth(year, month) {
  return new Date(year, month, 1).getDay()
}

/** Parse an ISO-like string "YYYY-MM-DDTHH:MM" into parts, or return null */
function parseValue(val) {
  if (!val) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(val)
  if (!m) return null
  return {
    year: parseInt(m[1], 10),
    month: parseInt(m[2], 10) - 1, // 0-based
    day: parseInt(m[3], 10),
    hour: parseInt(m[4], 10),
    minute: parseInt(m[5], 10),
  }
}

function formatValue({ year, month, day, hour, minute }) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${year}-${pad(month + 1)}-${pad(day)}T${pad(hour)}:${pad(minute)}`
}

function formatDisplay({ year, month, day, hour, minute }) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(day)} ${MONTHS[month].slice(0, 3)} ${year}  ${pad(hour)}:${pad(minute)}`
}

export default function DateTimePicker({ value, onChange, placeholder = 'Pick date & time…' }) {
  const parsed = parseValue(value)
  const now = new Date()

  const [open, setOpen] = useState(false)
  const [viewYear, setViewYear] = useState(parsed?.year ?? now.getFullYear())
  const [viewMonth, setViewMonth] = useState(parsed?.month ?? now.getMonth())
  const [hour, setHour] = useState(parsed?.hour ?? 0)
  const [minute, setMinute] = useState(parsed?.minute ?? 0)
  const [selectedDay, setSelectedDay] = useState(parsed ? { year: parsed.year, month: parsed.month, day: parsed.day } : null)

  const containerRef = useRef(null)

  // Sync internal state when value prop changes externally
  useEffect(() => {
    const p = parseValue(value)
    if (p) {
      setViewYear(p.year)
      setViewMonth(p.month)
      setHour(p.hour)
      setMinute(p.minute)
      setSelectedDay({ year: p.year, month: p.month, day: p.day })
    } else {
      setSelectedDay(null)
    }
  }, [value])

  // Close on outside click
  useEffect(() => {
    if (!open) return
    const handler = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  function prevMonth() {
    if (viewMonth === 0) { setViewMonth(11); setViewYear((y) => y - 1) }
    else setViewMonth((m) => m - 1)
  }
  function nextMonth() {
    if (viewMonth === 11) { setViewMonth(0); setViewYear((y) => y + 1) }
    else setViewMonth((m) => m + 1)
  }

  function selectDay(day) {
    const sel = { year: viewYear, month: viewMonth, day }
    setSelectedDay(sel)
    onChange(formatValue({ ...sel, hour, minute }))
  }

  function applyTime(h, m) {
    if (!selectedDay) return
    onChange(formatValue({ ...selectedDay, hour: h, minute: m }))
  }

  function handleHourChange(e) {
    const h = Math.max(0, Math.min(23, parseInt(e.target.value, 10) || 0))
    setHour(h)
    applyTime(h, minute)
  }

  function handleMinuteChange(e) {
    const m = Math.max(0, Math.min(59, parseInt(e.target.value, 10) || 0))
    setMinute(m)
    applyTime(hour, m)
  }

  function clearValue() {
    setSelectedDay(null)
    onChange('')
  }

  const totalDays = daysInMonth(viewYear, viewMonth)
  const firstDay = firstDayOfMonth(viewYear, viewMonth)
  // Build calendar grid cells: leading blanks + days
  const cells = []
  for (let i = 0; i < firstDay; i++) cells.push(null)
  for (let d = 1; d <= totalDays; d++) cells.push(d)

  const isSelected = (d) =>
    selectedDay &&
    selectedDay.year === viewYear &&
    selectedDay.month === viewMonth &&
    selectedDay.day === d

  const isToday = (d) => {
    const t = new Date()
    return t.getFullYear() === viewYear && t.getMonth() === viewMonth && t.getDate() === d
  }

  const pad = (n) => String(n).padStart(2, '0')

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0">
      {/* Trigger button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`w-full h-[26px] flex items-center justify-between px-2 text-xs border transition-colors bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 hover:border-gray-400 dark:hover:border-slate-500 ${value ? 'text-gray-800 dark:text-slate-200' : 'text-gray-400 dark:text-slate-500'}`}
      >
        <span className="truncate font-mono">{value ? formatDisplay(parseValue(value)) : placeholder}</span>
        {/* Calendar icon */}
        <svg className="w-3.5 h-3.5 flex-shrink-0 ml-1 text-gray-400 dark:text-slate-500" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      </button>

      {/* Dropdown panel */}
      {open && (
        <div className="absolute left-0 top-full mt-1 z-50 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-[0_8px_32px_-4px_rgba(0,0,0,0.22),0_2px_10px_-2px_rgba(0,0,0,0.14)] w-[260px]">
          {/* Month navigation */}
          <div className="flex items-center justify-between px-3 py-2 border-b border-gray-100 dark:border-slate-700">
            <button type="button" onClick={prevMonth} className="p-0.5 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white transition-colors" aria-label="Previous month">
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
            </button>
            <span className="text-xs font-semibold text-gray-700 dark:text-slate-200 select-none">
              {MONTHS[viewMonth]} {viewYear}
            </span>
            <button type="button" onClick={nextMonth} className="p-0.5 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white transition-colors" aria-label="Next month">
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>

          {/* Day-of-week headers */}
          <div className="grid grid-cols-7 px-2 pt-2">
            {DAYS.map((d) => (
              <div key={d} className="text-center text-[10px] font-semibold text-gray-400 dark:text-slate-500 pb-1 select-none">{d}</div>
            ))}
          </div>

          {/* Calendar grid */}
          <div className="grid grid-cols-7 px-2 pb-2">
            {cells.map((day, i) => day === null ? (
              <div key={`blank-${i}`} />
            ) : (
              <button
                key={day}
                type="button"
                onClick={() => selectDay(day)}
                className={`h-[28px] w-full text-xs transition-colors rounded-sm
                  ${isSelected(day)
                    ? 'bg-blue-600 text-white font-semibold'
                    : isToday(day)
                      ? 'text-blue-600 dark:text-blue-400 font-semibold hover:bg-gray-100 dark:hover:bg-slate-800'
                      : 'text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800'
                  }`}
              >
                {day}
              </button>
            ))}
          </div>

          {/* Time inputs */}
          <div className="flex items-center gap-1.5 px-3 py-2 border-t border-gray-100 dark:border-slate-700">
            <span className="text-[10px] text-gray-400 dark:text-slate-500 font-mono select-none">Time</span>
            <input
              type="number" min={0} max={23} value={pad(hour)}
              onChange={handleHourChange}
              className="w-[40px] h-[24px] text-center text-xs font-mono bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            <span className="text-xs text-gray-400 dark:text-slate-500 font-mono select-none">:</span>
            <input
              type="number" min={0} max={59} value={pad(minute)}
              onChange={handleMinuteChange}
              className="w-[40px] h-[24px] text-center text-xs font-mono bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            {value && (
              <button type="button" onClick={clearValue} className="ml-auto text-[10px] font-mono text-gray-400 dark:text-slate-500 hover:text-rose-500 transition-colors">clear</button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
