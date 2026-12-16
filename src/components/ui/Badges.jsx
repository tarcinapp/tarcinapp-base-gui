/** Visibility badge */
export function VisibilityBadge({ value, size = 'md' }) {
  const iconSm = 'w-2 h-2 mr-1 flex-shrink-0'
  const iconMd = 'w-3 h-3 mr-1.5 flex-shrink-0'
  const ic = size === 'sm' ? iconSm : iconMd
  const config = {
  public: {
   cls: 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
   icon: (
   <svg className={ic} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 6l3 3 5-5" />
   </svg>
   ),
  },
  protected: {
   cls: 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
   icon: (
   <svg className={ic} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 2L2 4v3c0 2 2 3.5 4 4 2-.5 4-2 4-4V4L6 2z" />
   </svg>
   ),
  },
  private: {
   cls: 'bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-slate-400 border-gray-200 dark:border-slate-700',
   icon: (
   <svg className={ic} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="5.5" width="8" height="5.5" rx="1" />
    <path d="M4 5.5V3.5a2 2 0 0 1 4 0v2" />
   </svg>
   ),
  },
  }
  const { cls, icon } = config[value] ?? {
  cls: 'bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-slate-400 border-gray-200 dark:border-slate-700',
  icon: null,
  }
  const sizecls = size === 'sm' ? 'px-1 py-px text-[9px]' : 'px-2 py-0.5 text-[11px]'
  return (
  <span className={`inline-flex items-center font-semibold border rounded-md ${sizecls} ${cls}`}>
  {icon}
  {value ?? '—'}
  </span>
  )
}

/** Generic kind / tag badge */
export function KindBadge({ value }) {
 return (
 <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
 {value ?? '—'}
 </span>
 )
}

/** Datetime cell formatter */
export function DateCell({ value }) {
 if (!value) return <span className="text-gray-300 dark:text-slate-600">—</span>
 const d = new Date(value)
 return (
 <span className="font-mono text-xs text-gray-500 dark:text-slate-400">
 {d.toLocaleDateString()} {d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
 </span>
 )
}
