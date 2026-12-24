import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ConfirmDialog from './ConfirmDialog'
import { VisibilityBadge } from './Badges'
import ItemEditModal from './ItemEditModal'
import { useRecordPopupTitle } from './popupTitle'
import { useApiClient } from '../../services/apiClient'
import { isResolvableValue, parseTappUri } from '../../utils/oasParser'
import { TappRefCell, TappRefChips, RelatedIdChip, ChipFieldsList, SAME_KIND_REF_FIELDS, getTappRefUris, getRelatedIdMetadata, loadRefObjects, collectChipFields, computeRowStatus, STATUS_SHADOW_COLOR } from './RecordRefChip'
import VisualFilterBuilder from './VisualFilterBuilder'
import VisualWhereFilterBuilder from './VisualWhereFilterBuilder'
import DateTimePicker from './DateTimePicker'
import { buildBlockFromKeys, appendBlock, makeSet } from '../../utils/filterExpr'
import { buildWhereBlockFromClauses, appendWhereBlock, WHERE_OPERATOR_OPTIONS } from '../../utils/whereFilterExpr'

// ─── User avatar helpers ───────────────────────────────────────────────────

const AVATAR_COLORS = [
  '#f87171', // red-400
  '#fb923c', // orange-400
  '#facc15', // yellow-400
  '#4ade80', // green-400
  '#34d399', // emerald-400
  '#22d3ee', // cyan-400
  '#60a5fa', // blue-400
  '#818cf8', // indigo-400
  '#a78bfa', // violet-400
  '#e879f9', // fuchsia-400
  '#f472b6', // pink-400
  '#94a3b8', // slate-400
]

/** Deterministic color from a string key */
function avatarColor(str) {
  if (!str) return AVATAR_COLORS[0]
  let h = 0
  for (let i = 0; i < str.length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length]
}

/** Derive display initial from a user ID or name string */
function avatarInitial(str) {
  if (!str) return '?'
  // If it looks like a UUID/opaque ID, use first char uppercase
  return str.charAt(0).toUpperCase()
}

/** Single user avatar circle — tooltip via portal so overflow:hidden never clips it */
function UserAvatar({ userId, size = 26, forceTooltip = false }) {
  const [tipPos, setTipPos] = useState(null)
  const ref = useRef(null)
  if (!userId) return null
  const bg = avatarColor(userId)
  const showTip = !!tipPos || forceTooltip

  function handleEnter() {
    if (ref.current) {
      const r = ref.current.getBoundingClientRect()
      setTipPos({ x: r.left + r.width / 2, y: r.top - 6 })
    }
  }
  function handleLeave() { setTipPos(null) }

  return (
    <span
      ref={ref}
      style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
    >
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: size,
          height: size,
          borderRadius: '50%',
          background: bg,
          border: '2px solid var(--chip-sep)',
          boxShadow: '0 1px 4px rgba(0,0,0,0.18)',
          fontSize: 11,
          fontWeight: 700,
          color: '#1e293b',
          flexShrink: 0,
          userSelect: 'none',
          lineHeight: 1,
          cursor: 'default',
        }}
      >
        {avatarInitial(userId)}
      </span>
      {showTip && tipPos && createPortal(
        <span style={{
          position: 'fixed',
          top: tipPos.y - 28,
          left: tipPos.x,
          transform: 'translateX(-50%)',
          whiteSpace: 'nowrap',
          background: '#1e293b',
          color: '#f8fafc',
          fontSize: 11,
          fontWeight: 500,
          padding: '3px 8px',
          borderRadius: 4,
          boxShadow: '0 2px 8px rgba(0,0,0,0.28)',
          pointerEvents: 'none',
          zIndex: 99999,
        }}>
          {userId}
        </span>,
        document.body
      )}
    </span>
  )
}

/** Stacked user avatar pile (coins style) */
function UserAvatarStack({ userIds, size = 26, overlap = 10 }) {
  const [hoveredIdx, setHoveredIdx] = useState(null)
  if (!Array.isArray(userIds) || userIds.length === 0) return null
  const MAX_SHOWN = 5
  const shown = userIds.slice(0, MAX_SHOWN)
  const extra = userIds.length - shown.length
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', position: 'relative', height: size }}>
      {shown.map((uid, i) => (
        <span
          key={`${uid}-${i}`}
          onMouseEnter={() => setHoveredIdx(i)}
          onMouseLeave={() => setHoveredIdx(null)}
          style={{
            position: 'relative',
            marginLeft: i === 0 ? 0 : -overlap,
            zIndex: hoveredIdx === i ? shown.length + 1 : shown.length - i,
            transition: 'z-index 0s',
          }}
        >
          <UserAvatar userId={uid} size={size} forceTooltip={hoveredIdx === i} />
        </span>
      ))}
      {extra > 0 && (
        <span
          style={{
            position: 'relative',
            marginLeft: -overlap,
            zIndex: hoveredIdx === null ? 0 : 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: size,
            height: size,
            borderRadius: '50%',
            background: '#e2e8f0',
            border: '2px solid var(--chip-sep)',
            boxShadow: '0 1px 4px rgba(0,0,0,0.18)',
            fontSize: 10,
            fontWeight: 700,
            color: '#475569',
            flexShrink: 0,
          }}
        >
          +{extra}
        </span>
      )}
    </span>
  )
}

const USER_SINGLE_FIELDS = new Set(['_createdBy', '_lastUpdatedBy'])
const USER_ARRAY_FIELDS  = new Set(['_ownerUsers', '_viewerUsers'])

// ─── Traversal toolbar helpers (mirror of ResourcePage) ───────────────────

const TR_ARRAY_MANAGED_FIELDS = new Set(['_ownerUsers', '_ownerGroups', '_viewerUsers', '_viewerGroups'])
const TR_DATETIME_MANAGED_FIELDS = new Set(['_createdDateTime', '_lastUpdatedDateTime', '_validFromDateTime', '_validUntilDateTime'])
const TR_NUMBER_MANAGED_FIELDS = new Set(['_version', '_ownerUsersCount', '_ownerGroupsCount', '_viewerUsersCount', '_viewerGroupsCount', '_parentsCount'])
const TR_ENUM_MANAGED_FIELDS = { '_visibility': ['public', 'protected', 'private'] }

function trGetFieldType(field, itemSchemaProps) {
  if (TR_DATETIME_MANAGED_FIELDS.has(field)) return 'datetime'
  if (TR_ARRAY_MANAGED_FIELDS.has(field)) return 'array'
  if (field in TR_ENUM_MANAGED_FIELDS) return 'enum'
  if (TR_NUMBER_MANAGED_FIELDS.has(field)) return 'number'
  const oasType = itemSchemaProps?.[field]?.type
  if (oasType === 'number' || oasType === 'integer') return 'number'
  return 'string'
}

function trMakeEmptyWhereClause(field = '', itemSchemaProps) {
  const type = trGetFieldType(field, itemSchemaProps)
  return {
    id: `twf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    field,
    op: type === 'array' ? 'inq' : type === 'datetime' ? 'between' : 'eq',
    value: '',
    value2: '',
  }
}

const TR_WHERE_OP_SECOND_VALUE = new Set(
  WHERE_OPERATOR_OPTIONS.filter((o) => o.needsSecondValue).map((o) => o.value)
)

function trBuildFilterOrderParams(qs, sortOrder) {
  if (!sortOrder.length) return
  if (sortOrder.length === 1) {
    qs.set('filter[order]', `${sortOrder[0].field} ${sortOrder[0].dir}`)
  } else {
    sortOrder.forEach(({ field, dir }, i) => {
      qs.set(`filter[order][${i}]`, `${field} ${dir}`)
    })
  }
}

// ─── Color swatch helpers ──────────────────────────────────────────────────

const COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

function isColorValue(v) {
  return typeof v === 'string' && COLOR_RE.test(v.trim())
}

function ColorSwatch({ color }) {
  const [tipPos, setTipPos] = useState(null)
  const ref = useRef(null)
  return (
    <span
      ref={ref}
      style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}
      onMouseEnter={() => {
        if (ref.current) {
          const r = ref.current.getBoundingClientRect()
          setTipPos({ x: r.left + r.width / 2, y: r.top - 6 })
        }
      }}
      onMouseLeave={() => setTipPos(null)}
    >
      <span
        style={{
          display: 'inline-block',
          width: 18,
          height: 18,
          borderRadius: 4,
          background: color,
          border: '2px solid var(--chip-sep)',
          boxShadow: '0 1px 4px rgba(0,0,0,0.18)',
          flexShrink: 0,
          cursor: 'default',
        }}
      />
      {tipPos && createPortal(
        <span style={{
          position: 'fixed',
          top: tipPos.y - 28,
          left: tipPos.x,
          transform: 'translateX(-50%)',
          whiteSpace: 'nowrap',
          background: '#1e293b',
          color: '#f8fafc',
          fontSize: 11,
          fontWeight: 500,
          padding: '3px 8px',
          borderRadius: 4,
          boxShadow: '0 2px 8px rgba(0,0,0,0.28)',
          pointerEvents: 'none',
          zIndex: 9999,
        }}>
          {color}
        </span>,
        document.body
      )}
    </span>
  )
}

function ColorSwatchStack({ colors }) {
  const [hoveredIdx, setHoveredIdx] = useState(null)
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', position: 'relative' }}>
      {colors.map((c, i) => (
        <span
          key={i}
          onMouseEnter={() => setHoveredIdx(i)}
          onMouseLeave={() => setHoveredIdx(null)}
          style={{
            position: 'relative',
            marginLeft: i === 0 ? 0 : -8,
            zIndex: hoveredIdx === i ? colors.length + 1 : colors.length - i,
          }}
        >
          <ColorSwatch color={c} />
        </span>
      ))}
    </span>
  )
}

// ─── Managed fields registry ───────────────────────────────────────────────
const MANAGED_FIELDS_META = {
 _id: { label: 'ID', desc: 'Unique identifier of the record.', type: 'string' },
 _kind: { label: 'Kind', desc: 'Kind of the record. Immutable after creation. Used to segregate objects in the same collection.', type: 'string' },
 _name: { label: 'Name', desc: 'Name of the record. Mandatory field.', type: 'string' },
 _slug: { label: 'Slug', desc: 'Auto-filled slug derived from the name field on create or update.', type: 'string' },
 _visibility: { label: 'Visibility', desc: 'Record visibility level: private, protected, or public. Gateway enforces query behavior based on this.', type: 'string' },
 _version: { label: 'Version', desc: 'Auto-incremented on each update and replace. Read-only for callers.', type: 'number' },
 _entityId: { label: 'Entity ID', desc: 'ID of the related entity. Used in list-entity-relation and entity-reaction models.', type: 'string' },
 _listId: { label: 'List ID', desc: 'ID of the related list. Used in list-entity-relation and list-reaction models.', type: 'string' },
 _fromMetadata: { label: 'From Metadata', desc: 'Metadata of the source list, populated when querying list-entity-relation models.', type: 'object' },
 _toMetadata: { label: 'To Metadata', desc: 'Metadata of the target entity, populated when querying list-entity-relation models.', type: 'object' },
 _relationMetadata: { label: 'Relation Metadata', desc: 'Join-table metadata populated only on through-query endpoints (never on direct endpoints).', type: 'object' },
 _ownerUsers: { label: 'Owner Users', desc: 'Array of user IDs who own this record.', type: 'array' },
 _ownerGroups: { label: 'Owner Groups', desc: 'Array of group names who own this record.', type: 'array' },
 _ownerUsersCount: { label: 'Owner Users Count', desc: 'Number of items in the ownerUsers array. Useful for querying records with no owners.', type: 'number' },
 _ownerGroupsCount: { label: 'Owner Groups Count', desc: 'Number of items in the ownerGroups array. Useful for querying records with no owners.', type: 'number' },
 _viewerUsers: { label: 'Viewer Users', desc: 'Array of user IDs who can view this record.', type: 'array' },
 _viewerGroups: { label: 'Viewer Groups', desc: 'Array of group names who can view this record.', type: 'array' },
 _viewerUsersCount: { label: 'Viewer Users Count', desc: 'Number of items in the viewerUsers array. Useful for querying records with no viewers.', type: 'number' },
 _viewerGroupsCount: { label: 'Viewer Groups Count', desc: 'Number of items in the viewerGroups array. Useful for querying records with no viewers.', type: 'number' },
 _parentsCount: { label: 'Parents Count', desc: 'Number of parent records. Useful for retrieving only root-level records.', type: 'number' },
 _createdBy: { label: 'Created By', desc: 'ID of the user who created this record.', type: 'string' },
 _createdDateTime: { label: 'Created At', desc: 'Datetime when the record was created. May be modified by admin users.', type: 'datetime' },
 _lastUpdatedDateTime: { label: 'Last Updated At', desc: 'Datetime of the last update operation. May be modified by admin users.', type: 'datetime' },
 _lastUpdatedBy: { label: 'Last Updated By', desc: 'ID of the user who performed the last update. May be modified by admin users.', type: 'string' },
 _validFromDateTime: { label: 'Valid From', desc: 'Datetime when the record becomes valid. Can be treated as the approval time.', type: 'datetime' },
 _validUntilDateTime: { label: 'Valid Until', desc: 'Datetime when the record validity ends. Can be used instead of deleting records.', type: 'datetime' },
 _idempotencyKey: { label: 'Idempotency Key', desc:"Hashed string for uniqueness, computed using the record's fields.", type: 'string' },
 _recordType: { label: 'Record Type', desc: 'Virtual read-only field indicating record type: entity, list, relation, entityReaction, or listReaction.', type: 'string' },
}

const MANAGED_FIELD_ORDER = [
 '_id', '_name', '_slug', '_kind', '_visibility', '_version', '_recordType',
 '_entityId', '_listId',
 '_createdBy', '_createdDateTime', '_lastUpdatedDateTime', '_lastUpdatedBy',
 '_validFromDateTime', '_validUntilDateTime',
 '_ownerUsers', '_ownerGroups', '_ownerUsersCount', '_ownerGroupsCount',
 '_viewerUsers', '_viewerGroups', '_viewerUsersCount', '_viewerGroupsCount',
 '_parentsCount', '_idempotencyKey',
 '_fromMetadata', '_toMetadata', '_relationMetadata',
]

function TypeIcon({ type }) {
 const cls = 'w-3.5 h-3.5 flex-shrink-0'
 if (type === 'datetime') return (
 <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5" />
 </svg>
 )
 if (type === 'array') return (
 <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
 </svg>
 )
 if (type === 'number') return (
 <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14" />
 </svg>
 )
 if (type === 'object') return (
 <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M7 8l-4 4 4 4m10-8l4 4-4 4m-5-12l-2 16" />
 </svg>
 )
 return (
 <svg className={cls} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 9h16.5m-16.5 6.75h16.5" />
 </svg>
 )
}

function ManagedFieldValue({ fieldKey, value, type }) {
 if (value === undefined || value === null) {
 return <span className="text-gray-300 dark:text-slate-600 italic text-xs">null</span>
 }
 const isArr = type === 'array' || Array.isArray(value)
 if (isArr) {
 const arr = Array.isArray(value) ? value : [value]
 if (arr.length === 0) return <span className="text-gray-300 dark:text-slate-600 italic text-xs">empty array</span>
 return (
 <div className="flex flex-wrap gap-1.5 mt-0.5">
 {arr.map((item, idx) => (
 <span key={idx} className="px-2 py-0.5 bg-gray-100 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 text-xs font-mono">
 {String(item)}
 </span>
 ))}
 </div>
 )
 }
 if (type === 'datetime') {
 return (
 <span className="text-gray-700 dark:text-slate-200 text-xs font-mono" title={fmt(value)}>{timeAgo(value)}</span>
 )
 }
 if (type === 'object' && typeof value === 'object') {
 return (
 <pre className="mt-0.5 text-xs font-mono text-gray-700 dark:text-slate-300 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 p-2.5 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">
 {JSON.stringify(value, null, 2)}
 </pre>
 )
 }
 if (type === 'number') {
 return <span className="text-sky-600 dark:text-sky-300 font-mono text-sm font-medium">{value}</span>
 }
 if (fieldKey === '_visibility') {
 const colors = {
 public: 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-700/60',
 protected: 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-700/60',
 private: 'bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-700/60',
 }
 return (
 <span className={`inline-flex px-2 py-0.5 border text-xs font-medium ${colors[value] ?? 'bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 border-gray-200 dark:border-slate-700'}`}>
 {value}
 </span>
 )
 }
 if (fieldKey === '_recordType') {
 return (
 <span className="inline-flex px-2 py-0.5 bg-violet-100 dark:bg-violet-900/40 border border-violet-200 dark:border-violet-700/60 text-violet-600 dark:text-violet-300 text-xs font-medium">
 {value}
 </span>
 )
 }
 return <span className="text-gray-700 dark:text-slate-200 font-mono text-xs break-all">{String(value)}</span>
}

function renderCompactValue(key, value, type) {
 if (value === null || value === undefined)
 return <span className="text-gray-400 dark:text-slate-600 italic text-[11px]">—</span>

 if (type === 'array' || Array.isArray(value)) {
 const arr = Array.isArray(value) ? value : []
 if (arr.length === 0)
 return <span className="text-gray-400 dark:text-slate-600 italic text-[11px]">empty</span>
 const preview = arr.slice(0, 3).map(String).join(', ')
 return (
 <span className="text-sky-600 dark:text-sky-300 text-[11px] font-mono" title={arr.join(', ')}>
 {preview}{arr.length > 3 ? <span className="text-gray-400 dark:text-slate-500"> +{arr.length - 3}</span> : ''}
 </span>
 )
 }
 if (type === 'datetime') {
 return <span className="text-violet-500 dark:text-violet-300 text-[11px] font-mono" title={fmt(value)}>{timeAgo(value)}</span>
 }
 if (type === 'object' && typeof value === 'object') {
 return <span className="text-emerald-600 dark:text-emerald-400 text-[11px] font-mono cursor-help" title={JSON.stringify(value, null, 2)}>{'{…}'}</span>
 }
 if (type === 'number') {
 return <span className="text-sky-600 dark:text-sky-300 text-[11px] font-mono">{value}</span>
 }
 if (key === '_visibility') {
 const colors = { public: 'text-emerald-600 dark:text-emerald-400', protected: 'text-amber-600 dark:text-amber-400', private: 'text-rose-600 dark:text-rose-400' }
 return <span className={`text-[11px] font-medium ${colors[value] ?? 'text-gray-600 dark:text-slate-300'}`}>{value}</span>
 }
 if (key === '_recordType') {
 return <span className="text-violet-500 dark:text-violet-300 text-[11px]">{value}</span>
 }
 if (Array.isArray(value) && value.length > 0 && value.every(isColorValue))
 return <ColorSwatchStack colors={value} />
 if (isColorValue(value))
 return <ColorSwatch color={value} />
 const str = String(value)
 const display = str.length > 32 ? `${str.slice(0, 14)}…${str.slice(-8)}` : str
 return <span className="text-gray-700 dark:text-slate-200 text-[11px] font-mono" title={str.length > 32 ? str : undefined}>{display}</span>
}

const EXCLUDE_FROM_PANEL = new Set(['_id', '_name', '_kind', '_resolveItemPathTemplate'])

const ACCESS_FIELDS = new Set([
 '_visibility',
 '_ownerUsers', '_ownerGroups', '_ownerUsersCount', '_ownerGroupsCount',
 '_viewerUsers', '_viewerGroups', '_viewerUsersCount', '_viewerGroupsCount',
])

function shortIdLocal(id) {
 if (!id) return '—'
 if (id.length <= 14) return id
 return `${id.slice(0, 6)}...${id.slice(-4)}`
}

const LONG_STRING_THRESHOLD = 80

function FieldRow({ fieldKey, meta, value, record, contextRecord, contextKind, refKind, onResolve, onViewRecord }) {
 const [objectExpanded, setObjectExpanded] = useState(false)
 const [resolveState, setResolveState] = useState(null) // null | { loading: true } | { loading: false, objects: object[] }
 const [hovered, setHovered] = useState(false)

 const detectedType = meta?.type
 ?? (Array.isArray(value) ? 'array'
 : typeof value === 'object' && value !== null ? 'object'
 : typeof value)

 const TYPE_COLOR = {
 datetime: 'text-violet-400',
 array: 'text-sky-400',
 number: 'text-sky-400',
 object: 'text-emerald-400',
 string: 'text-gray-400 dark:text-slate-500',
 }

 const isExpandableObj = detectedType === 'object' && typeof value === 'object' && value !== null
 const isResolvable = !!onResolve && isResolvableValue(value)
 const tappUris = getTappRefUris(value)
 const isRelatedIdField = (fieldKey === '_entityId' || fieldKey === '_listId') && typeof value === 'string' && !!value && !!record
 const isResolving = resolveState?.loading === true
 const resolvedObjects = resolveState?.loading === false ? resolveState.objects : null
 const isLongString = detectedType === 'string' && typeof value === 'string' && value.length > LONG_STRING_THRESHOLD

 const handleResolveClick = async () => {
 if (!onResolve || isResolving) return
 setResolveState({ loading: true })
 try {
 const objects = await onResolve(fieldKey)
 setResolveState({ loading: false, objects: objects ?? [] })
 } catch {
 setResolveState({ loading: false, objects: [] })
 }
 }

 return (
 <div className="py-1.5 min-w-0">
 <div className="flex items-center gap-2.5 min-w-0" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
 <span className={`flex-shrink-0 ${TYPE_COLOR[detectedType] ?? 'text-gray-400 dark:text-slate-500'}`}>
 <TypeIcon type={detectedType} />
 </span>
 <span className="inline-flex items-center gap-1 flex-shrink-0 w-40">
 <span className="text-gray-600 dark:text-slate-500 text-xs font-mono truncate" title={fieldKey}>
 {fieldKey}
 </span>
 {isResolvable && (
 <button
 type="button"
 onClick={handleResolveClick}
 disabled={isResolving}
 className={`inline-flex items-center justify-center w-3.5 h-3.5 transition-colors flex-shrink-0 ${
 resolvedObjects
 ? 'text-violet-400'
 : hovered
 ? 'text-gray-400 dark:text-slate-400 hover:text-violet-400'
 : 'text-transparent'
 }`}
 title="Resolve references"
 aria-label="Resolve references"
 >
 {isResolving ? (
 <svg className="animate-spin w-3 h-3" fill="none" viewBox="0 0 24 24" aria-hidden="true">
 <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
 <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
 </svg>
 ) : (
 <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.964-7.178z" />
 <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
 </svg>
 )}
 </button>
 )}
 </span>
 <span className="min-w-0 flex-1">
 {tappUris ? (
 <TappRefChips uris={tappUris} resolvedObjects={resolvedObjects} fallbackKind={SAME_KIND_REF_FIELDS.has(fieldKey) ? refKind : null} onViewRecord={onViewRecord} />
 ) : isRelatedIdField ? (
 <RelatedIdChip fieldKey={fieldKey} record={record} contextRecord={contextRecord} contextKind={contextKind} onViewRecord={onViewRecord} />
 ) : isExpandableObj ? (
 <button
 type="button"
 onClick={() => setObjectExpanded((v) => !v)}
 className="inline-flex items-center gap-1 text-emerald-400 text-[11px] font-mono hover:text-emerald-300 transition-colors"
 >
 <span>{'{…}'}</span>
 <svg className={`w-2.5 h-2.5 transition-transform ${objectExpanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
 </svg>
 </button>
 ) : isLongString ? (
 <span className="text-gray-400 dark:text-slate-500 italic text-[11px]">↓ long text</span>
 ) : (
 renderCompactValue(fieldKey, value, detectedType)
 )}
 </span>
 </div>
 {isExpandableObj && objectExpanded && !resolvedObjects && (
 <pre className="ml-6 mt-1 text-xs font-mono text-gray-700 dark:text-slate-300 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 p-2 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">
 {JSON.stringify(value, null, 2)}
 </pre>
 )}
 </div>
 )
}

function ResizableColumns({ columns }) {
 const [widths, setWidths] = useState(() => columns.map((c) => c.defaultWidth ?? 280))
 const widthsRef = useRef(null)
 widthsRef.current = widths

 function handleDragStart(e, colIdx) {
 e.preventDefault()
 const startX = e.clientX
 const startW = widthsRef.current[colIdx]
 const minW = columns[colIdx]?.minWidth ?? 120

 function onMove(ev) {
 const newW = Math.max(minW, startW + ev.clientX - startX)
 setWidths((prev) => {
 const next = [...prev]
 next[colIdx] = newW
 return next
 })
 }
 function onUp() {
 document.removeEventListener('mousemove', onMove)
 document.removeEventListener('mouseup', onUp)
 document.body.style.cursor = ''
 document.body.style.userSelect = ''
 }
 document.body.style.cursor = 'col-resize'
 document.body.style.userSelect = 'none'
 document.addEventListener('mousemove', onMove)
 document.addEventListener('mouseup', onUp)
 }

 return (
 <div className="flex items-start overflow-x-auto">
 {columns.map((col, i) => (
 <Fragment key={col.id ?? i}>
 <div style={{ width: widths[i], minWidth: col.minWidth ?? 120, flexShrink: 0, overflow: 'hidden' }}>
 {col.header && (
 <p className="text-[11px] uppercase tracking-wider text-gray-500 dark:text-slate-400 font-semibold mb-2">{col.header}</p>
 )}
 {col.content}
 </div>
 {i < columns.length - 1 && (
 <div
 className="w-5 flex-shrink-0 flex justify-center self-stretch cursor-col-resize group mx-3"
 onMouseDown={(e) => handleDragStart(e, i)}
 role="separator"
 aria-orientation="vertical"
 >
 <div className="w-0.5 bg-transparent group-hover:bg-blue-600 transition-colors" />
 </div>
 )}
 </Fragment>
 ))}
 </div>
 )
}

function isLongStringEntry({ value }) {
  return typeof value === 'string' && value.length > LONG_STRING_THRESHOLD && !getTappRefUris(value)
}

function LongTextRow({ fieldKey, value }) {
  const [expanded, setExpanded] = useState(false)
  const firstLine = value.split('\n')[0]

  return (
    <div>
      <p className="text-[11px] font-mono text-gray-500 dark:text-slate-400 mb-0.5">{fieldKey}</p>
      {expanded ? (
        <p className="text-xs text-gray-700 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
          {value}{' '}
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
          >
            Show Less
          </button>
        </p>
      ) : (
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span className="min-w-0 truncate text-xs text-gray-700 dark:text-slate-200 leading-relaxed">
            {firstLine}
          </span>
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="flex-shrink-0 text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
          >
            Show More
          </button>
        </div>
      )}
    </div>
  )
}

function ManagedFieldsPanel({ isPopup = false, row, refKind, onEdit, onActivate, activateLabel, onDeactivate, onDelete, onResolveField, onViewRecord }) {
 const accessFields = []
 const otherFields = []
 const nonManagedFields = []

 // Collect non-managed fields (not starting with _)
 for (const key of Object.keys(row)) {
 if (!key.startsWith('_')) {
 nonManagedFields.push({ key, meta: null, value: row[key] })
 }
 }

 for (const key of MANAGED_FIELD_ORDER) {
 if (EXCLUDE_FROM_PANEL.has(key)) continue
 if (!Object.prototype.hasOwnProperty.call(row, key)) continue
 const entry = { key, meta: MANAGED_FIELDS_META[key] ?? null, value: row[key] }
 if (ACCESS_FIELDS.has(key)) accessFields.push(entry)
 else otherFields.push(entry)
 }
 for (const key of Object.keys(row)) {
 if (key.startsWith('_') && !MANAGED_FIELD_ORDER.includes(key) && !EXCLUDE_FROM_PANEL.has(key)) {
 const entry = { key, meta: null, value: row[key] }
 if (ACCESS_FIELDS.has(key)) accessFields.push(entry)
 else otherFields.push(entry)
 }
 }

 if (nonManagedFields.length === 0 && accessFields.length === 0 && otherFields.length === 0) return null

 // Build a per-fieldKey resolve callback bound to the current row.
 // onResolveField(fieldKey, rows) returns Map<rowId, object[]>; unwrap for this single row.
 const rowId = row._id ?? row.id
 const makeResolve = onResolveField
 ? (_fieldKey) => async (fk) => {
 const map = await onResolveField(fk, [row])
 return map?.get(rowId) ?? []
 }
 : null

 // Collect long-string fields (kept in columns too, for the ↓ hint row)
 const longStringFields = [
 ...nonManagedFields.filter(isLongStringEntry),
 ...otherFields.filter(isLongStringEntry),
 ...accessFields.filter(isLongStringEntry),
 ]

 const renderField = ({ key, meta, value }) => (
 <FieldRow
 key={key}
 fieldKey={key}
 meta={meta}
 value={value}
 record={row}
 refKind={row._kind ?? refKind}
 onResolve={makeResolve ? makeResolve(key) : undefined}
 onViewRecord={onViewRecord}
 />
 )

 return (
 <div className={`bg-gray-50 dark:bg-slate-900/60 border-t border-gray-100 dark:border-slate-700/40${isPopup ? ' flex-1 min-h-0 flex flex-col' : ''}`}>
 <div className={`px-4 pt-2.5 pb-3${isPopup ? ' flex-1 min-h-0 overflow-y-auto' : ''}`}>
 <ResizableColumns columns={[
 ...(nonManagedFields.length > 0 ? [{
 id: 'fields', header: 'Fields', defaultWidth: 280,
 content: nonManagedFields.map(renderField),
 }] : []),
 ...(otherFields.length > 0 ? [{
 id: 'record', header: 'Record', defaultWidth: 440,
 content: otherFields.map(renderField),
 }] : []),
 ...(accessFields.length > 0 ? [{
 id: 'access', header: 'Access & Visibility', defaultWidth: 288,
 content: accessFields.map(renderField),
 }] : []),
 ]} />
 {longStringFields.length > 0 && (
 <div className="mt-3 pt-2.5 border-t border-gray-100 dark:border-slate-800/70 -mx-4 px-4 flex flex-col gap-2">
 {longStringFields.map(({ key, value: val }) => (
 <LongTextRow key={key} fieldKey={key} value={val} />
 ))}
 </div>
 )}
 </div>
 {(onActivate || onDeactivate || onEdit || onDelete) && (
 <div className="flex items-center gap-2 pt-2.5 pb-2.5 border-t border-gray-100 dark:border-slate-800/70 bg-white dark:bg-slate-950 px-4 flex-shrink-0">
 {(onActivate || onDeactivate) && (
 <div className="inline-flex border border-gray-200 dark:border-slate-700 overflow-hidden">
 {onActivate && (
 <button
 onClick={onActivate}
 className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white transition-colors"
 >
 <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
 {activateLabel ?? 'Activate'}
 </button>
 )}
 {onActivate && onDeactivate && <span className="w-px bg-gray-200 dark:bg-slate-700" />}
 {onDeactivate && (
 <button
 onClick={onDeactivate}
 className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white transition-colors"
 >
 <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
 </svg>
 Deactivate
 </button>
 )}
 </div>
 )}
 {onEdit && (
 <button
 onClick={onEdit}
 className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white border border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600 transition-colors"
 >
 <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10" />
 </svg>
 Edit
 </button>
 )}
 {onDelete && (
 <button
 onClick={onDelete}
 className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white border border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600 transition-colors"
 >
 <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
 </svg>
 Delete
 </button>
 )}
 </div>
 )}
 </div>
 )
}

const TRAVERSAL_PAGE_SIZE = 10

// Virtual (made-up) field keys that don't exist on the record — shown with a readable, italic name.
const VIRTUAL_FIELD_LABELS = { _relKind: 'Relation Kind' }

function FieldChipLabel({ name }) {
  const label = VIRTUAL_FIELD_LABELS[name]
  if (!label) return name
  return (
    <span className="italic" title="Virtual field: derived from the relation's kind, not stored on the record">
      {label}
    </span>
  )
}



function RelatedItemCard({ item, itemKind, contextRecord, contextKind, copiedId, onCopyId, onEdit, visibleFields, fieldDisplayOrder, onFetchRelation, recordTypeLabel, onResolveField, onViewRecord, forceExpanded = false, isThroughRelation = false, renderPopup }) {
 const [isExpanded, setIsExpanded] = useState(false)
 const [isPopup, setIsPopup] = useState(false)
 const [fullRelation, setFullRelation] = useState(null)
 const [fullRelationLoading, setFullRelationLoading] = useState(false)
 const [fullRelationExpanded, setFullRelationExpanded] = useState(false)
 const isCardExpanded = forceExpanded || isExpanded
 const id = item._id
 const shortId = id ? (id.length > 14 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id) : null
 const unmanagedFields = Object.entries(item).filter(([k]) => {
 if (k.startsWith('_')) return false
 if (visibleFields !== null && visibleFields !== undefined && !visibleFields.has(k)) return false
 return true
 })

 const hasValidityDates = '_validFromDateTime' in item || '_validUntilDateTime' in item
 const status = hasValidityDates ? computeRowStatus(item) : null
 const borderColor = status ? STATUS_SHADOW_COLOR[status] : null
 const relationMeta = isThroughRelation ? (item._relationMetadata ?? null) : null
 const relationStatus = relationMeta ? computeRowStatus(relationMeta) : null
 const RELATION_CHIP_COLORS = {
 active: 'bg-emerald-100 dark:bg-emerald-900/40 border-emerald-200 dark:border-emerald-700/50 text-emerald-700 dark:text-emerald-300',
 pending: 'bg-amber-100 dark:bg-amber-900/40 border-amber-200 dark:border-amber-700/50 text-amber-700 dark:text-amber-300',
 expired: 'bg-rose-100 dark:bg-rose-900/40 border-rose-200 dark:border-rose-700/50 text-rose-700 dark:text-rose-300',
 }
 const relationChipClass = (relationStatus && RELATION_CHIP_COLORS[relationStatus]) ?? 'bg-gray-100 dark:bg-slate-800 border-gray-200 dark:border-slate-700 text-gray-500 dark:text-slate-400'

 const handleToggleFullRelation = async () => {
 if (fullRelationExpanded) {
 setFullRelationExpanded(false)
 return
 }
 // Already cached — just expand
 if (fullRelation !== null || !onFetchRelation || !relationMeta?._id) {
 setFullRelationExpanded(true)
 return
 }
 setFullRelationLoading(true)
 try {
 const result = await onFetchRelation(relationMeta._id)
 setFullRelation(result?.record ?? null)
 } catch {
 // silently fall back to metadata only
 } finally {
 setFullRelationLoading(false)
 setFullRelationExpanded(true)
 }
 }

 const visibilityLabel = item._visibility
 ? item._visibility.charAt(0).toUpperCase() + item._visibility.slice(1)
 : null
 const visibilityColor = item._visibility === 'public'
 ? 'text-emerald-400'
 : item._visibility === 'protected'
 ? 'text-amber-400'
 : item._visibility === 'private'
 ? 'text-rose-400'
 : 'text-slate-500'

 // Organize fields like ManagedFieldsPanel does
 const accessFields = []
 const otherFields = []
 const nonManagedFields = []
 const relNonManagedFields = []
 const relOtherFields = []
 const relAccessFields = []

 if (isCardExpanded) {
 // Collect non-managed fields (not starting with _)
 for (const key of Object.keys(item)) {
 if (!key.startsWith('_')) {
 nonManagedFields.push({ key, meta: null, value: item[key] })
 }
 }

 // Collect managed fields in order (exclude _relationMetadata — shown in its own section)
 for (const key of MANAGED_FIELD_ORDER) {
 if (EXCLUDE_FROM_PANEL.has(key)) continue
 if (key === '_relationMetadata') continue
 if (!Object.prototype.hasOwnProperty.call(item, key)) continue
 const entry = { key, meta: MANAGED_FIELDS_META[key] ?? null, value: item[key] }
 if (ACCESS_FIELDS.has(key)) accessFields.push(entry)
 else otherFields.push(entry)
 }
 // Collect any remaining managed fields not in the order list
 for (const key of Object.keys(item)) {
 if (key.startsWith('_') && !MANAGED_FIELD_ORDER.includes(key) && !EXCLUDE_FROM_PANEL.has(key)) {
 const entry = { key, meta: null, value: item[key] }
 if (ACCESS_FIELDS.has(key)) accessFields.push(entry)
 else otherFields.push(entry)
 }
 }

 // Collect relation fields for columnized display
 if (relationMeta) {
 const relData = fullRelationExpanded && fullRelation ? fullRelation : relationMeta
 for (const key of Object.keys(relData)) {
 if (!key.startsWith('_')) relNonManagedFields.push({ key, meta: null, value: relData[key] })
 }
 for (const key of MANAGED_FIELD_ORDER) {
 if (EXCLUDE_FROM_PANEL.has(key)) continue
 if (!Object.prototype.hasOwnProperty.call(relData, key)) continue
 const entry = { key, meta: MANAGED_FIELDS_META[key] ?? null, value: relData[key] }
 if (ACCESS_FIELDS.has(key)) relAccessFields.push(entry)
 else relOtherFields.push(entry)
 }
 for (const key of Object.keys(relData)) {
 if (key.startsWith('_') && !MANAGED_FIELD_ORDER.includes(key)) {
 const entry = { key, meta: null, value: relData[key] }
 if (ACCESS_FIELDS.has(key)) relAccessFields.push(entry)
 else relOtherFields.push(entry)
 }
 }
 }
 }

 // Expanded fields view (inline when the card is expanded)
 const expandedContent = isCardExpanded ? (() => {
 // Build per-fieldKey resolve closure bound to this item.
 // onResolveField(fieldKey, [item]) returns Map<itemId, object[]>; unwrap for this item.
 const itemId = item._id ?? item.id
 const makeResolve = onResolveField
 ? (_fk) => async (fk) => {
 const map = await onResolveField(fk, [item])
 return map?.get(itemId) ?? []
 }
 : null
 const renderField = ({ key, meta, value }) => (
 <FieldRow
 key={key}
 fieldKey={key}
 meta={meta}
 value={value}
 record={item}
 refKind={item._kind ?? itemKind}
 contextRecord={contextRecord}
 contextKind={contextKind}
 onResolve={makeResolve ? makeResolve(key) : undefined}
 onViewRecord={onViewRecord}
 />
 )
 const longRecordFields = [...nonManagedFields, ...otherFields, ...accessFields].filter(isLongStringEntry)
 const longRelationFields = [...relNonManagedFields, ...relOtherFields, ...relAccessFields].filter(isLongStringEntry)
 return (
 <div className="border-t border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-950/40">
 {/* Relation metadata section */}
 {relationMeta && (
 <div className="px-4 pt-3 pb-2">
 <p className="text-[11px] uppercase tracking-wider text-teal-600 font-semibold mb-2">Relation</p>
 <ResizableColumns columns={[
 ...(relNonManagedFields.length > 0 ? [{
 id: 'fields', header: 'Fields', defaultWidth: 280,
 content: relNonManagedFields.map(renderField),
 }] : []),
 ...(relOtherFields.length > 0 ? [{
 id: 'details', header: 'Details', defaultWidth: 440,
 content: relOtherFields.map(renderField),
 }] : []),
 ...(relAccessFields.length > 0 ? [{
 id: 'access', header: 'Access & Visibility', defaultWidth: 288,
 content: relAccessFields.map(renderField),
 }] : []),
 ]} />
 {longRelationFields.length > 0 && (
 <div className="mt-3 pt-2.5 border-t border-gray-100 dark:border-slate-800/70 -mx-4 px-4 flex flex-col gap-2">
 {longRelationFields.map(({ key, value: val }) => (
 <LongTextRow key={key} fieldKey={key} value={val} />
 ))}
 </div>
 )}
 {onFetchRelation && relationMeta._id && (
 <button
 onClick={handleToggleFullRelation}
 disabled={fullRelationLoading}
 className="mt-1.5 inline-flex items-center gap-1 px-1 py-0.5 text-[10px] text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300 transition-colors disabled:opacity-50"
 >
 {fullRelationLoading ? (
 <svg className="animate-spin w-2.5 h-2.5" fill="none" viewBox="0 0 24 24">
 <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
 <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
 </svg>
 ) : (
 <svg className={`w-2.5 h-2.5 transition-transform ${fullRelationExpanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
 </svg>
 )}
 {fullRelationLoading ? 'Loading…' : fullRelationExpanded ? 'collapse' : 'more'}
 </button>
 )}
 </div>
 )}
 {/* Divider between relation and record fields */}
 {relationMeta && (
 <hr className="border-gray-200 dark:border-slate-700/60 mx-3" />
 )}
 {/* Record fields */}
 <div className="px-4 py-3">
 {recordTypeLabel && <p className="text-[11px] uppercase tracking-wider text-gray-600 dark:text-slate-400 font-semibold mb-2">{recordTypeLabel}</p>}
 <ResizableColumns columns={[
 ...(nonManagedFields.length > 0 ? [{
 id: 'fields', header: 'Fields', defaultWidth: 280,
 content: nonManagedFields.map(renderField),
 }] : []),
 ...(otherFields.length > 0 ? [{
 id: 'record', header: 'Record', defaultWidth: 440,
 content: otherFields.map(renderField),
 }] : []),
 ...(accessFields.length > 0 ? [{
 id: 'access', header: 'Access & Visibility', defaultWidth: 288,
 content: accessFields.map(renderField),
 }] : []),
 ]} />
 {longRecordFields.length > 0 && (
 <div className="mt-3 pt-2.5 border-t border-gray-100 dark:border-slate-800/70 -mx-4 px-4 flex flex-col gap-2">
 {longRecordFields.map(({ key, value: val }) => (
 <LongTextRow key={key} fieldKey={key} value={val} />
 ))}
 </div>
 )}
 </div>
 </div>
 )
 })() : null

 return (
 <div className="bg-white dark:bg-slate-950 border border-gray-200 dark:border-slate-800 hover:border-gray-300 dark:hover:border-slate-600 transition-colors">
 <div
 className="group flex items-center gap-2.5 pl-4 pr-3 py-2.5 hover:bg-gray-50 dark:hover:bg-slate-800/50 transition-colors min-w-0 cursor-pointer"
 onClick={() => !forceExpanded && setIsExpanded((v) => !v)}
 >
 {/* status dot */}
 {status && (
 <span
 className="flex-shrink-0 w-1.5 h-1.5 rounded-full"
 style={{ backgroundColor: STATUS_SHADOW_COLOR[status] }}
 aria-label={status}
 />
 )}
 {/* short ID + copy */}
 {id && (
 <div className="flex items-center gap-1 flex-shrink-0">
 <span className="font-mono text-xs text-gray-400 dark:text-slate-500" title={id}>{shortId}</span>
 <button
 onClick={(e) => { e.stopPropagation(); onCopyId(id) }}
 className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300"
 title="Copy ID"
 aria-label="Copy ID"
 >
 {copiedId === id ? (
 <svg className="w-3 h-3 text-emerald-400" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
 ) : (
 <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
 )}
 </button>
 </div>
 )}
 {/* vertical separator between id and name — only when there is a name */}
 {id && item._name && <span className="flex-shrink-0 text-gray-200 dark:text-slate-700 select-none">|</span>}
 {/* name — left-aligned */}
 <div className="flex items-center min-w-0 flex-1">
 {item._name && (
 <span className="text-gray-900 dark:text-slate-200 text-xs font-medium truncate min-w-0" title={item._name}>{item._name}</span>
 )}
 </div>
 {/* inline field cells — rendered in fieldDisplayOrder to stay in sync with Field Display chips */}
 {(() => {
 // Build a unified pool: unmanaged fields + managed inline fields (_visibility, _relKind)
 const pool = new Map(unmanagedFields) // key → value
 if (item._visibility && (visibleFields === null || visibleFields.has('_visibility')))
  pool.set('_visibility', item._visibility)
 if (relationMeta?._kind && (visibleFields === null || visibleFields.has('_relKind')))
  pool.set('_relKind', relationMeta._kind)

 // Sort pool entries by fieldDisplayOrder; fall back to insertion order
 const sorted = [...pool.entries()].sort(([a], [b]) => {
  if (!fieldDisplayOrder) return 0
  const ia = fieldDisplayOrder.indexOf(a)
  const ib = fieldDisplayOrder.indexOf(b)
  if (ia === -1 && ib === -1) return 0
  if (ia === -1) return 1
  if (ib === -1) return -1
  return ia - ib
 })

 return sorted.map(([k, v]) => (
  <span key={k} className="flex-shrink-0 w-24 hidden sm:inline-flex items-center justify-start overflow-hidden border-l border-gray-200 dark:border-slate-700 pl-2">
  {Array.isArray(v) && v.length > 0 && v.every(isColorValue)
  ? <ColorSwatchStack colors={v} />
  : isColorValue(v)
  ? <ColorSwatch color={v} />
  : <span className="text-gray-800 dark:text-slate-300 font-mono text-xs truncate" title={typeof v === 'object' ? JSON.stringify(v) : String(v)}>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span>
  }
  </span>
 ))
 })()}
 {/* edit button */}
 {onEdit && (
 <button
 onClick={(e) => { e.stopPropagation(); onEdit(item) }}
 className="flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity p-1 text-gray-400 dark:text-slate-500 hover:text-sky-500 dark:hover:text-sky-300 hover:bg-gray-100 dark:hover:bg-slate-700"
 title="View / Edit record"
 aria-label="View / Edit record"
 >
 <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z" />
 </svg>
 </button>
 )}
 {/* expand to pop-up button */}
 {renderPopup && (
 <button
 onClick={(e) => { e.stopPropagation(); setIsPopup(true) }}
 className="flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity p-1 text-gray-400 dark:text-slate-500 hover:text-sky-500 dark:hover:text-sky-300 hover:bg-gray-100 dark:hover:bg-slate-700"
 title="Expand to pop-up"
 aria-label="Expand to pop-up"
 >
 <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M7 8V5a2 2 0 012-2h10a2 2 0 012 2v9a2 2 0 01-2 2h-1M5 8h11a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2v-9a2 2 0 012-2zM3 12.5h15" />
 </svg>
 </button>
 )}
 </div>
 {isCardExpanded && expandedContent}
 {isPopup && renderPopup && renderPopup(item, () => setIsPopup(false))}
 </div>
 )
}

// Local fallback set-key maps used when the OAS schema has no explicit `properties`
// on the set/setThrough parameter (i.e., the backend uses additionalProperties:true).
const FALLBACK_SET_PROPS = {
  publics:    { isObject: false },
  privates:   { isObject: false },
  protecteds: { isObject: false },
  actives:    { isObject: false },
  expireds:   { isObject: false },
  pendings:   { isObject: false },
  roots:      { isObject: false },
  owners:     { isObject: true },
  viewers:    { isObject: true },
  audience:   { isObject: true },
}
// Relation records extend only RecordsCommonBase — no _visibility, no ownership/viewer fields.
const FALLBACK_SET_THROUGH_PROPS = {
  actives:    { isObject: false },
  expireds:   { isObject: false },
  pendings:   { isObject: false },
}

function ExpandedRowPanel({
 row, itemKind, fullRecord, fullRecordLoading,
 traversals, selectedTraversal, onSelectTraversal,
 traversalData, traversalLoading, traversalPage, traversalHasNextPage,
 onTraversalPrev, onTraversalNext,
 onAddItem, onDeleteAll, onUpdateAll,
 copiedId, onCopyId,
 onEdit, onActivate, activateLabel, onDeactivate, onDelete,
 onViewTraversalItem,
 // advanced toolbar state (lifted from DataGrid)
 trActiveFilterTab, onTrActiveFilterTabChange,
 trTabDropdownOpen, onTrTabDropdownOpenChange,
 trFilterBuilderExpr, onTrFilterBuilderExprChange,
 trWhereBuilderExpr, onTrWhereBuilderExprChange,
 trStagedWhereClauses, onTrStagedWhereClausesChange,
 trWhereInternalOp, onTrWhereInternalOpChange,
 trStagedSetKeys, onTrStagedSetKeysChange,
 trStagedSetMeta, onTrStagedSetMetaChange,
 trSetsInternalOp, onTrSetsInternalOpChange,
 trSetsDropdownOpen, onTrSetsDropdownOpenChange,
 trWhereClauseOpen, onTrWhereClauseOpenChange,
 trWhereFieldSearch, onTrWhereFieldSearchChange,
 trWhereFieldHighlight, onTrWhereFieldHighlightChange,
 trSortOrder, onTrSortOrderChange,
 trSortFieldDropdownOpen, onTrSortFieldDropdownOpenChange,
 trSortFieldSearch, onTrSortFieldSearchChange,
 trSortFieldHighlight, onTrSortFieldHighlightChange,
 trVisibleFields, onTrVisibleFieldsChange,
 // query tab state
 trCustomQueryParams, onTrCustomQueryParamsChange,
 trQueryPanelOpen, onTrQueryPanelOpenChange,
 trStagedQueryKey, onTrStagedQueryKeyChange,
 trStagedQueryValue, onTrStagedQueryValueChange,
 trStagedQueryRaw, onTrStagedQueryRawChange,
 trQueryInputMode, onTrQueryInputModeChange,
 // through-filter state: set-through
 trFilterThroughBuilderExpr, onTrFilterThroughBuilderExprChange,
 trStagedSetThroughKeys, onTrStagedSetThroughKeysChange,
 trStagedSetThroughMeta, onTrStagedSetThroughMetaChange,
 trSetsThroughInternalOp, onTrSetsThroughInternalOpChange,
 trSetsThroughDropdownOpen, onTrSetsThroughDropdownOpenChange,
 // through-filter state: where-through
 trWhereThroughBuilderExpr, onTrWhereThroughBuilderExprChange,
 trStagedWhereThroughClauses, onTrStagedWhereThroughClausesChange,
 trWhereThroughInternalOp, onTrWhereThroughInternalOpChange,
 trWhereThroughClauseOpen, onTrWhereThroughClauseOpenChange,
 trWhereThroughFieldSearch, onTrWhereThroughFieldSearchChange,
 trWhereThroughFieldHighlight, onTrWhereThroughFieldHighlightChange,
 // legacy single-value filters (kept for backwards compat with onFetchTraversal)
 traversalVisibleFields, onTraversalVisibleFieldsChange,
 fieldDisplayOrder, onFieldDisplayOrderChange,
 onFetchRelation,
 onResolveField, onViewRecord,
 onResolveTraversalField,
 onResolveFieldWithTemplate,
 isPopup, onTogglePopup, popupDepth = 0, renderItemPopup,
}) {
 const displayRecord = fullRecord ?? row

 // Synthetic traversals derived from relation/reaction ID fields
 const syntheticTraversals = []
 if (displayRecord._entityId) {
 syntheticTraversals.push({ subResource: '__entity', label: 'Related Entity', synthetic: true, fieldValue: displayRecord._entityId, methods: [] })
 }
 if (displayRecord._listId) {
 syntheticTraversals.push({ subResource: '__list', label: 'Related List', synthetic: true, fieldValue: displayRecord._listId, methods: [] })
 }
 const allTraversals = [...(traversals ?? []), ...syntheticTraversals]

 // OAS capabilities of the currently selected traversal
 const trNavItem = selectedTraversal && !selectedTraversal.synthetic ? selectedTraversal : null
 const trHasFilterWhere = !!trNavItem?.hasFilterWhere
 const trHasFilterOrder = !!trNavItem?.hasFilterOrder
 const trHasSet = !!(trNavItem?.hasSet && trNavItem?.setSchemaProps)
 const trHasSetThrough = !!(trNavItem?.hasSetThrough && trNavItem?.setThroughSchemaProps)
 const trHasFilterThrough = !!trNavItem?.hasFilterThrough
 const trShowFieldSelector = !!trNavItem?.showFieldSelector

 // Available fields: union of schema fields + returned data fields
 const availableFields = useMemo(() => {
 const fromSchema = trNavItem?.availableFields ?? []
 const fromData = new Set()
 if (selectedTraversal && !selectedTraversal.synthetic) {
  for (const item of traversalData) {
  for (const k of Object.keys(item)) fromData.add(k)
  }
 }
 const merged = new Set([...fromSchema, ...fromData])
 return [...merged].sort()
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [trNavItem?.availableFields, traversalData, selectedTraversal?.subResource])

 // Derive item type label from traversal subResource for RelatedItemCard section title
 const traversalSub = selectedTraversal?.subResource ?? ''
 const traversalItemTypeLabel =
 traversalSub === '__entity' || traversalSub.startsWith('entities') ? 'Entity' :
 traversalSub === '__list' || traversalSub.startsWith('lists') ? 'List' :
 traversalSub.startsWith('reactions') ? 'Reaction' : null
 const isReactionTraversal = traversalSub.startsWith('reactions')

 // Visible-fields for RelatedItemCard (client-side toggle chips, kept as before)
 // Includes synthetic managed-field keys: _visibility and _relKind (relation kind)
 const availableVisibleFields = useMemo(() => {
 if (!selectedTraversal || selectedTraversal.synthetic) return []
 const dataKeys = [...new Set(traversalData.flatMap((item) => Object.keys(item)))].filter((k) => !k.startsWith('_'))
 const extras = []
 if (traversalData.some((item) => item._visibility)) extras.push('_visibility')
 if (selectedTraversal.isThroughRelation && traversalData.some((item) => item._relationMetadata?._kind)) extras.push('_relKind')
 return [...dataKeys, ...extras]
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [traversalData, selectedTraversal?.subResource])

 // Default _relKind to hidden: when it first appears in availableVisibleFields and
 // traversalVisibleFields is still null (all-visible), seed an explicit Set that
 // excludes _relKind so the grouping header carries that info instead of the chip.
 useEffect(() => {
 if (!availableVisibleFields.includes('_relKind')) return
 if (traversalVisibleFields !== null) return // user already made an explicit choice
 const next = new Set(availableVisibleFields.filter((f) => f !== '_relKind'))
 if (next.size > 0) onTraversalVisibleFieldsChange(next)
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [availableVisibleFields])

 // Sync new fields into fieldDisplayOrder (append new fields while keeping user order)
 useEffect(() => {
 if (availableVisibleFields.length === 0) return
 if (!fieldDisplayOrder) {
 onFieldDisplayOrderChange(availableVisibleFields)
 return
 }
 const existing = new Set(fieldDisplayOrder)
 const newFields = availableVisibleFields.filter((f) => !existing.has(f))
 if (newFields.length > 0) onFieldDisplayOrderChange([...fieldDisplayOrder, ...newFields])
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [availableVisibleFields])

 const showToolbar = selectedTraversal && !selectedTraversal.synthetic

 // Toolbar: show base tabs always; through tabs only when the OAS declares those parameters
 const tabs = showToolbar ? [
 { id: 'where', label: 'Where' },
 { id: 'query', label: 'Query' },
 { id: 'sets', label: 'Sets' },
 ...(trHasSetThrough ? [{ id: 'setsThrough', label: 'Set Through' }] : []),
 ...(trHasFilterThrough ? [{ id: 'whereThrough', label: 'Where Through' }] : []),
 { id: 'sort', label: 'Sort' },
 { id: 'fieldDisplay', label: 'Field Display', isViewConfig: true },
 ] : []

 const effectiveActiveTab = trActiveFilterTab ?? (tabs.length > 0 ? (trHasSetThrough ? 'setsThrough' : 'fieldDisplay') : null)
 const activeTabLabel = tabs.find((t) => t.id === effectiveActiveTab)?.label ?? ''

 // refs for dropdown anchors (trigger buttons) and their portalled overlay nodes
 const trTabDropdownRef = useRef(null)
 const trTabDropdownPortalRef = useRef(null)
 const trSetsDropdownRef = useRef(null)
 const trSetsDropdownPortalRef = useRef(null)
 const trWhereClausePanelRef = useRef(null)
 const trWhereFieldListRef = useRef(null)
 const trSortFieldDropdownRef = useRef(null)
 const trSortFieldDropdownPortalRef = useRef(null)
 const trSortFieldListRef = useRef(null)
 const trQueryPanelRef = useRef(null)
 const trQueryPanelPortalRef = useRef(null)
 // through-filter local refs
 const trSetsThroughDropdownRef = useRef(null)
 const trSetsThroughDropdownPortalRef = useRef(null)
 const trWhereThroughClausePanelRef = useRef(null)
 const trWhereThroughFieldListRef = useRef(null)
 // portal rects — all dropdowns are rendered via createPortal to escape table stacking context
 const [trTabDropdownRect, setTrTabDropdownRect] = useState(null)
 const [trSetsDropdownRect, setTrSetsDropdownRect] = useState(null)
 const [trWhereClausePanelRect, setTrWhereClausePanelRect] = useState(null)
 const [trSortFieldDropdownRect, setTrSortFieldDropdownRect] = useState(null)
 const [trQueryPanelRect, setTrQueryPanelRect] = useState(null)
 const [trSetsThroughDropdownRect, setTrSetsThroughDropdownRect] = useState(null)
 const [trWhereThroughClausePanelRect, setTrWhereThroughClausePanelRect] = useState(null)
 // kind-group collapse state: Set of _kind values that are currently collapsed
 const [collapsedKinds, setCollapsedKinds] = useState(new Set())

 // compute portal position on open; close on outside click
 // IMPORTANT: check BOTH the anchor ref AND the portal node — the portalled element is not a
 // DOM descendant of the anchor, so a plain contains() check would fire for every click inside
 // the portal, closing it before the click event is dispatched.
 useEffect(() => {
 if (!trTabDropdownOpen) return undefined
 const rect = trTabDropdownRef.current?.getBoundingClientRect()
 if (rect) setTrTabDropdownRect({ top: rect.bottom + window.scrollY, left: rect.left + window.scrollX })
 const handler = (e) => {
  const insideAnchor = trTabDropdownRef.current?.contains(e.target)
  const insidePortal = trTabDropdownPortalRef.current?.contains(e.target)
  if (!insideAnchor && !insidePortal) onTrTabDropdownOpenChange(false)
 }
 document.addEventListener('mousedown', handler)
 return () => document.removeEventListener('mousedown', handler)
 }, [trTabDropdownOpen, onTrTabDropdownOpenChange])

 useEffect(() => {
 if (!trSetsDropdownOpen) return undefined
 const rect = trSetsDropdownRef.current?.getBoundingClientRect()
 if (rect) setTrSetsDropdownRect({ top: rect.bottom + window.scrollY, left: rect.left + window.scrollX })
 const handler = (e) => {
  const insideAnchor = trSetsDropdownRef.current?.contains(e.target)
  const insidePortal = trSetsDropdownPortalRef.current?.contains(e.target)
  if (!insideAnchor && !insidePortal) onTrSetsDropdownOpenChange(false)
 }
 document.addEventListener('mousedown', handler)
 return () => document.removeEventListener('mousedown', handler)
 }, [trSetsDropdownOpen, onTrSetsDropdownOpenChange])

 useEffect(() => {
 if (!trWhereClauseOpen) return undefined
 const rect = trWhereClausePanelRef.current?.getBoundingClientRect()
 if (rect) setTrWhereClausePanelRect({ top: rect.bottom + window.scrollY, left: rect.left + window.scrollX })
 }, [trWhereClauseOpen])

 useEffect(() => {
 if (!trSortFieldDropdownOpen) return undefined
 const rect = trSortFieldDropdownRef.current?.getBoundingClientRect()
 if (rect) setTrSortFieldDropdownRect({ top: rect.bottom + window.scrollY, left: rect.left + window.scrollX })
 const handler = (e) => {
  const insideAnchor = trSortFieldDropdownRef.current?.contains(e.target)
  const insidePortal = trSortFieldDropdownPortalRef.current?.contains(e.target)
  if (!insideAnchor && !insidePortal) onTrSortFieldDropdownOpenChange(false)
 }
 document.addEventListener('mousedown', handler)
 return () => document.removeEventListener('mousedown', handler)
 }, [trSortFieldDropdownOpen, onTrSortFieldDropdownOpenChange])

 useEffect(() => {
 if (!trQueryPanelOpen) return undefined
 const rect = trQueryPanelRef.current?.getBoundingClientRect()
 if (rect) setTrQueryPanelRect({ top: rect.bottom + window.scrollY, left: rect.left + window.scrollX })
 const handler = (e) => {
  const insideAnchor = trQueryPanelRef.current?.contains(e.target)
  const insidePortal = trQueryPanelPortalRef.current?.contains(e.target)
  if (!insideAnchor && !insidePortal) onTrQueryPanelOpenChange(false)
 }
 document.addEventListener('mousedown', handler)
 return () => document.removeEventListener('mousedown', handler)
 }, [trQueryPanelOpen, onTrQueryPanelOpenChange])

 // Set Through dropdown portal positioning + outside-click
 useEffect(() => {
 if (!trSetsThroughDropdownOpen) return undefined
 const rect = trSetsThroughDropdownRef.current?.getBoundingClientRect()
 if (rect) setTrSetsThroughDropdownRect({ top: rect.bottom + window.scrollY, left: rect.left + window.scrollX })
 const handler = (e) => {
  const insideAnchor = trSetsThroughDropdownRef.current?.contains(e.target)
  const insidePortal = trSetsThroughDropdownPortalRef.current?.contains(e.target)
  if (!insideAnchor && !insidePortal) onTrSetsThroughDropdownOpenChange(false)
 }
 document.addEventListener('mousedown', handler)
 return () => document.removeEventListener('mousedown', handler)
 }, [trSetsThroughDropdownOpen, onTrSetsThroughDropdownOpenChange])

 // Where Through panel rect tracking
 useEffect(() => {
 if (!trWhereThroughClauseOpen) return undefined
 const rect = trWhereThroughClausePanelRef.current?.getBoundingClientRect()
 if (rect) setTrWhereThroughClausePanelRect({ top: rect.bottom + window.scrollY, left: rect.left + window.scrollX })
 }, [trWhereThroughClauseOpen])

 // Reset toolbar when traversal selection changes
 useEffect(() => {
 onTrActiveFilterTabChange(null)
 onTrTabDropdownOpenChange(false)
 // reactions tabs default to set[actives]
 onTrFilterBuilderExprChange(isReactionTraversal && selectedTraversal?.hasSet ? makeSet('actives') : null)
 onTrWhereBuilderExprChange(null)
 onTrStagedWhereClausesChange([])
 onTrWhereInternalOpChange('and')
 onTrStagedSetKeysChange([])
 onTrStagedSetMetaChange({})
 onTrSetsInternalOpChange('or')
 onTrSetsDropdownOpenChange(false)
 onTrWhereClauseOpenChange(false)
 onTrWhereFieldSearchChange('')
 onTrWhereFieldHighlightChange(-1)
 onTrSortOrderChange([])
 onTrSortFieldDropdownOpenChange(false)
 onTrSortFieldSearchChange('')
 onTrSortFieldHighlightChange(-1)
 onTrCustomQueryParamsChange([])
 onTrQueryPanelOpenChange(false)
 onTrStagedQueryKeyChange('')
 onTrStagedQueryValueChange('')
 onTrStagedQueryRawChange('')
 onTrQueryInputModeChange('kv')
 // reset through-filter state; seed actives as default if traversal supports setThrough
 const defaultSetThrough = selectedTraversal?.hasSetThrough ? makeSet('actives') : null
 onTrFilterThroughBuilderExprChange(defaultSetThrough)
 onTrStagedSetThroughKeysChange([])
 onTrStagedSetThroughMetaChange({})
 onTrSetsThroughInternalOpChange('or')
 onTrSetsThroughDropdownOpenChange(false)
 onTrWhereThroughBuilderExprChange(null)
 onTrStagedWhereThroughClausesChange([])
 onTrWhereThroughInternalOpChange('and')
 onTrWhereThroughClauseOpenChange(false)
 onTrWhereThroughFieldSearchChange('')
 onTrWhereThroughFieldHighlightChange(-1)
 setCollapsedKinds(new Set())
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [selectedTraversal?.subResource])

 const { kind: popupKind, name: popupName } = useRecordPopupTitle({ record: displayRecord, fallbackRecord: row, itemKind, onFetchRelation, enabled: !!isPopup })

 return (
 <>
 {isPopup && <div className="fixed inset-0 bg-black/40" style={{ zIndex: 40 + 2 * popupDepth }} onClick={onTogglePopup} aria-hidden="true" />}
 <div
 className={isPopup
 ? 'fixed bottom-0 flex flex-col bg-white dark:bg-slate-950 border border-b-0 border-gray-200 dark:border-slate-700 shadow-2xl'
 : 'bg-white dark:bg-slate-950/60 border-t border-gray-100 dark:border-slate-700/40'}
 // Asymptotic exponential-decay inset: each nested pop-up steps further in, with diminishing increments approaching 0.
 style={isPopup ? (() => {
   const top = Math.round(32 + 192 * (1 - 0.65 ** popupDepth))
   const side = Math.round(32 + 96 * (1 - 0.6 ** popupDepth))
   return { top, left: side, right: side, zIndex: 41 + 2 * popupDepth }
 })() : undefined}
 role={isPopup ? 'dialog' : undefined}
 aria-modal={isPopup ? true : undefined}
 >
 {isPopup && (
   <div className="flex items-start justify-between gap-2 flex-shrink-0 px-4 pt-3 pb-1 min-w-0">
     {(popupKind || popupName) && (
       <div className="min-w-0">
         {popupKind && <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-slate-500 truncate">{popupKind}</div>}
         {popupName && <div className="text-base font-semibold text-gray-900 dark:text-slate-100 truncate" title={popupName}>{popupName}</div>}
       </div>
     )}
     <button
       type="button"
       onClick={onTogglePopup}
       className="ml-auto flex-shrink-0 flex items-center justify-center w-8 h-8 -mt-1 -mr-1.5 text-gray-400 dark:text-slate-500 hover:text-gray-800 dark:hover:text-slate-200 transition-colors"
       title="Close pop-up"
       aria-label="Close pop-up"
     >
       <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
         <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
       </svg>
     </button>
   </div>
 )}
 {/* Tab bar */}
 <div className="flex items-stretch border-b border-gray-200 dark:border-slate-800 flex-shrink-0">
   {/* Tabs */}
   <div className="flex items-stretch overflow-x-auto min-w-0">
     <button
       onClick={() => onSelectTraversal(null)}
       className={`px-4 py-2.5 text-xs font-medium whitespace-nowrap border-b-2 transition-colors ${
         !selectedTraversal
           ? 'border-blue-500 text-blue-600 dark:text-blue-300'
           : 'border-transparent text-gray-500 dark:text-slate-400 hover:text-gray-800 dark:hover:text-slate-200 hover:border-gray-300 dark:hover:border-slate-600'
       }`}
     >
       Record
     </button>
     {allTraversals.map((t) => (
       <button
         key={t.subResource}
         onClick={() => onSelectTraversal(t)}
         className={`px-4 py-2.5 text-xs font-medium whitespace-nowrap border-b-2 transition-colors ${
           selectedTraversal?.subResource === t.subResource
             ? 'border-blue-500 text-blue-600 dark:text-blue-300'
             : 'border-transparent text-gray-500 dark:text-slate-400 hover:text-gray-800 dark:hover:text-slate-200 hover:border-gray-300 dark:hover:border-slate-600'
         }`}
       >
         {t.label}
       </button>
     ))}
   </div>
   {!isPopup && (
     <button
       type="button"
       onClick={onTogglePopup}
       className="ml-auto flex-shrink-0 flex items-center justify-center w-9 text-gray-400 dark:text-slate-500 hover:text-gray-800 dark:hover:text-slate-200 transition-colors"
       title="Expand to pop-up"
       aria-label="Expand to pop-up"
     >
       <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
         <path strokeLinecap="round" strokeLinejoin="round" d="M7 8V5a2 2 0 012-2h10a2 2 0 012 2v9a2 2 0 01-2 2h-1M5 8h11a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2v-9a2 2 0 012-2zM3 12.5h15" />
       </svg>
     </button>
   )}
 </div>

 {/* Search & view options toolbar — always visible for real (non-synthetic) traversals */}
 {showToolbar && tabs.length > 0 && (
 <div className="relative z-10 border-b border-gray-200 dark:border-slate-800 shadow-sm flex-shrink-0">
  <div className="relative flex flex-wrap items-center gap-1.5 px-3 py-1.5 pr-10 bg-white dark:bg-slate-800 min-w-0">
  {/* Tab label dropdown */}
  <span className="relative inline-flex items-center shrink-0" ref={trTabDropdownRef}>
   <button
   type="button"
   onClick={() => onTrTabDropdownOpenChange((v) => !v)}
   className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider text-gray-500 dark:text-slate-400 hover:text-gray-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
   aria-haspopup="listbox"
   aria-expanded={trTabDropdownOpen}
   aria-label={`Current section: ${activeTabLabel}. Click to change section`}
   >
   <span>{activeTabLabel}</span>
   <svg className="w-2.5 h-2.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
   </svg>
   </button>
   {trTabDropdownOpen && trTabDropdownRect && createPortal(
   <div ref={trTabDropdownPortalRef} className="fixed z-[9999] w-44 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-xl" style={{ top: trTabDropdownRect.top, left: trTabDropdownRect.left }} role="listbox" aria-label="Select section">
    {tabs.map((tab, tabIdx) => {
    const tabHasContent =
     (tab.id === 'sets'         && trFilterBuilderExpr !== null) ||
     (tab.id === 'where'        && trWhereBuilderExpr !== null) ||
     (tab.id === 'query'        && trCustomQueryParams.length > 0) ||
     (tab.id === 'sort'         && trSortOrder.length > 0) ||
     (tab.id === 'fieldDisplay' && traversalVisibleFields !== null) ||
     (tab.id === 'setsThrough'  && trFilterThroughBuilderExpr !== null) ||
     (tab.id === 'whereThrough' && trWhereThroughBuilderExpr !== null)
    const isFirstViewConfig = tab.isViewConfig && (tabIdx === 0 || !tabs[tabIdx - 1].isViewConfig)
    return (
     <div key={tab.id}>
     {isFirstViewConfig && (
      <div className="mx-3 my-1 border-t border-gray-100 dark:border-slate-700/80" role="separator">
      <span className="block pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-slate-500">View</span>
      </div>
     )}
     <button
      type="button"
      role="option"
      aria-selected={effectiveActiveTab === tab.id}
      onClick={() => {
      onTrActiveFilterTabChange(tab.id)
      if (tab.id === 'where') onTrStagedWhereClausesChange((c) => c.length === 0 ? [trMakeEmptyWhereClause()] : c)
      onTrTabDropdownOpenChange(false)
      }}
      className={`w-full text-left px-3 py-2 text-xs transition-colors ${
      effectiveActiveTab === tab.id
       ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 font-medium'
       : 'text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white'
      }`}
     >
      <span className="flex items-center justify-between gap-2">
      {tab.label}
      {tabHasContent && (<span className="w-1.5 h-1.5 rounded-full bg-blue-500 flex-shrink-0" aria-hidden="true" />)}
      </span>
     </button>
     </div>
    )
    })}
   </div>
   , document.body)}
  </span>
  <span className="text-gray-200 dark:text-slate-700 text-xs shrink-0" aria-hidden="true">›</span>

  {/* ── Sets tab ── */}
  {effectiveActiveTab === 'sets' && (<>
   {trFilterBuilderExpr ? (
   <VisualFilterBuilder inline expr={trFilterBuilderExpr} onChange={(next) => onTrFilterBuilderExprChange(next)} />
   ) : null}
   <span className="relative inline-flex items-center" ref={trSetsDropdownRef}>
   <button type="button" onClick={() => { onTrSetsDropdownOpenChange((v) => { if (!v) { onTrStagedSetKeysChange([]); onTrStagedSetMetaChange({}) } return !v }) }} className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 border text-xs font-mono bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-400 dark:hover:border-slate-500 transition-colors">
   <svg className="w-2.5 h-2.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
   Add Set
   </button>
   {trSetsDropdownOpen && trSetsDropdownRect && (() => {
   const effectiveSetSchemaProps = trNavItem?.setSchemaProps ?? FALLBACK_SET_PROPS
   const doApplySets = (joinOp) => {
    const mp = Object.fromEntries(trStagedSetKeys.map((k) => [k, { ...(effectiveSetSchemaProps[k] ?? {}), ...(trStagedSetMeta[k] ?? {}) }]))
    const block = buildBlockFromKeys(trStagedSetKeys, mp, trSetsInternalOp)
    if (!block) return
    if (trFilterBuilderExpr === null) { onTrFilterBuilderExprChange(block) } else { onTrFilterBuilderExprChange((prev) => appendBlock(prev, block, joinOp)) }
    onTrStagedSetKeysChange([]); onTrStagedSetMetaChange({}); onTrSetsDropdownOpenChange(false)
   }
   return createPortal(
    <div ref={trSetsDropdownPortalRef} className="fixed z-[9999] w-[300px] bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-xl" style={{ top: trSetsDropdownRect.top, left: trSetsDropdownRect.left }}>
    <div className="p-3 space-y-2 max-h-[260px] overflow-y-auto">
     {Object.entries(effectiveSetSchemaProps).map(([key, meta]) => {
     const isStaged = trStagedSetKeys.includes(key)
     return (
      <div key={key}>
      <label className="flex items-center gap-2 cursor-pointer group/setopt">
       <input type="checkbox" checked={isStaged} onChange={() => { onTrStagedSetKeysChange((prev) => prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]); if (isStaged) { onTrStagedSetMetaChange((prev) => { const next = { ...prev }; delete next[key]; return next }) } else if (meta.isObject) { onTrStagedSetMetaChange((prev) => ({ ...prev, [key]: { userIds: '', groupIds: '' } })) } }} className="w-3.5 h-3.5 accent-blue-500 cursor-pointer flex-shrink-0" />
       <span className={`text-xs font-mono ${isStaged ? 'text-blue-400' : 'text-gray-700 dark:text-slate-300 group-hover/setopt:text-gray-900 dark:group-hover/setopt:text-white'}`}>{key}</span>
      </label>
      {isStaged && meta.isObject && (
       <div className="ml-5 mt-2 space-y-2">
       <div>
        <p className="text-[10px] text-gray-400 dark:text-slate-500 mb-0.5">userIds</p>
        <input type="text" value={trStagedSetMeta[key]?.userIds ?? ''} onChange={(e) => onTrStagedSetMetaChange((prev) => ({ ...prev, [key]: { ...prev[key], userIds: e.target.value } }))} placeholder="user-id-1" className="w-full bg-white dark:bg-slate-950 border border-gray-200 dark:border-slate-700 px-2 py-1 text-xs text-gray-800 dark:text-slate-200 font-mono focus:outline-none focus:ring-1 focus:ring-blue-500" />
       </div>
       <div>
        <p className="text-[10px] text-gray-400 dark:text-slate-500 mb-0.5">groupIds</p>
        <input type="text" value={trStagedSetMeta[key]?.groupIds ?? ''} onChange={(e) => onTrStagedSetMetaChange((prev) => ({ ...prev, [key]: { ...prev[key], groupIds: e.target.value } }))} placeholder="group-id-1" className="w-full bg-white dark:bg-slate-950 border border-gray-200 dark:border-slate-700 px-2 py-1 text-xs text-gray-800 dark:text-slate-200 font-mono focus:outline-none focus:ring-1 focus:ring-blue-500" />
       </div>
       </div>
      )}
      </div>
     )
     })}
    </div>
    <div className="flex items-center gap-2 px-3 py-2 border-t border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-950">
     <div className="flex items-center gap-1 flex-shrink-0">
     {['and', 'or'].map((op) => (
      <button key={op} type="button" onClick={() => onTrSetsInternalOpChange(op)} className={`px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase border transition-colors ${trSetsInternalOp === op ? 'bg-blue-600 border-blue-600 text-white' : 'border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white'}`}>{op}</button>
     ))}
     <span className="text-[10px] text-gray-400 dark:text-slate-500 font-mono ml-1">join with</span>
     </div>
     <div className="ml-auto flex items-center gap-1.5">
     {trFilterBuilderExpr === null ? (
      <button type="button" disabled={trStagedSetKeys.length === 0} onClick={() => doApplySets('and')} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed">Apply</button>
     ) : (
      <>
      <button type="button" disabled={trStagedSetKeys.length === 0} onClick={() => doApplySets('and')} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed">+ and</button>
      <button type="button" disabled={trStagedSetKeys.length === 0} onClick={() => doApplySets('or')} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed">+ or</button>
      </>
     )}
     </div>
    </div>
    </div>
   , document.body)
   })()}
   </span>
  </>)}

  {/* ── Where tab ── */}
  {effectiveActiveTab === 'where' && (<>
   {trWhereBuilderExpr ? (
   <VisualWhereFilterBuilder inline expr={trWhereBuilderExpr} onChange={(next) => onTrWhereBuilderExprChange(next)} />
   ) : null}
   <span className="relative inline-flex items-center" ref={trWhereClausePanelRef}>
   <button type="button" onClick={() => { onTrWhereClauseOpenChange((v) => { if (!v) { onTrStagedWhereClausesChange([trMakeEmptyWhereClause()]); onTrWhereInternalOpChange('and'); onTrWhereFieldSearchChange(''); onTrWhereFieldHighlightChange(-1) } return !v }) }} className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 border text-xs font-mono bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-400 dark:hover:border-slate-500 transition-colors">
   <svg className="w-2.5 h-2.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
   Add Where Clause
   </button>
   {trWhereClauseOpen && (() => {
   const whereFiltered = trWhereFieldSearch ? availableFields.filter((f) => f.toLowerCase().includes(trWhereFieldSearch.toLowerCase())) : availableFields
   const whereNavigable = whereFiltered.map((_, i) => i)
   const handleWhereFieldKeyDown = (clauseId) => (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); onTrWhereFieldHighlightChange((prev) => { const cur = whereNavigable.indexOf(prev); return whereNavigable[cur + 1] ?? whereNavigable[0] ?? -1 }) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); onTrWhereFieldHighlightChange((prev) => { const cur = whereNavigable.indexOf(prev); return whereNavigable[cur - 1] ?? whereNavigable[whereNavigable.length - 1] ?? -1 }) }
    else if (e.key === 'Enter') { e.preventDefault(); const f = whereFiltered[trWhereFieldHighlight]; if (f) { onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clauseId ? { ...c, field: f, _fieldOpen: false } : c)); onTrWhereFieldSearchChange(''); onTrWhereFieldHighlightChange(-1) } }
    else if (e.key === 'Escape') { onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clauseId ? { ...c, _fieldOpen: false } : c)); onTrWhereFieldSearchChange(''); onTrWhereFieldHighlightChange(-1) }
   }
   const doApply = () => {
    const block = buildWhereBlockFromClauses(trStagedWhereClauses, trWhereInternalOp)
    if (!block) return
    if (trWhereBuilderExpr === null) { onTrWhereBuilderExprChange(block) } else { onTrWhereBuilderExprChange((prev) => appendWhereBlock(prev, block, 'and')) }
    onTrStagedWhereClausesChange([trMakeEmptyWhereClause()]); onTrWhereInternalOpChange('and'); onTrWhereClauseOpenChange(false); onTrWhereFieldSearchChange('')
   }
   return createPortal(
    <div className="fixed z-[9999] w-[520px] bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-[0_8px_32px_-4px_rgba(0,0,0,0.18),0_2px_8px_-2px_rgba(0,0,0,0.12)]" style={trWhereClausePanelRect ? { top: trWhereClausePanelRect.top, left: trWhereClausePanelRect.left } : { top: 0, left: 0 }} onKeyDown={(e) => { if (e.key === 'Enter' && !trStagedWhereClauses.some((c) => c._fieldOpen || c._valueOpen)) { e.preventDefault(); doApply() } }}>
    <div className="p-3 space-y-2">
     {trStagedWhereClauses.map((clause, ci) => {
     const needsSecondValue = TR_WHERE_OP_SECOND_VALUE.has(clause.op)
     const isListOp = clause.op === 'inq' || clause.op === 'nin'
     const fieldType = trGetFieldType(clause.field, trNavItem?.itemSchemaProps)
     const isDateTimeField = fieldType === 'datetime'
     const enumOptions = fieldType === 'enum' ? TR_ENUM_MANAGED_FIELDS[clause.field] : null
     const isNumberField = fieldType === 'number'
     const isFieldPickerOpen = clause._fieldOpen ?? false
     const clauseFiltered = trWhereFieldSearch && isFieldPickerOpen ? availableFields.filter((f) => f.toLowerCase().includes(trWhereFieldSearch.toLowerCase())) : availableFields
     const isEqOp = (clause.op === 'eq' || clause.op === 'neq') && clause.field && !isDateTimeField && !enumOptions && !isListOp
     const isValueOpen = clause._valueOpen ?? false
     const valueHighlight = clause._valueHighlight ?? -1
     const valueSuggestions = isEqOp && clause.field ? (() => {
      const seen = new Set()
      const q = clause.value?.toLowerCase() ?? ''
      const results = []
      for (const row of traversalData) {
       const v = row[clause.field]
       if (v === null || v === undefined || v === '') continue
       const str = String(v)
       if (!seen.has(str) && str.toLowerCase().includes(q) && str !== clause.value) {
        seen.add(str)
        results.push(str)
        if (results.length >= 8) break
       }
      }
      return results
     })() : []
     return (
      <div key={clause.id} className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
       {ci > 0 && (
       <div className="flex items-center gap-1 flex-shrink-0">
        {['and', 'or'].map((op) => (
        <button key={op} type="button" onClick={() => onTrWhereInternalOpChange(op)} className={`px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase border transition-colors ${trWhereInternalOp === op ? 'bg-blue-600 border-blue-600 text-white' : 'border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white'}`}>{op}</button>
        ))}
       </div>
       )}
       <div className="relative w-[140px] flex-shrink-0">
       <button type="button" onClick={() => { onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, _fieldOpen: !isFieldPickerOpen } : { ...c, _fieldOpen: false })); onTrWhereFieldSearchChange(''); onTrWhereFieldHighlightChange(-1) }} className={`w-full h-[26px] flex items-center justify-between px-2 text-xs font-mono border transition-colors ${clause.field ? 'bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-200' : 'bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 text-gray-400 dark:text-slate-500'} hover:border-gray-400 dark:hover:border-slate-500`}>
        <span className="truncate">{clause.field || 'field…'}</span>
        <svg className="w-3 h-3 flex-shrink-0 ml-1 text-gray-400 dark:text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
       </button>
       {isFieldPickerOpen && (
        <div className="absolute left-0 top-full mt-0.5 z-40 w-[180px] bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-xl">
        <div className="px-2 py-1.5 border-b border-gray-200 dark:border-slate-700">
         <input type="text" autoFocus value={trWhereFieldSearch} onChange={(e) => { onTrWhereFieldSearchChange(e.target.value); onTrWhereFieldHighlightChange(-1) }} onKeyDown={handleWhereFieldKeyDown(clause.id)} placeholder="Search fields…" className="w-full h-[24px] px-2 text-xs bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-200 placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500" />
        </div>
        <div ref={trWhereFieldListRef} className="overflow-y-auto max-h-[160px] py-1">
         {clauseFiltered.length === 0
         ? <p className="px-3 py-2 text-xs text-gray-400 dark:text-slate-500">No match.</p>
         : clauseFiltered.map((f, idx) => (
          <button key={f} type="button" onClick={() => { const ft = trGetFieldType(f, trNavItem?.itemSchemaProps); const autoOp = ft === 'array' ? 'inq' : ft === 'datetime' ? 'between' : clause.op; onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, field: f, op: autoOp, _fieldOpen: false } : c)); onTrWhereFieldSearchChange(''); onTrWhereFieldHighlightChange(-1) }} onMouseEnter={() => onTrWhereFieldHighlightChange(idx)} className={`w-full text-left px-3 py-1.5 text-xs font-mono transition-colors ${idx === trWhereFieldHighlight ? 'bg-blue-50 dark:bg-blue-900/30 text-gray-900 dark:text-white' : 'text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white'}`}>
          {f}
          </button>
         ))}
        </div>
        </div>
       )}
       </div>
       <select value={clause.op} onChange={(e) => onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, op: e.target.value } : c))} className="h-[26px] w-[110px] flex-shrink-0 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500">
       {WHERE_OPERATOR_OPTIONS.map((op) => <option key={op.value} value={op.value}>{op.label}</option>)}
       </select>
       {isDateTimeField ? (
       <DateTimePicker value={clause.value} onChange={(v) => onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value: v } : c))} placeholder={needsSecondValue ? 'from date & time…' : 'date & time…'} />
       ) : enumOptions ? (
       <select value={clause.value} onChange={(e) => onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value: e.target.value } : c))} className="h-[26px] min-w-0 flex-1 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500">
        <option value="">— select —</option>
        {enumOptions.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
       </select>
       ) : isNumberField ? (
       <input type="number" value={clause.value} onChange={(e) => onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value: e.target.value } : c))} placeholder="0" className="h-[26px] min-w-0 flex-1 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500" />
       ) : isEqOp ? (
       <div className="relative min-w-0 flex-1">
        <input
        type="text"
        value={clause.value}
        onChange={(e) => onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value: e.target.value, _valueOpen: true, _valueHighlight: -1 } : c))}
        onFocus={() => onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, _valueOpen: true, _valueHighlight: -1 } : c))}
        onBlur={() => setTimeout(() => onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, _valueOpen: false } : c)), 200)}
        onKeyDown={(e) => {
         if (!isValueOpen || valueSuggestions.length === 0) return
         if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, _valueHighlight: Math.min((c._valueHighlight ?? -1) + 1, valueSuggestions.length - 1) } : c)) }
         else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, _valueHighlight: Math.max((c._valueHighlight ?? -1) - 1, -1) } : c)) }
         else if (e.key === 'Enter' && valueHighlight >= 0) { e.preventDefault(); e.stopPropagation(); onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value: valueSuggestions[valueHighlight], _valueOpen: false, _valueHighlight: -1 } : c)) }
         else if (e.key === 'Escape') { e.stopPropagation(); onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, _valueOpen: false, _valueHighlight: -1 } : c)) }
        }}
        placeholder="value"
        className="h-[26px] w-full bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
        {isValueOpen && valueSuggestions.length > 0 && (
        <div className="absolute left-0 top-full mt-0.5 z-50 w-full min-w-[140px] bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-xl max-h-[160px] overflow-y-auto py-1">
         {valueSuggestions.map((s, idx) => (
         <button
          key={s}
          type="button"
          onClick={() => { onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value: s, _valueOpen: false, _valueHighlight: -1 } : c)) }}
          onMouseEnter={() => onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, _valueHighlight: idx } : c))}
          className={`w-full text-left px-3 py-1.5 text-xs font-mono transition-colors ${idx === valueHighlight ? 'bg-blue-50 dark:bg-blue-900/30 text-gray-900 dark:text-white' : 'text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white'}`}
         >
          {s}
         </button>
         ))}
        </div>
        )}
       </div>
       ) : (
       <input type="text" value={clause.value} onChange={(e) => onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value: e.target.value } : c))} placeholder={isListOp ? 'v1, v2, v3' : 'value'} className="h-[26px] min-w-0 flex-1 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500" />
       )}
       {trStagedWhereClauses.length > 1 && (
       <button type="button" onClick={() => onTrStagedWhereClausesChange((prev) => prev.filter((c) => c.id !== clause.id))} className="flex-shrink-0 text-slate-400 hover:text-rose-400 transition-colors" aria-label="Remove clause">
        <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
       </button>
       )}
      </div>
      {needsSecondValue && (
       <div className="flex items-center pl-[262px]">
       {isDateTimeField ? (
        <DateTimePicker value={clause.value2} onChange={(v) => onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value2: v } : c))} placeholder="to date & time…" />
       ) : (
        <input type="text" value={clause.value2} onChange={(e) => onTrStagedWhereClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value2: e.target.value } : c))} placeholder="to" className="h-[26px] min-w-0 w-[90px] bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500" />
       )}
       </div>
      )}
      </div>
     )
     })}
    </div>
    <div className="flex items-center gap-2 px-3 py-2 border-t border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-950">
     <button type="button" onClick={() => { onTrStagedWhereClausesChange((prev) => [...prev, trMakeEmptyWhereClause()]); onTrWhereFieldSearchChange(''); onTrWhereFieldHighlightChange(-1) }} className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 border text-xs font-mono bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-400 dark:hover:border-slate-500 transition-colors">
     <svg className="w-2.5 h-2.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
     Add Clause
     </button>
     <div className="ml-auto flex items-center gap-1.5">
     {trWhereBuilderExpr === null ? (
      <button type="button" onClick={doApply} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors">Apply</button>
     ) : (
      <>
      <button type="button" onClick={() => { const block = buildWhereBlockFromClauses(trStagedWhereClauses, trWhereInternalOp); if (!block) return; onTrWhereBuilderExprChange((prev) => appendWhereBlock(prev, block, 'and')); onTrStagedWhereClausesChange([trMakeEmptyWhereClause()]); onTrWhereInternalOpChange('and'); onTrWhereClauseOpenChange(false); onTrWhereFieldSearchChange('') }} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors">+ and</button>
      <button type="button" onClick={() => { const block = buildWhereBlockFromClauses(trStagedWhereClauses, trWhereInternalOp); if (!block) return; onTrWhereBuilderExprChange((prev) => appendWhereBlock(prev, block, 'or')); onTrStagedWhereClausesChange([trMakeEmptyWhereClause()]); onTrWhereInternalOpChange('and'); onTrWhereClauseOpenChange(false); onTrWhereFieldSearchChange('') }} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors">+ or</button>
      </>
     )}
     </div>
    </div>
    </div>
   , document.body)
   })()}
   </span>
  </>)}

  {/* ── Sort tab ── */}
  {effectiveActiveTab === 'sort' && (<>
   {trSortOrder.map((s, i) => (
   <button key={i} type="button" onClick={() => onTrSortOrderChange((prev) => prev.map((x, idx) => idx === i ? { ...x, dir: x.dir === 'ASC' ? 'DESC' : 'ASC' } : x))} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 border text-xs font-mono bg-gray-100 dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-700 dark:text-slate-300 hover:border-gray-400 dark:hover:border-slate-500 hover:text-gray-900 dark:hover:text-white transition-colors" title="Click to toggle direction">
   {s.dir === 'ASC' ? (<svg className="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.75l7.5-7.5 7.5 7.5" /></svg>) : (<svg className="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" /></svg>)}
   <span>{s.field}</span>
   <span onClick={(e) => { e.stopPropagation(); onTrSortOrderChange((prev) => prev.filter((_, idx) => idx !== i)) }} className="opacity-50 hover:opacity-100 transition-opacity ml-0.5 cursor-pointer" role="button" aria-label={`Remove ${s.field}`}>
    <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
   </span>
   </button>
   ))}
   <span className="relative inline-flex items-center" ref={trSortFieldDropdownRef}>
   <button type="button" onClick={() => { onTrSortFieldDropdownOpenChange((v) => !v); onTrSortFieldSearchChange('') }} className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 border text-xs font-mono bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-400 dark:hover:border-slate-500 transition-colors">
   <svg className="w-2.5 h-2.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
   Add Sorting Field
   </button>
   {trSortFieldDropdownOpen && trSortFieldDropdownRect && (() => {
   const sortFiltered = trSortFieldSearch ? availableFields.filter((f) => f.toLowerCase().includes(trSortFieldSearch.toLowerCase())) : availableFields
   const navigableIndexes = sortFiltered.reduce((acc, f, i) => { if (!trSortOrder.some((s) => s.field === f)) acc.push(i); return acc }, [])
   const handleSortKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); onTrSortFieldHighlightChange((prev) => { const cur = navigableIndexes.indexOf(prev); return navigableIndexes[cur + 1] ?? navigableIndexes[0] ?? -1 }) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); onTrSortFieldHighlightChange((prev) => { const cur = navigableIndexes.indexOf(prev); return navigableIndexes[cur - 1] ?? navigableIndexes[navigableIndexes.length - 1] ?? -1 }) }
    else if (e.key === 'Enter') { e.preventDefault(); const f = sortFiltered[trSortFieldHighlight]; if (f && !trSortOrder.some((s) => s.field === f)) { onTrSortOrderChange((prev) => [...prev, { field: f, dir: 'ASC' }]); onTrSortFieldDropdownOpenChange(false); onTrSortFieldSearchChange(''); onTrSortFieldHighlightChange(-1) } }
    else if (e.key === 'Escape') { onTrSortFieldDropdownOpenChange(false); onTrSortFieldSearchChange(''); onTrSortFieldHighlightChange(-1) }
   }
   return createPortal(
    <div ref={trSortFieldDropdownPortalRef} className="fixed z-[9999] w-[200px] bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-xl" style={{ top: trSortFieldDropdownRect.top, left: trSortFieldDropdownRect.left }}>
    <div className="px-2 py-1.5 border-b border-gray-200 dark:border-slate-700">
     <input type="text" autoFocus value={trSortFieldSearch} onChange={(e) => { onTrSortFieldSearchChange(e.target.value); onTrSortFieldHighlightChange(-1) }} onKeyDown={handleSortKeyDown} placeholder="Search fields…" className="w-full h-[24px] px-2 text-xs bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-200 placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500" />
    </div>
    <div ref={trSortFieldListRef} className="overflow-y-auto max-h-[180px] py-1">
     {sortFiltered.length === 0
     ? <p className="px-3 py-2 text-xs text-gray-400 dark:text-slate-500">No match.</p>
     : sortFiltered.map((f, idx) => {
      const alreadyAdded = trSortOrder.some((s) => s.field === f)
      return (
      <button key={f} type="button" disabled={alreadyAdded} onClick={() => { onTrSortOrderChange((prev) => [...prev, { field: f, dir: 'ASC' }]); onTrSortFieldDropdownOpenChange(false); onTrSortFieldSearchChange(''); onTrSortFieldHighlightChange(-1) }} onMouseEnter={() => { if (!alreadyAdded) onTrSortFieldHighlightChange(idx) }} className={`w-full text-left px-3 py-1.5 text-xs font-mono transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${idx === trSortFieldHighlight ? 'bg-blue-50 dark:bg-blue-900/30 text-gray-900 dark:text-white' : 'text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white'}`}>
      {f}
      </button>
      )
     })}
    </div>
    </div>
   , document.body)
   })()}
   </span>
  </>)}

  {/* ── Set Through tab ── */}
  {effectiveActiveTab === 'setsThrough' && (<>
   {trFilterThroughBuilderExpr ? (
   <VisualFilterBuilder inline expr={trFilterThroughBuilderExpr} onChange={(next) => onTrFilterThroughBuilderExprChange(next)} />
   ) : null}
   <span className="relative inline-flex items-center" ref={trSetsThroughDropdownRef}>
   <button type="button" onClick={() => { onTrSetsThroughDropdownOpenChange((v) => { if (!v) { onTrStagedSetThroughKeysChange([]); onTrStagedSetThroughMetaChange({}) } return !v }) }} className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 border text-xs font-mono bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-400 dark:hover:border-slate-500 transition-colors">
   <svg className="w-2.5 h-2.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
   Add Set Through
   </button>
   {trSetsThroughDropdownOpen && trSetsThroughDropdownRect && (() => {
   const effectiveSetThroughSchemaProps = trNavItem?.setThroughSchemaProps ?? FALLBACK_SET_THROUGH_PROPS
   const doApplySetThrough = (joinOp) => {
    const mp = Object.fromEntries(trStagedSetThroughKeys.map((k) => [k, { ...(effectiveSetThroughSchemaProps[k] ?? {}), ...(trStagedSetThroughMeta[k] ?? {}) }]))
    const block = buildBlockFromKeys(trStagedSetThroughKeys, mp, trSetsThroughInternalOp)
    if (!block) return
    if (trFilterThroughBuilderExpr === null) { onTrFilterThroughBuilderExprChange(block) } else { onTrFilterThroughBuilderExprChange((prev) => appendBlock(prev, block, joinOp)) }
    onTrStagedSetThroughKeysChange([]); onTrStagedSetThroughMetaChange({}); onTrSetsThroughDropdownOpenChange(false)
   }
   return createPortal(
    <div ref={trSetsThroughDropdownPortalRef} className="fixed z-[9999] w-[300px] bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-xl" style={{ top: trSetsThroughDropdownRect.top, left: trSetsThroughDropdownRect.left }}>
    <div className="p-3 space-y-2 max-h-[260px] overflow-y-auto">
     {Object.entries(effectiveSetThroughSchemaProps).map(([key, meta]) => {
     const isStaged = trStagedSetThroughKeys.includes(key)
     return (
      <div key={key}>
      <label className="flex items-center gap-2 cursor-pointer group/setopt">
       <input type="checkbox" checked={isStaged} onChange={() => { onTrStagedSetThroughKeysChange((prev) => prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]); if (isStaged) { onTrStagedSetThroughMetaChange((prev) => { const next = { ...prev }; delete next[key]; return next }) } else if (meta.isObject) { onTrStagedSetThroughMetaChange((prev) => ({ ...prev, [key]: { userIds: '', groupIds: '' } })) } }} className="w-3.5 h-3.5 accent-blue-500 cursor-pointer flex-shrink-0" />
       <span className={`text-xs font-mono ${isStaged ? 'text-blue-400' : 'text-gray-700 dark:text-slate-300 group-hover/setopt:text-gray-900 dark:group-hover/setopt:text-white'}`}>{key}</span>
      </label>
      {isStaged && meta.isObject && (
       <div className="ml-5 mt-2 space-y-2">
       <div>
        <p className="text-[10px] text-gray-400 dark:text-slate-500 mb-0.5">userIds</p>
        <input type="text" value={trStagedSetThroughMeta[key]?.userIds ?? ''} onChange={(e) => onTrStagedSetThroughMetaChange((prev) => ({ ...prev, [key]: { ...prev[key], userIds: e.target.value } }))} placeholder="user-id-1" className="w-full bg-white dark:bg-slate-950 border border-gray-200 dark:border-slate-700 px-2 py-1 text-xs text-gray-800 dark:text-slate-200 font-mono focus:outline-none focus:ring-1 focus:ring-blue-500" />
       </div>
       <div>
        <p className="text-[10px] text-gray-400 dark:text-slate-500 mb-0.5">groupIds</p>
        <input type="text" value={trStagedSetThroughMeta[key]?.groupIds ?? ''} onChange={(e) => onTrStagedSetThroughMetaChange((prev) => ({ ...prev, [key]: { ...prev[key], groupIds: e.target.value } }))} placeholder="group-id-1" className="w-full bg-white dark:bg-slate-950 border border-gray-200 dark:border-slate-700 px-2 py-1 text-xs text-gray-800 dark:text-slate-200 font-mono focus:outline-none focus:ring-1 focus:ring-blue-500" />
       </div>
       </div>
      )}
      </div>
     )
     })}
    </div>
    <div className="flex items-center gap-2 px-3 py-2 border-t border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-950">
     <div className="flex items-center gap-1 flex-shrink-0">
     {['and', 'or'].map((op) => (
      <button key={op} type="button" onClick={() => onTrSetsThroughInternalOpChange(op)} className={`px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase border transition-colors ${trSetsThroughInternalOp === op ? 'bg-blue-600 border-blue-600 text-white' : 'border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white'}`}>{op}</button>
     ))}
     <span className="text-[10px] text-gray-400 dark:text-slate-500 font-mono ml-1">join with</span>
     </div>
     <div className="ml-auto flex items-center gap-1.5">
     {trFilterThroughBuilderExpr === null ? (
      <button type="button" disabled={trStagedSetThroughKeys.length === 0} onClick={() => doApplySetThrough('and')} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed">Apply</button>
     ) : (
      <>
      <button type="button" disabled={trStagedSetThroughKeys.length === 0} onClick={() => doApplySetThrough('and')} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed">+ and</button>
      <button type="button" disabled={trStagedSetThroughKeys.length === 0} onClick={() => doApplySetThrough('or')} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors disabled:opacity-30 disabled:cursor-not-allowed">+ or</button>
      </>
     )}
     </div>
    </div>
    </div>
   , document.body)
   })()}
   </span>
  </>)}

  {/* ── Where Through tab ── */}
  {effectiveActiveTab === 'whereThrough' && (<>
   {trWhereThroughBuilderExpr ? (
   <VisualWhereFilterBuilder inline expr={trWhereThroughBuilderExpr} onChange={(next) => onTrWhereThroughBuilderExprChange(next)} />
   ) : null}
   <span className="relative inline-flex items-center" ref={trWhereThroughClausePanelRef}>
   <button type="button" onClick={() => { onTrWhereThroughClauseOpenChange((v) => { if (!v) { onTrStagedWhereThroughClausesChange([trMakeEmptyWhereClause()]); onTrWhereThroughInternalOpChange('and'); onTrWhereThroughFieldSearchChange(''); onTrWhereThroughFieldHighlightChange(-1) } return !v }) }} className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 border text-xs font-mono bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-400 dark:hover:border-slate-500 transition-colors">
   <svg className="w-2.5 h-2.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
   Add Where Through Clause
   </button>
   {trWhereThroughClauseOpen && (() => {
   // The relation model fields are managed fields; offer the standard managed set
   const throughFields = ['_kind', '_validFromDateTime', '_validUntilDateTime', '_createdDateTime', '_lastUpdatedDateTime', '_createdBy', '_lastUpdatedBy']
   const whereThFiltered = trWhereThroughFieldSearch ? throughFields.filter((f) => f.toLowerCase().includes(trWhereThroughFieldSearch.toLowerCase())) : throughFields
   const whereThNavigable = whereThFiltered.map((_, i) => i)
   const handleWhereThroughFieldKeyDown = (clauseId) => (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); onTrWhereThroughFieldHighlightChange((prev) => { const cur = whereThNavigable.indexOf(prev); return whereThNavigable[cur + 1] ?? whereThNavigable[0] ?? -1 }) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); onTrWhereThroughFieldHighlightChange((prev) => { const cur = whereThNavigable.indexOf(prev); return whereThNavigable[cur - 1] ?? whereThNavigable[whereThNavigable.length - 1] ?? -1 }) }
    else if (e.key === 'Enter') { e.preventDefault(); const f = whereThFiltered[trWhereThroughFieldHighlight]; if (f) { onTrStagedWhereThroughClausesChange((prev) => prev.map((c) => c.id === clauseId ? { ...c, field: f, _fieldOpen: false } : c)); onTrWhereThroughFieldSearchChange(''); onTrWhereThroughFieldHighlightChange(-1) } }
    else if (e.key === 'Escape') { onTrStagedWhereThroughClausesChange((prev) => prev.map((c) => c.id === clauseId ? { ...c, _fieldOpen: false } : c)); onTrWhereThroughFieldSearchChange(''); onTrWhereThroughFieldHighlightChange(-1) }
   }
   const doApplyThrough = () => {
    const block = buildWhereBlockFromClauses(trStagedWhereThroughClauses, trWhereThroughInternalOp)
    if (!block) return
    if (trWhereThroughBuilderExpr === null) { onTrWhereThroughBuilderExprChange(block) } else { onTrWhereThroughBuilderExprChange((prev) => appendWhereBlock(prev, block, 'and')) }
    onTrStagedWhereThroughClausesChange([trMakeEmptyWhereClause()]); onTrWhereThroughInternalOpChange('and'); onTrWhereThroughClauseOpenChange(false); onTrWhereThroughFieldSearchChange('')
   }
   return createPortal(
    <div className="fixed z-[9999] w-[520px] bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-[0_8px_32px_-4px_rgba(0,0,0,0.18),0_2px_8px_-2px_rgba(0,0,0,0.12)]" style={trWhereThroughClausePanelRect ? { top: trWhereThroughClausePanelRect.top, left: trWhereThroughClausePanelRect.left } : { top: 0, left: 0 }} onKeyDown={(e) => { if (e.key === 'Enter' && !trStagedWhereThroughClauses.some((c) => c._fieldOpen || c._valueOpen)) { e.preventDefault(); doApplyThrough() } }}>
    <div className="px-3 pt-2.5 pb-1 border-b border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-900/60">
     <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-slate-500">Filter on the relation (join-table) object</p>
    </div>
    <div className="p-3 space-y-2">
     {trStagedWhereThroughClauses.map((clause, ci) => {
     const needsSecondValue = TR_WHERE_OP_SECOND_VALUE.has(clause.op)
     const isListOp = clause.op === 'inq' || clause.op === 'nin'
     const fieldType = trGetFieldType(clause.field, null)
     const isDateTimeField = fieldType === 'datetime'
     const enumOptions = clause.field === '_kind' ? null : null
     const isNumberField = fieldType === 'number'
     const isFieldPickerOpen = clause._fieldOpen ?? false
     const clauseFiltered = trWhereThroughFieldSearch && isFieldPickerOpen ? throughFields.filter((f) => f.toLowerCase().includes(trWhereThroughFieldSearch.toLowerCase())) : throughFields
     return (
      <div key={clause.id} className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
       {ci > 0 && (
       <div className="flex items-center gap-1 flex-shrink-0">
        {['and', 'or'].map((op) => (
        <button key={op} type="button" onClick={() => onTrWhereThroughInternalOpChange(op)} className={`px-1.5 py-0.5 text-[10px] font-mono font-bold uppercase border transition-colors ${trWhereThroughInternalOp === op ? 'bg-blue-600 border-blue-600 text-white' : 'border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white'}`}>{op}</button>
        ))}
       </div>
       )}
       <div className="relative w-[140px] flex-shrink-0">
       <button type="button" onClick={() => { onTrStagedWhereThroughClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, _fieldOpen: !isFieldPickerOpen } : { ...c, _fieldOpen: false })); onTrWhereThroughFieldSearchChange(''); onTrWhereThroughFieldHighlightChange(-1) }} className={`w-full h-[26px] flex items-center justify-between px-2 text-xs font-mono border transition-colors ${clause.field ? 'bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-200' : 'bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-700 text-gray-400 dark:text-slate-500'} hover:border-gray-400 dark:hover:border-slate-500`}>
        <span className="truncate">{clause.field || 'field…'}</span>
        <svg className="w-3 h-3 flex-shrink-0 ml-1 text-gray-400 dark:text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
       </button>
       {isFieldPickerOpen && (
        <div className="absolute left-0 top-full mt-0.5 z-40 w-[180px] bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-xl">
        <div className="px-2 py-1.5 border-b border-gray-200 dark:border-slate-700">
         <input type="text" autoFocus value={trWhereThroughFieldSearch} onChange={(e) => { onTrWhereThroughFieldSearchChange(e.target.value); onTrWhereThroughFieldHighlightChange(-1) }} onKeyDown={handleWhereThroughFieldKeyDown(clause.id)} placeholder="Search fields…" className="w-full h-[24px] px-2 text-xs bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-200 placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500" />
        </div>
        <div ref={trWhereThroughFieldListRef} className="overflow-y-auto max-h-[160px] py-1">
         {clauseFiltered.length === 0
         ? <p className="px-3 py-2 text-xs text-gray-400 dark:text-slate-500">No match.</p>
         : clauseFiltered.map((f, idx) => (
          <button key={f} type="button" onClick={() => { const ft = trGetFieldType(f, null); const autoOp = ft === 'datetime' ? 'between' : clause.op; onTrStagedWhereThroughClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, field: f, op: autoOp, _fieldOpen: false } : c)); onTrWhereThroughFieldSearchChange(''); onTrWhereThroughFieldHighlightChange(-1) }} onMouseEnter={() => onTrWhereThroughFieldHighlightChange(idx)} className={`w-full text-left px-3 py-1.5 text-xs font-mono transition-colors ${idx === trWhereThroughFieldHighlight ? 'bg-blue-50 dark:bg-blue-900/30 text-gray-900 dark:text-white' : 'text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white'}`}>
          {f}
          </button>
         ))}
        </div>
        </div>
       )}
       </div>
       <select value={clause.op} onChange={(e) => onTrStagedWhereThroughClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, op: e.target.value } : c))} className="h-[26px] w-[110px] flex-shrink-0 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500">
       {WHERE_OPERATOR_OPTIONS.map((op) => <option key={op.value} value={op.value}>{op.label}</option>)}
       </select>
       {isDateTimeField ? (
       <DateTimePicker value={clause.value} onChange={(v) => onTrStagedWhereThroughClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value: v } : c))} placeholder={needsSecondValue ? 'from date & time…' : 'date & time…'} />
       ) : (
       <input type="text" value={clause.value} onChange={(e) => onTrStagedWhereThroughClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value: e.target.value } : c))} placeholder={isListOp ? 'v1, v2, v3' : 'value'} className="h-[26px] min-w-0 flex-1 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500" />
       )}
       {trStagedWhereThroughClauses.length > 1 && (
       <button type="button" onClick={() => onTrStagedWhereThroughClausesChange((prev) => prev.filter((c) => c.id !== clause.id))} className="flex-shrink-0 text-slate-400 hover:text-rose-400 transition-colors" aria-label="Remove clause">
        <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
       </button>
       )}
      </div>
      {needsSecondValue && (
       <div className="flex items-center pl-[262px]">
       {isDateTimeField ? (
        <DateTimePicker value={clause.value2} onChange={(v) => onTrStagedWhereThroughClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value2: v } : c))} placeholder="to date & time…" />
       ) : (
        <input type="text" value={clause.value2} onChange={(e) => onTrStagedWhereThroughClausesChange((prev) => prev.map((c) => c.id === clause.id ? { ...c, value2: e.target.value } : c))} placeholder="to" className="h-[26px] min-w-0 w-[90px] bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500" />
       )}
       </div>
      )}
      </div>
     )
     })}
    </div>
    <div className="flex items-center gap-2 px-3 py-2 border-t border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-950">
     <button type="button" onClick={() => { onTrStagedWhereThroughClausesChange((prev) => [...prev, trMakeEmptyWhereClause()]); onTrWhereThroughFieldSearchChange(''); onTrWhereThroughFieldHighlightChange(-1) }} className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 border text-xs font-mono bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-400 dark:hover:border-slate-500 transition-colors">
     <svg className="w-2.5 h-2.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
     Add Clause
     </button>
     <div className="ml-auto flex items-center gap-1.5">
     {trWhereThroughBuilderExpr === null ? (
      <button type="button" onClick={doApplyThrough} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors">Apply</button>
     ) : (
      <>
      <button type="button" onClick={() => { const block = buildWhereBlockFromClauses(trStagedWhereThroughClauses, trWhereThroughInternalOp); if (!block) return; onTrWhereThroughBuilderExprChange((prev) => appendWhereBlock(prev, block, 'and')); onTrStagedWhereThroughClausesChange([trMakeEmptyWhereClause()]); onTrWhereThroughInternalOpChange('and'); onTrWhereThroughClauseOpenChange(false); onTrWhereThroughFieldSearchChange('') }} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors">+ and</button>
      <button type="button" onClick={() => { const block = buildWhereBlockFromClauses(trStagedWhereThroughClauses, trWhereThroughInternalOp); if (!block) return; onTrWhereThroughBuilderExprChange((prev) => appendWhereBlock(prev, block, 'or')); onTrStagedWhereThroughClausesChange([trMakeEmptyWhereClause()]); onTrWhereThroughInternalOpChange('and'); onTrWhereThroughClauseOpenChange(false); onTrWhereThroughFieldSearchChange('') }} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors">+ or</button>
      </>
     )}
     </div>
    </div>
    </div>
   , document.body)
   })()}
   </span>
  </>)}

  {/* ── Query tab ── */}
  {effectiveActiveTab === 'query' && (<>
   {trCustomQueryParams.map((p) => (
   <span key={p.id} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 border text-xs font-mono bg-gray-100 dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-700 dark:text-slate-300">
   <span className="text-gray-500 dark:text-slate-400">{p.key}</span>
   <span className="text-gray-300 dark:text-slate-600">=</span>
   <span>{p.value}</span>
   <button type="button" onClick={() => { onTrCustomQueryParamsChange((prev) => prev.filter((x) => x.id !== p.id)) }} className="opacity-50 hover:opacity-100 transition-opacity ml-0.5" aria-label={`Remove ${p.key}=${p.value}`}>
    <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
   </button>
   </span>
   ))}
   <span className="relative inline-flex items-center" ref={trQueryPanelRef}>
   <button type="button" onClick={() => { onTrQueryPanelOpenChange((v) => { if (!v) { onTrStagedQueryKeyChange(''); onTrStagedQueryValueChange(''); onTrStagedQueryRawChange(''); onTrQueryInputModeChange('kv') } return !v }) }} className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 border text-xs font-mono bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-400 dark:hover:border-slate-500 transition-colors">
   <svg className="w-2.5 h-2.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
   Add Query
   </button>
   {trQueryPanelOpen && trQueryPanelRect && (() => {
   const addKvParam = () => {
    const k = trStagedQueryKey.trim()
    if (!k) return
    onTrCustomQueryParamsChange((prev) => [...prev, { id: `trqp-${Date.now()}-${Math.random().toString(36).slice(2,6)}`, key: k, value: trStagedQueryValue }])
    onTrStagedQueryKeyChange(''); onTrStagedQueryValueChange(''); onTrQueryPanelOpenChange(false)
   }
   const addRawParams = () => {
    const raw = trStagedQueryRaw.trim()
    if (!raw) return
    const pairs = raw.split('&').map((s) => s.trim()).filter(Boolean)
    const newParams = pairs.map((pair) => {
    const eqIdx = pair.indexOf('=')
    const k = eqIdx === -1 ? pair : pair.slice(0, eqIdx)
    const v = eqIdx === -1 ? '' : pair.slice(eqIdx + 1)
    return { id: `trqp-${Date.now()}-${Math.random().toString(36).slice(2,6)}`, key: decodeURIComponent(k), value: decodeURIComponent(v) }
    }).filter((p) => p.key)
    if (!newParams.length) return
    onTrCustomQueryParamsChange((prev) => [...prev, ...newParams])
    onTrStagedQueryRawChange(''); onTrQueryPanelOpenChange(false)
   }
   return createPortal(
    <div ref={trQueryPanelPortalRef} className="fixed z-[9999] w-[340px] bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-xl" style={{ top: trQueryPanelRect.top, left: trQueryPanelRect.left }}>
    <div className="flex border-b border-gray-200 dark:border-slate-700">
     {[{ id: 'kv', label: 'Key / Value' }, { id: 'raw', label: 'Raw string' }].map((m) => (
     <button key={m.id} type="button" onClick={() => onTrQueryInputModeChange(m.id)} className={`flex-1 px-3 py-1.5 text-[10px] font-mono uppercase tracking-wider transition-colors ${trQueryInputMode === m.id ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400' : 'text-gray-500 dark:text-slate-400 hover:bg-gray-50 dark:hover:bg-slate-800'}`}>{m.label}</button>
     ))}
    </div>
    <div className="p-3 space-y-2">
     {trQueryInputMode === 'kv' ? (
     <div className="flex items-center gap-1.5">
      <input autoFocus type="text" value={trStagedQueryKey} onChange={(e) => onTrStagedQueryKeyChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addKvParam() }} placeholder="key" className="w-[120px] flex-shrink-0 h-[26px] bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs font-mono text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500" />
      <span className="text-gray-400 dark:text-slate-500 font-mono text-xs">=</span>
      <input type="text" value={trStagedQueryValue} onChange={(e) => onTrStagedQueryValueChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addKvParam() }} placeholder="value" className="flex-1 h-[26px] bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs font-mono text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500" />
     </div>
     ) : (
     <div>
      <p className="text-[10px] text-gray-400 dark:text-slate-500 font-mono mb-1.5">Paste a query string, e.g. <span className="text-gray-600 dark:text-slate-300">a=b&amp;c=d</span></p>
      <input autoFocus type="text" value={trStagedQueryRaw} onChange={(e) => onTrStagedQueryRawChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addRawParams() }} placeholder="a=b&c=d" className="w-full h-[26px] bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2 text-xs font-mono text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500" />
     </div>
     )}
    </div>
    <div className="flex items-center justify-end gap-1.5 px-3 py-2 border-t border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-950">
     <button type="button" onClick={trQueryInputMode === 'kv' ? addKvParam : addRawParams} className="h-[26px] px-3 text-xs bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors">Add</button>
    </div>
    </div>
   , document.body)
   })()}
   </span>
  </>)}

  {/* ── Field Display tab (client-side card field toggle + drag-to-reorder) ── */}
  {effectiveActiveTab === 'fieldDisplay' && (<>
   {(fieldDisplayOrder ?? availableVisibleFields).length === 0 ? (
   <span className="text-[10px] text-gray-400 dark:text-slate-500 font-mono italic">No data loaded yet.</span>
   ) : (fieldDisplayOrder ?? availableVisibleFields).map((f, idx) => {
   const orderedList = fieldDisplayOrder ?? availableVisibleFields
   const active = traversalVisibleFields === null || traversalVisibleFields.has(f)
   const toggle = () => {
    if (traversalVisibleFields === null) {
    const next = new Set(orderedList.filter((x) => x !== f))
    onTraversalVisibleFieldsChange(next.size === 0 ? null : next)
    } else {
    const next = new Set(traversalVisibleFields)
    if (next.has(f)) { next.delete(f); onTraversalVisibleFieldsChange(next.size === 0 ? null : next) }
    else { next.add(f); onTraversalVisibleFieldsChange(next.size === orderedList.length ? null : next) }
    }
   }
   const handleDragStart = (e) => {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(idx))
   }
   const handleDrop = (e) => {
    e.preventDefault()
    const fromIdx = parseInt(e.dataTransfer.getData('text/plain'), 10)
    if (isNaN(fromIdx) || fromIdx === idx) return
    const next = [...orderedList]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(idx, 0, moved)
    onFieldDisplayOrderChange(next)
   }
   const handleDragOver = (e) => e.preventDefault()
   return active ? (
    <span
    key={f}
    draggable
    onDragStart={handleDragStart}
    onDrop={handleDrop}
    onDragOver={handleDragOver}
    className="inline-flex items-center gap-1 pl-1.5 pr-1 py-0.5 border text-xs font-mono bg-gray-100 dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-700 dark:text-slate-300 cursor-grab active:cursor-grabbing select-none"
    >
    <svg className="w-2.5 h-2.5 opacity-30 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M4 8h16M4 16h16" /></svg>
    <FieldChipLabel name={f} />
    <button
     type="button"
     onClick={toggle}
     className="opacity-50 hover:opacity-100 transition-opacity ml-0.5"
     aria-label={`Hide ${f}`}
    >
     <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
    </button>
    </span>
   ) : (
    <span
    key={f}
    draggable
    onDragStart={handleDragStart}
    onDrop={handleDrop}
    onDragOver={handleDragOver}
    className="inline-flex items-center gap-1 pl-1.5 pr-1.5 py-0.5 border text-xs font-mono bg-white dark:bg-slate-900 border-gray-200 dark:border-slate-700 text-gray-400 dark:text-slate-500 cursor-grab active:cursor-grabbing select-none"
    >
    <svg className="w-2.5 h-2.5 opacity-30 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M4 8h16M4 16h16" /></svg>
    <button
     type="button"
     onClick={toggle}
     className="line-through hover:text-gray-700 dark:hover:text-slate-300 hover:no-underline transition-colors"
     aria-label={`Show ${f}`}
    >
     <FieldChipLabel name={f} />
    </button>
    <svg className="w-2.5 h-2.5 opacity-60" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
    </span>
   )
   })}
  </>)}

  {/* Per-section clear — trash bin, pinned to the right of the content area */}
  {(() => {
   const clearClick =
   effectiveActiveTab === 'sets'         && trFilterBuilderExpr !== null
    ? () => { onTrFilterBuilderExprChange(null) }
   : effectiveActiveTab === 'where'      && trWhereBuilderExpr !== null
    ? () => { onTrWhereBuilderExprChange(null); onTrStagedWhereClausesChange([]); onTrWhereInternalOpChange('and') }
   : effectiveActiveTab === 'query'      && trCustomQueryParams.length > 0
    ? () => { onTrCustomQueryParamsChange([]) }
   : effectiveActiveTab === 'sort'       && trSortOrder.length > 0
    ? () => { onTrSortOrderChange([]) }
   : effectiveActiveTab === 'fieldDisplay' && traversalVisibleFields !== null
    ? () => { onTraversalVisibleFieldsChange(null) }
   : effectiveActiveTab === 'setsThrough'  && trFilterThroughBuilderExpr !== null
    ? () => { onTrFilterThroughBuilderExprChange(null) }
   : effectiveActiveTab === 'whereThrough' && trWhereThroughBuilderExpr !== null
    ? () => { onTrWhereThroughBuilderExprChange(null); onTrStagedWhereThroughClausesChange([]); onTrWhereThroughInternalOpChange('and') }
   : null
   if (!clearClick) return null
   const labels = { sets: 'Clear set filter', where: 'Clear where filter', query: 'Clear query params', sort: 'Clear sort order', fieldDisplay: 'Reset field display', setsThrough: 'Clear set through filter', whereThrough: 'Clear where through filter' }
   return (
   <button
    type="button"
    onClick={clearClick}
    className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center justify-center w-5 h-5 text-gray-300 dark:text-slate-600 hover:text-rose-500 dark:hover:text-rose-400 transition-colors"
    title={labels[effectiveActiveTab]}
    aria-label={labels[effectiveActiveTab]}
   >
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
    </svg>
   </button>
   )
  })()}

  </div>
 </div>
 )}

 {/* Content: full record fields or traversal cards */}
 {!selectedTraversal ? (
 <ManagedFieldsPanel
 isPopup={isPopup}
 row={displayRecord}
 refKind={itemKind}
 onEdit={onEdit}
 onActivate={onActivate}
 activateLabel={activateLabel}
 onDeactivate={onDeactivate}
 onDelete={onDelete}
 onResolveField={onResolveField}
 onViewRecord={onViewRecord}
 />
 ) : (
<div className={isPopup ? 'flex-1 min-h-0 flex flex-col' : undefined}>
<div className={isPopup ? 'flex-1 min-h-0 overflow-y-auto bg-gray-50 dark:bg-slate-900/60' : undefined}>
{traversalLoading ? (
 <div className="flex items-center justify-center py-8 gap-2">
 <svg className="animate-spin w-4 h-4 text-blue-500" fill="none" viewBox="0 0 24 24">
 <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
 <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
 </svg>
 <span className="text-xs text-gray-400 dark:text-slate-400">Loading {selectedTraversal.label}…</span>
 </div>
 ) : traversalData.length === 0 ? (
 <div className="flex items-center justify-center py-8 text-gray-400 dark:text-slate-500 text-xs">
 No {selectedTraversal.label} found.
 </div>
 ) : (() => {
 // Group items by their _relationMetadata._kind (null / undefined → '' bucket)
 const groups = []
 const kindIndex = new Map()
 for (const item of traversalData) {
  const kind = (selectedTraversal?.isThroughRelation ? item._relationMetadata?._kind : null) ?? ''
  if (!kindIndex.has(kind)) { kindIndex.set(kind, groups.length); groups.push({ kind, items: [] }) }
  groups[kindIndex.get(kind)].items.push(item)
 }
 const hasKinds = groups.some((g) => g.kind !== '')
 const traversalPathTemplate = selectedTraversal?.pathTemplate
 return (
 <div>
  {groups.map((group) => {
  const isCollapsed = collapsedKinds.has(group.kind)
  const toggleCollapse = () => setCollapsedKinds((prev) => {
   const next = new Set(prev)
   if (next.has(group.kind)) next.delete(group.kind); else next.add(group.kind)
   return next
  })
  return (
   <div key={group.kind}>
   {hasKinds && (
    <div className="flex items-center gap-1.5 px-3 pt-5 pb-1.5 bg-gray-50 dark:bg-slate-900/60">
    <span className="text-[10px] font-semibold tracking-wide text-gray-400 dark:text-slate-500 font-mono select-none">
     {group.kind
      ? group.kind.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
      : <span className="italic font-normal">No kind</span>}
    </span>
    <button
     type="button"
     onClick={toggleCollapse}
     className="flex items-center justify-center w-4 h-4 text-gray-300 dark:text-slate-600 hover:text-gray-600 dark:hover:text-slate-300 transition-colors"
     aria-label={isCollapsed ? `Expand ${group.kind || 'ungrouped'}` : `Collapse ${group.kind || 'ungrouped'}`}
     title={isCollapsed ? 'Expand group' : 'Collapse group'}
    >
     <svg className="w-3 h-3 transition-transform" style={{ transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)' }} fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true">
     <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
     </svg>
    </button>
    </div>
   )}
   {!isCollapsed && (
    <div className={`px-3 pb-2 ${hasKinds ? 'pt-0' : 'pt-2'} flex flex-col gap-2 bg-gray-50 dark:bg-slate-900/60`}>
    {(() => {
     const renderCard = (item, idx) => {
      const syntheticItemTemplate = selectedTraversal?.synthetic ? item?._resolveItemPathTemplate : null
      const resolveForItem = onResolveFieldWithTemplate && syntheticItemTemplate
      ? (fieldKey, rows) => onResolveFieldWithTemplate(fieldKey, rows, syntheticItemTemplate)
      : onResolveTraversalField && traversalPathTemplate
      ? (fieldKey, rows) => onResolveTraversalField(fieldKey, rows, traversalPathTemplate)
      : onResolveField
      return (
      <RelatedItemCard
       key={item._id ?? idx}
       item={item}
       itemKind={selectedTraversal?.kind}
       contextRecord={displayRecord}
       contextKind={displayRecord?._kind ?? itemKind}
       copiedId={copiedId}
       onCopyId={onCopyId}
       onEdit={onViewTraversalItem}
       visibleFields={traversalVisibleFields}
       fieldDisplayOrder={fieldDisplayOrder}
       onFetchRelation={onFetchRelation}
       recordTypeLabel={traversalItemTypeLabel}
       onResolveField={resolveForItem}
       onViewRecord={onViewRecord}
       forceExpanded={selectedTraversal?.synthetic && traversalData.length === 1}
        isThroughRelation={!!selectedTraversal?.isThroughRelation}
        renderPopup={renderItemPopup ? (it, onClose) => renderItemPopup(it, selectedTraversal, onClose) : undefined}
      />
      )
     }
     if (!isReactionTraversal) return group.items.map(renderCard)

     // Reactions: nest an item under the parent whose _children references it (tapp://…/{id}),
     // when both are present in the response.
     const byId = new Map(group.items.filter((it) => it._id != null).map((it) => [it._id, it]))
     const parentOf = new Map()
     const childrenOf = new Map()
     for (const item of group.items) {
      const kids = []
      for (const uri of getTappRefUris(item._children) ?? []) {
       const child = byId.get(parseTappUri(uri)?.recordId)
       if (!child || child === item || parentOf.has(child._id)) continue
       // skip links that would create a cycle (child is already an ancestor of item)
       let anc = item
       while (anc && anc !== child) anc = parentOf.get(anc._id)
       if (anc === child) continue
       parentOf.set(child._id, item)
       kids.push(child)
      }
      childrenOf.set(item, kids)
     }
     const renderNode = (item, idx) => {
      const kids = childrenOf.get(item) ?? []
      return (
      <div key={item._id ?? idx} className="flex flex-col gap-2">
       {renderCard(item, idx)}
       {kids.length > 0 && (
       <div className="flex flex-col gap-2 ml-5">
        {kids.map((child, ci) => (
        <div key={child._id} className="relative pl-5">
         {/* connector: vertical trunk from the parent (stops at the elbow for the last child) + horizontal branch */}
         <span aria-hidden="true" className={`absolute left-0 -top-2 w-px bg-gray-300 dark:bg-slate-600 ${ci === kids.length - 1 ? 'h-7' : 'h-[calc(100%+0.5rem)]'}`} />
         <span aria-hidden="true" className="absolute left-0 top-5 w-5 h-px bg-gray-300 dark:bg-slate-600" />
         {renderNode(child, ci)}
        </div>
        ))}
       </div>
       )}
      </div>
      )
     }
     return group.items.filter((it) => !parentOf.has(it._id)).map(renderNode)
    })()}
    </div>
   )}
   </div>
  )
  })}
 </div>
 )
 })()}
 </div>
 {!selectedTraversal?.synthetic && (
 <div className="flex items-center gap-2 px-4 pt-2 pb-2.5 border-t border-gray-100 dark:border-slate-800/70 bg-white dark:bg-slate-950 flex-shrink-0">
 {/* Action buttons — left */}
 <div className="flex items-center gap-1.5">
 {onAddItem && (
 <button
 onClick={onAddItem}
 disabled={traversalLoading}
 className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 border border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
 title={`Add to ${selectedTraversal?.label}`}
 >
 <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
 </svg>
 Add
 </button>
 )}
 {onUpdateAll && (
 <button
 onClick={onUpdateAll}
 disabled={traversalLoading}
 className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 border border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
 title={`Update all ${selectedTraversal?.label}`}
 >
 <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z" />
 </svg>
 Update All
 </button>
 )}
 {onDeleteAll && (
 <button
 onClick={onDeleteAll}
 disabled={traversalLoading}
 className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 border border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
 title={`Delete all ${selectedTraversal?.label}`}
 >
 <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
 </svg>
 Delete All
 </button>
 )}
 </div>
 {/* Pagination — right */}
 <div className="ml-auto flex items-center gap-1.5">
 <button
 onClick={onTraversalPrev}
 disabled={traversalPage === 0 || traversalLoading}
 className="px-2.5 py-1 text-xs bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 border border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600 text-gray-600 dark:text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
 >
 Previous
 </button>
 <span className="text-[10px] text-gray-400 dark:text-slate-500 font-mono">page {traversalPage + 1}</span>
 <button
 onClick={onTraversalNext}
 disabled={!traversalHasNextPage || traversalLoading}
 className="px-2.5 py-1 text-xs bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 border border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600 text-gray-600 dark:text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
 >
 Next
 </button>
 </div>
 </div>
 )}
 </div>
 )}
 </div>
 </>
 )
}

function timeAgo(dateStr) {
 if (!dateStr) return '—'
 const diff = Date.now() - new Date(dateStr).getTime()
 if (diff < 0) return fmt(dateStr)
 const s = Math.floor(diff / 1000)
 if (s < 60) return `${s}s ago`
 const m = Math.floor(s / 60)
 if (m < 60) return `${m}m ago`
 const h = Math.floor(m / 60)
 if (h < 24) return `${h}h ago`
 const d = Math.floor(h / 24)
 if (d < 30) return `${d}d ago`
 const mo = Math.floor(d / 30)
 if (mo < 12) return `${mo}mo ago`
 return `${Math.floor(mo / 12)}y ago`
}

const RELATIVE_DATE_KEYS = new Set(['_updatedDateTime', '_createdDateTime', '_lastUpdatedDateTime'])

function fmt(dateStr) {
 if (!dateStr) return '—'
 return new Date(dateStr).toLocaleString(undefined, {
 dateStyle: 'medium',
 timeStyle: 'short',
 })
}

// Builds the `renderViewPopup(record, depth, onClose)` that lets an edit pop-up stack a view pop-up on top of itself.
function renderRelatedViewPopup(gridProps) {
  if (!gridProps.onFetchRelatedRecord) return undefined
  return (record, depth, onClose) => (
    <RelatedItemPopup item={record} traversal={null} depth={depth} onClose={onClose} gridProps={gridProps} />
  )
}

// Pop-up for a related item opened from a traversal card: the item gets its own tabs (record + its related
// resources), loaded on demand, exactly as if it were expanded from its own resource table.
function RelatedItemPopup({ item, traversal, depth, onClose, gridProps }) {
  const { onFetchRelatedRecord, popupRowActions } = gridProps
  const api = useApiClient()
  const [loaded, setLoaded] = useState(null) // { record, navItem } once fetched
  const [editing, setEditing] = useState(false) // edit pop-up stacked on top of this view pop-up
  const id = item._id ?? item.id
  const subResource = traversal?.subResource

  useEffect(() => {
    if (!id) return undefined
    let cancelled = false
    onFetchRelatedRecord(id, subResource)
      .then((result) => { if (!cancelled && result?.record) setLoaded(result) })
      .catch(() => { /* keep the data already on the card */ })
    return () => { cancelled = true }
  }, [id, subResource, onFetchRelatedRecord])

  const record = useMemo(() => {
    if (loaded?.record) return loaded.record
    const { _relationMetadata, _resolveItemPathTemplate, ...base } = item // eslint-disable-line no-unused-vars
    return base
  }, [loaded, item])
  const data = useMemo(() => [record], [record])
  const navItem = loaded?.navItem ?? null
  const itemTemplate = navItem?.itemPathTemplate ?? item._resolveItemPathTemplate ?? null
  const { onResolveFieldWithTemplate } = gridProps

  const canDelete = !!(navItem?.itemPathTemplate && navItem?.itemMethods?.includes('delete') && popupRowActions?.onRowDelete)
  const canActivate = !!(navItem?.itemSchemaProps?.['_validFromDateTime'] && navItem?.itemPathTemplate && navItem?.itemMethods?.includes('patch') && popupRowActions?.onRowActivate)
  const canDeactivate = !!(navItem?.itemSchemaProps?.['_validUntilDateTime'] && navItem?.itemPathTemplate && navItem?.itemMethods?.includes('patch') && popupRowActions?.onRowDeactivate)
  const canEdit = !!navItem?.itemPathTemplate
  const refreshLoaded = () => { onFetchRelatedRecord(id, subResource).then((result) => { if (result?.record) setLoaded(result) }).catch(() => {}) }

  return createPortal(
    <>
    <DataGrid
      {...gridProps}
      popupOnly
      popupDepth={depth}
      onPopupClose={onClose}
      columns={[]}
      data={data}
      traversals={navItem?.children ?? []}
      itemKind={navItem?.kind ?? traversal?.kind ?? null}
      onRowClick={canEdit ? () => setEditing(true) : undefined}
      onRowDelete={canDelete ? async (row) => { await popupRowActions.onRowDelete(row, navItem); onClose() } : undefined}
      onRowActivate={canActivate ? async (row) => {
        await popupRowActions.onRowActivate(row, navItem)
        onFetchRelatedRecord(id, subResource).then((result) => { if (result?.record) setLoaded(result) }).catch(() => {})
      } : undefined}
      onRowDeactivate={canDeactivate ? async (row) => {
        await popupRowActions.onRowDeactivate(row, navItem)
        onFetchRelatedRecord(id, subResource).then((result) => { if (result?.record) setLoaded(result) }).catch(() => {})
      } : undefined}
      onResolveField={itemTemplate && onResolveFieldWithTemplate ? (fieldKey, rows) => onResolveFieldWithTemplate(fieldKey, rows, itemTemplate) : undefined}
    />
    {editing && navItem && (
      <ItemEditModal
        navItem={navItem}
        initialRecord={record}
        api={api}
        onClose={() => setEditing(false)}
        onSaved={refreshLoaded}
        popupDepth={depth + 1}
        onFetchRelatedRecord={onFetchRelatedRecord}
        onResolveField={itemTemplate && onResolveFieldWithTemplate ? (fieldKey, rows) => onResolveFieldWithTemplate(fieldKey, rows, itemTemplate) : undefined}
        renderViewPopup={renderRelatedViewPopup(gridProps)}
      />
    )}
    </>,
    document.body
  )
}

export { renderRelatedViewPopup }

export default function DataGrid({ columns, data, loading, error, onRefresh, onRowClick, hasValidityDates, onRowDelete, onRowActivate, onRowDeactivate, popupRowActions = null, sortOrder, onSetSortColumn, traversals, onFetchItem, onFetchTraversal, onTraversalPost, onTraversalOpenCreate, onTraversalDeleteAll, onTraversalPatchAll, onFetchRelatedRecord, onTraversalRelateToList, onResolveField, onResolveTraversalField, onResolveFieldWithTemplate, onColumnDeselectField, onColumnHideField, onColumnApplyFilter, selectedRowIds = null, onToggleRowSelect, onToggleAllRowsSelect, externalRefreshKey = 0, relateTraversalIds = null, itemKind = null, popupOnly = false, onPopupClose, popupDepth = 0, onPopupStateChange }) {
  const [copiedId, setCopiedId] = useState(null)
 const resetCopyTimerRef = useRef(null)
 const [tooltip, setTooltip] = useState(null)
 const [hoveredRow, setHoveredRow] = useState(null)
 const [colTooltip, setColTooltip] = useState(null)
 const [openColumnMenuKey, setOpenColumnMenuKey] = useState(null)
 const [expandedRowId, setExpandedRowId] = useState(popupOnly ? (data?.[0]?._id ?? 0) : null)
 const [panelPopupOpen, setPanelPopupOpen] = useState(popupOnly)
 const columnMenuRef = useRef(null)

 // "Show Fields" (reference columns): extra fields of the referenced records shown next to each chip's kind
 const [refFieldKeysByCol, setRefFieldKeysByCol] = useState({}) // colKey -> string[]
 const [showFieldsDialog, setShowFieldsDialog] = useState(null) // { colKey, loading, fields, selected:Set }
 const showFieldsRef = useRef(null)

 // Column reorder state
 const [colOrder, setColOrder] = useState(() => columns.map((c) => c.key))
 const dragColRef = useRef(null) // key being dragged
 const dragOverColRef = useRef(null) // key of the current drop target
 const didDragRef = useRef(false) // true if a real drag happened (suppress sort click)
 const [dragOverKey, setDragOverKey] = useState(null) // for drop-indicator styling

 // Keep colOrder in sync when columns prop changes (fields added/removed)
 useEffect(() => {
 setColOrder((prev) => {
 const incoming = columns.map((c) => c.key)
 // If we switched to a completely different resource shape, reset order.
 const hasOverlap = prev.some((k) => incoming.includes(k))
 if (!hasOverlap) return incoming

 // Keep previous order entries so temporarily hidden columns retain position.
 const added = incoming.filter((k) => !prev.includes(k))
 if (added.length === 0) return prev
 // Place each new column right after the column that precedes it in the derived order
 // (so pinned columns like _listId/_entityId stay next to _id instead of landing last).
 const next = [...prev]
 for (const k of added) {
 const i = incoming.indexOf(k)
 next.splice(i > 0 ? next.indexOf(incoming[i - 1]) + 1 : 0, 0, k)
 }
 return next
 })
 }, [columns])

 // Derive ordered columns for rendering
 const orderedColumns = colOrder
 .map((key) => columns.find((c) => c.key === key))
 .filter(Boolean)

 // Drag handlers
 const handleColDragStart = (e, key) => {
 dragColRef.current = key
 didDragRef.current = false
 e.dataTransfer.effectAllowed = 'move'
 // Minimal ghost — browser default is fine; just suppress the large table ghost
 e.dataTransfer.setData('text/plain', key)
 }
 const handleColDragEnter = (e, key) => {
 e.preventDefault()
 if (key === dragColRef.current) return
 dragOverColRef.current = key
 setDragOverKey(key)
 didDragRef.current = true
 }
 const handleColDragOver = (e) => {
 e.preventDefault()
 e.dataTransfer.dropEffect = 'move'
 }
 const handleColDrop = (e, key) => {
 e.preventDefault()
 const from = dragColRef.current
 if (!from || from === key) return
 setColOrder((prev) => {
 const next = [...prev]
 const fromIdx = next.indexOf(from)
 const toIdx = next.indexOf(key)
 if (fromIdx === -1 || toIdx === -1) return prev
 next.splice(fromIdx, 1)
 next.splice(toIdx, 0, from)
 return next
 })
 dragColRef.current = null
 dragOverColRef.current = null
 setDragOverKey(null)
 }
 const handleColDragEnd = () => {
 dragColRef.current = null
 dragOverColRef.current = null
 setDragOverKey(null)
 }
 const [pendingDeleteRow, setPendingDeleteRow] = useState(null)
 const [pendingActivateRow, setPendingActivateRow] = useState(null)
 const [pendingDeactivateRow, setPendingDeactivateRow] = useState(null)

 // Column resize state — keyed by column key, pixel widths
 const [colWidths, setColWidths] = useState({})
 const colResizingRef = useRef(null) // { key, startX, startW }
 const theadRowRef = useRef(null)
 const scrollElRef = useRef(null) // holds the scroll container DOM node

 function handleColResizeStart(e, key) {
   e.preventDefault()
   e.stopPropagation()

   // Read only the target column's current rendered width from the DOM.
   const th = e.currentTarget.closest('th')
   const startW = th ? th.getBoundingClientRect().width : (colWidths[key] ?? 120)
   const startX = e.clientX
   colResizingRef.current = { key, startX, startW }

   document.body.style.cursor = 'col-resize'
   document.body.style.userSelect = 'none'

   function onMove(ev) {
     const { key: k, startX: sx, startW: sw } = colResizingRef.current
     const newW = Math.max(60, sw + ev.clientX - sx)
     setColWidths((prev) => ({ ...prev, [k]: newW }))
   }
   function onUp() {
     document.removeEventListener('mousemove', onMove)
     document.removeEventListener('mouseup', onUp)
     document.body.style.cursor = ''
     document.body.style.userSelect = ''
     colResizingRef.current = null
   }
   document.addEventListener('mousemove', onMove)
   document.addEventListener('mouseup', onUp)
 }

 // When columns are shown/hidden, reset all stored widths so the table
 // reflows naturally with table-layout: auto instead of keeping stale
 // px values that can make the table wider than the container.
 useEffect(() => {
   if (colResizingRef.current) return // don't reset mid-drag
   setColWidths({})
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [orderedColumns.map((c) => c.key).join(',')])

 const scrollRoRef = useRef(null)
 const scrollContainerRef = useCallback((el) => {
 scrollElRef.current = el
 if (scrollRoRef.current) { scrollRoRef.current.disconnect(); scrollRoRef.current = null }
 if (!el) return
 el.style.setProperty('--cw', el.clientWidth + 'px')
 const ro = new ResizeObserver(() => el.style.setProperty('--cw', el.clientWidth + 'px'))
 ro.observe(el)
 scrollRoRef.current = ro
 }, [])

 // Traversal / full-record expansion state
 const [fullRecord, setFullRecord] = useState(null)
 const [fullRecordLoading, setFullRecordLoading] = useState(false)
 const [selectedTraversal, setSelectedTraversal] = useState(null)
 const [traversalData, setTraversalData] = useState([])
 const [traversalLoading, setTraversalLoading] = useState(false)
 const [traversalPage, setTraversalPage] = useState(0)
 const [traversalActionModal, setTraversalActionModal] = useState(null) // { type: 'post'|'patch' }
 const [traversalDeleteAllPending, setTraversalDeleteAllPending] = useState(false)
 const [traversalActionLoading, setTraversalActionLoading] = useState(false)
 const [traversalActionError, setTraversalActionError] = useState(null)
 const [traversalRefreshKey, setTraversalRefreshKey] = useState(0)
 const [relatedRecordModal, setRelatedRecordModal] = useState(null) // null | { loading, record, navItem, error }
 // Traversal advanced toolbar state (lifted, passed down to ExpandedRowPanel)
 const [trActiveFilterTab, setTrActiveFilterTab] = useState(null)
 const [trTabDropdownOpen, setTrTabDropdownOpen] = useState(false)
 const [trFilterBuilderExpr, setTrFilterBuilderExpr] = useState(null)
 const [trWhereBuilderExpr, setTrWhereBuilderExpr] = useState(null)
 const [trStagedWhereClauses, setTrStagedWhereClauses] = useState([])
 const [trWhereInternalOp, setTrWhereInternalOp] = useState('and')
 const [trStagedSetKeys, setTrStagedSetKeys] = useState([])
 const [trStagedSetMeta, setTrStagedSetMeta] = useState({})
 const [trSetsInternalOp, setTrSetsInternalOp] = useState('or')
 const [trSetsDropdownOpen, setTrSetsDropdownOpen] = useState(false)
 const [trWhereClauseOpen, setTrWhereClauseOpen] = useState(false)
 const [trWhereFieldSearch, setTrWhereFieldSearch] = useState('')
 const [trWhereFieldHighlight, setTrWhereFieldHighlight] = useState(-1)
 const [trSortOrder, setTrSortOrder] = useState([])
 const [trSortFieldDropdownOpen, setTrSortFieldDropdownOpen] = useState(false)
 const [trSortFieldSearch, setTrSortFieldSearch] = useState('')
 const [trSortFieldHighlight, setTrSortFieldHighlight] = useState(-1)
 const [trVisibleFields, setTrVisibleFields] = useState(null)
 // query tab
 const [trCustomQueryParams, setTrCustomQueryParams] = useState([])
 const [trQueryPanelOpen, setTrQueryPanelOpen] = useState(false)
 const [trStagedQueryKey, setTrStagedQueryKey] = useState('')
 const [trStagedQueryValue, setTrStagedQueryValue] = useState('')
 const [trStagedQueryRaw, setTrStagedQueryRaw] = useState('')
 const [trQueryInputMode, setTrQueryInputMode] = useState('kv')
 // through-filter state: set-through (relation-object set filter)
 const [trFilterThroughBuilderExpr, setTrFilterThroughBuilderExpr] = useState(null)
 const [trStagedSetThroughKeys, setTrStagedSetThroughKeys] = useState([])
 const [trStagedSetThroughMeta, setTrStagedSetThroughMeta] = useState({})
 const [trSetsThroughInternalOp, setTrSetsThroughInternalOp] = useState('or')
 const [trSetsThroughDropdownOpen, setTrSetsThroughDropdownOpen] = useState(false)
 const trSetsThroughDropdownRef = useRef(null)
 const trSetsThroughDropdownPortalRef = useRef(null)
 const [trSetsThroughDropdownRect, setTrSetsThroughDropdownRect] = useState(null)
 // through-filter state: where-through (relation-object where filter)
 const [trWhereThroughBuilderExpr, setTrWhereThroughBuilderExpr] = useState(null)
 const [trStagedWhereThroughClauses, setTrStagedWhereThroughClauses] = useState([])
 const [trWhereThroughInternalOp, setTrWhereThroughInternalOp] = useState('and')
 const [trWhereThroughClauseOpen, setTrWhereThroughClauseOpen] = useState(false)
 const [trWhereThroughFieldSearch, setTrWhereThroughFieldSearch] = useState('')
 const [trWhereThroughFieldHighlight, setTrWhereThroughFieldHighlight] = useState(-1)
 const trWhereThroughClausePanelRef = useRef(null)
 const [trWhereThroughClausePanelRect, setTrWhereThroughClausePanelRect] = useState(null)
 // Traversal card filter state (card-level field display toggle + display order)
 const [traversalVisibleFields, setTraversalVisibleFields] = useState(null) // null = all, or Set<string>
 const [fieldDisplayOrder, setFieldDisplayOrder] = useState(null) // null = not yet seeded, or string[]
 const api = useApiClient()
 const popupGridProps = { onFetchTraversal, onTraversalPost, onTraversalDeleteAll, onTraversalPatchAll, onFetchRelatedRecord, onResolveTraversalField, onResolveFieldWithTemplate, popupRowActions }
 const hasTraversals = traversals?.length > 0
 const expandedRow = data?.find((r, i) => (r._id ?? i) === expandedRowId) ?? null
 const visibleSelectableIds = data
 .map((row) => row?._id ?? row?.id)
 .filter((id) => id !== null && id !== undefined)
 const selectedVisibleCount = selectedRowIds
 ? visibleSelectableIds.filter((id) => selectedRowIds.has(id)).length
 : 0
 const allVisibleSelected = visibleSelectableIds.length > 0 && selectedVisibleCount === visibleSelectableIds.length
 const isSelectionEnabled = !!onToggleRowSelect

 // Reset expansion state when the expanded row changes
 useEffect(() => {
 setFullRecord(null)
 setFullRecordLoading(false)
 setSelectedTraversal(null)
 setTraversalData([])
 setTraversalPage(0)
 setFieldDisplayOrder(null)
 setPanelPopupOpen(popupOnly)
 }, [expandedRowId])

 useEffect(() => {
   onPopupStateChange?.(panelPopupOpen || popupOnly)
 }, [panelPopupOpen, popupOnly, onPopupStateChange])

 // Fetch the full record (no fieldset) when a row is expanded
 useEffect(() => {
 if (!expandedRowId || !onFetchItem) return undefined
 const expandedRow = data.find((r, i) => (r._id ?? i) === expandedRowId)
 if (!expandedRow) return undefined
 let cancelled = false
 setFullRecordLoading(true)
 onFetchItem(expandedRow)
 .then((rec) => { if (!cancelled && rec) setFullRecord(rec) })
 .catch(() => { /* fall back to list data */ })
 .finally(() => { if (!cancelled) setFullRecordLoading(false) })
 return () => { cancelled = true }
 // data intentionally omitted — refetch only when row identity changes
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [expandedRowId, onFetchItem])

 // Fetch related items when a traversal is selected or page changes
 useEffect(() => {
 if (!selectedTraversal || !expandedRowId) return undefined
 let cancelled = false
 setTraversalLoading(true)
 setTraversalData([])
 if (selectedTraversal.synthetic) {
 // Synthetic traversal: fetch a single record by its related ID field
 if (!onFetchRelatedRecord || !selectedTraversal.fieldValue) {
 setTraversalLoading(false)
 return undefined
 }
 onFetchRelatedRecord(selectedTraversal.fieldValue)
 .then((result) => {
 if (cancelled) return
 if (!result?.record) {
 setTraversalData([])
 return
 }
 setTraversalData([
 {
 ...result.record,
 _resolveItemPathTemplate: result?.navItem?.itemPathTemplate ?? null,
 },
 ])
 })
 .catch(() => { if (!cancelled) setTraversalData([]) })
 .finally(() => { if (!cancelled) setTraversalLoading(false) })
 return () => { cancelled = true }
 }
 if (!onFetchTraversal) {
 setTraversalLoading(false)
 return undefined
 }
 const row = data?.find((r, i) => (r._id ?? i) === expandedRowId)
 if (!row) {
 setTraversalLoading(false)
 return undefined
 }
 onFetchTraversal(row, selectedTraversal.pathTemplate, traversalPage, TRAVERSAL_PAGE_SIZE, {
 filterBuilderExpr: trFilterBuilderExpr,
 whereBuilderExpr: trWhereBuilderExpr,
 sortOrder: trSortOrder,
 customQueryParams: trCustomQueryParams,
 filterThroughBuilderExpr: trFilterThroughBuilderExpr,
 whereThroughBuilderExpr: trWhereThroughBuilderExpr,
 })
 .then((items) => { if (!cancelled) setTraversalData(Array.isArray(items) ? items : []) })
 .catch(() => { if (!cancelled) setTraversalData([]) })
 .finally(() => { if (!cancelled) setTraversalLoading(false) })
 return () => { cancelled = true }
 // data intentionally omitted
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [selectedTraversal, traversalPage, expandedRowId, onFetchTraversal, traversalRefreshKey, externalRefreshKey, onFetchRelatedRecord, trFilterBuilderExpr, trWhereBuilderExpr, trSortOrder, trCustomQueryParams, trFilterThroughBuilderExpr, trWhereThroughBuilderExpr])

 const shortId = (id) => {
 if (!id) return '—'
 if (id.length <= 14) return id
 return `${id.slice(0, 6)}...${id.slice(-4)}`
 }

 // Lookup results for tapp:// reference cells; reset whenever the page data changes.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 const refLookupCache = useMemo(() => new Map(), [data])

 // Opens the record behind a reference chip in the related-record modal.
 const viewRecord = onFetchRelatedRecord ? (record) => {
 const id = record?._id ?? record?.id
 if (!id) return
 setRelatedRecordModal({ loading: true, record: null, navItem: null, error: null })
 onFetchRelatedRecord(id)
 .then((result) => setRelatedRecordModal({ loading: false, record: result?.record ?? null, navItem: result?.navItem ?? null, error: result ? null : 'Record not found' }))
 .catch((err) => setRelatedRecordModal({ loading: false, record: null, navItem: null, error: err?.message ?? 'Not found' }))
 } : undefined

 const copyId = async (e, value) => {
 e.stopPropagation()
 try {
 await navigator.clipboard.writeText(value)
 setCopiedId(value)
 if (resetCopyTimerRef.current) {
 clearTimeout(resetCopyTimerRef.current)
 }
 resetCopyTimerRef.current = setTimeout(() => {
 setCopiedId(null)
 }, 1800)
 } catch {
 // clipboard permission can be denied
 }
 }

 useEffect(() => {
 return () => {
 if (resetCopyTimerRef.current) {
 clearTimeout(resetCopyTimerRef.current)
 }
 }
 }, [])

 useEffect(() => {
 if (!showFieldsDialog) return undefined
 const handler = (e) => {
 if (showFieldsRef.current && !showFieldsRef.current.contains(e.target)) setShowFieldsDialog(null)
 }
 document.addEventListener('mousedown', handler)
 return () => document.removeEventListener('mousedown', handler)
 }, [showFieldsDialog])

 // `_entityId` / `_listId` columns hold plain ids; their chips are described by the row's metadata fields.
 const isRelatedIdColumn = (key) => key === '_entityId' || key === '_listId'

 // True when the column renders reference chips: plain related ids, or tapp:// references in every non-empty value.
 const isRefColumn = (key) => {
 if (isRelatedIdColumn(key)) return data.some((row) => typeof row[key] === 'string' && row[key] !== '')
 let hasRef = false
 for (const row of data) {
 const v = row[key]
 if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) continue
 if (!getTappRefUris(v)) return false
 hasRef = true
 }
 return hasRef
 }

 // Collects the fields available on the records referenced by a column, then opens the field picker.
 const openShowFields = (colKey) => {
 setOpenColumnMenuKey(null)
 setShowFieldsDialog({ colKey, loading: true, fields: [], selected: new Set(refFieldKeysByCol[colKey] ?? []) })
 const lookups = data.flatMap((row) => {
 if (isRelatedIdColumn(colKey)) return [Promise.resolve(getRelatedIdMetadata(colKey, row) ?? [])]
 const uris = getTappRefUris(row[colKey])
 return uris ? [loadRefObjects(refLookupCache, onResolveField, row, colKey, uris)] : []
 })
 Promise.all(lookups).then((lists) => {
 const fields = collectChipFields(lists.flat())
 setShowFieldsDialog((prev) => (prev?.colKey === colKey ? { ...prev, loading: false, fields } : prev))
 })
 }

 useEffect(() => {
 if (openColumnMenuKey === null) return undefined
 const handler = (e) => {
 if (columnMenuRef.current && !columnMenuRef.current.contains(e.target)) {
 setOpenColumnMenuKey(null)
 }
 }
 document.addEventListener('mousedown', handler)
 return () => document.removeEventListener('mousedown', handler)
 }, [openColumnMenuKey])

 // Expanded-row panel (tabs + record / traversal content); shared by the table rows and the pop-up-only mode.
 const renderExpandedPanel = (row) => (
 <ExpandedRowPanel
 isPopup={panelPopupOpen}
 onTogglePopup={() => (popupOnly ? onPopupClose?.() : setPanelPopupOpen((v) => !v))}
 popupDepth={popupDepth}
 renderItemPopup={onFetchRelatedRecord ? (item, traversal, onClose) => (
   <RelatedItemPopup item={item} traversal={traversal} depth={panelPopupOpen ? popupDepth + 1 : popupDepth} onClose={onClose} gridProps={popupGridProps} />
 ) : undefined}
 row={row}
 itemKind={itemKind}
 fullRecord={fullRecord}
 fullRecordLoading={fullRecordLoading}
 traversals={traversals}
 selectedTraversal={selectedTraversal}
 onSelectTraversal={(t) => {
 setSelectedTraversal(t)
 setTraversalPage(0)
 setTraversalVisibleFields(null)
 setTraversalData([])
 setFieldDisplayOrder(null)
 }}
 traversalData={traversalData}
 traversalLoading={traversalLoading}
 traversalPage={traversalPage}
 traversalHasNextPage={traversalData.length === TRAVERSAL_PAGE_SIZE}
 onTraversalPrev={() => setTraversalPage((p) => Math.max(0, p - 1))}
 onTraversalNext={() => setTraversalPage((p) => p + 1)}
 onAddItem={
 (onTraversalRelateToList && relateTraversalIds?.has(selectedTraversal?.pathTemplate))
 ? () => onTraversalRelateToList(expandedRow, selectedTraversal)
 : selectedTraversal?.methods?.includes('post') && (onTraversalOpenCreate || onTraversalPost)
 ? () => {
 if (onTraversalOpenCreate) {
 onTraversalOpenCreate(expandedRow, selectedTraversal)
 } else {
 setTraversalActionModal({ type: 'post', body: '{\n \n}' })
 }
 }
 : undefined
 }
 onUpdateAll={selectedTraversal?.methods?.includes('patch') && onTraversalPatchAll ? () => setTraversalActionModal({ type: 'patch', body: '{\n \n}' }) : undefined}
 onDeleteAll={selectedTraversal?.methods?.includes('delete') && onTraversalDeleteAll ? () => setTraversalDeleteAllPending(true) : undefined}
 copiedId={copiedId}
 onCopyId={(id) => {
 navigator.clipboard.writeText(id).catch(() => {})
 setCopiedId(id)
 if (resetCopyTimerRef.current) clearTimeout(resetCopyTimerRef.current)
 resetCopyTimerRef.current = setTimeout(() => setCopiedId(null), 1800)
 }}
 onEdit={onRowClick ? () => onRowClick(row) : undefined}
 onActivate={onRowActivate ? () => setPendingActivateRow(row) : undefined}
 activateLabel={onRowActivate && row._validFromDateTime && row._validUntilDateTime ? 'Reactivate' : 'Activate'}
 onDeactivate={onRowDeactivate && computeRowStatus(row) === 'active' ? () => setPendingDeactivateRow(row) : undefined}
 onDelete={onRowDelete ? () => setPendingDeleteRow(row) : undefined}
 onViewTraversalItem={onFetchRelatedRecord ? (item) => {
 const id = item._id ?? item.id
 if (id) {
 setRelatedRecordModal({ loading: true, record: null, navItem: null, error: null })
 onFetchRelatedRecord(id, selectedTraversal?.subResource)
 .then((result) => setRelatedRecordModal({ loading: false, record: result?.record ?? item, navItem: result?.navItem ?? null, error: null }))
 .catch(() => setRelatedRecordModal({ loading: false, record: item, navItem: null, error: null }))
 } else {
 setRelatedRecordModal({ loading: false, record: item, navItem: null, error: null })
 }
 } : undefined}
 trActiveFilterTab={trActiveFilterTab}
 onTrActiveFilterTabChange={setTrActiveFilterTab}
 trTabDropdownOpen={trTabDropdownOpen}
 onTrTabDropdownOpenChange={setTrTabDropdownOpen}
 trFilterBuilderExpr={trFilterBuilderExpr}
 onTrFilterBuilderExprChange={(v) => { setTrFilterBuilderExpr(typeof v === 'function' ? v(trFilterBuilderExpr) : v); setTraversalPage(0) }}
 trWhereBuilderExpr={trWhereBuilderExpr}
 onTrWhereBuilderExprChange={(v) => { setTrWhereBuilderExpr(typeof v === 'function' ? v(trWhereBuilderExpr) : v); setTraversalPage(0) }}
 trStagedWhereClauses={trStagedWhereClauses}
 onTrStagedWhereClausesChange={setTrStagedWhereClauses}
 trWhereInternalOp={trWhereInternalOp}
 onTrWhereInternalOpChange={setTrWhereInternalOp}
 trStagedSetKeys={trStagedSetKeys}
 onTrStagedSetKeysChange={setTrStagedSetKeys}
 trStagedSetMeta={trStagedSetMeta}
 onTrStagedSetMetaChange={setTrStagedSetMeta}
 trSetsInternalOp={trSetsInternalOp}
 onTrSetsInternalOpChange={setTrSetsInternalOp}
 trSetsDropdownOpen={trSetsDropdownOpen}
 onTrSetsDropdownOpenChange={setTrSetsDropdownOpen}
 trWhereClauseOpen={trWhereClauseOpen}
 onTrWhereClauseOpenChange={setTrWhereClauseOpen}
 trWhereFieldSearch={trWhereFieldSearch}
 onTrWhereFieldSearchChange={setTrWhereFieldSearch}
 trWhereFieldHighlight={trWhereFieldHighlight}
 onTrWhereFieldHighlightChange={setTrWhereFieldHighlight}
 trSortOrder={trSortOrder}
 onTrSortOrderChange={(v) => { setTrSortOrder(typeof v === 'function' ? v(trSortOrder) : v); setTraversalPage(0) }}
 trSortFieldDropdownOpen={trSortFieldDropdownOpen}
 onTrSortFieldDropdownOpenChange={setTrSortFieldDropdownOpen}
 trSortFieldSearch={trSortFieldSearch}
 onTrSortFieldSearchChange={setTrSortFieldSearch}
 trSortFieldHighlight={trSortFieldHighlight}
 onTrSortFieldHighlightChange={setTrSortFieldHighlight}
 trVisibleFields={trVisibleFields}
 onTrVisibleFieldsChange={setTrVisibleFields}
 trCustomQueryParams={trCustomQueryParams}
 onTrCustomQueryParamsChange={(v) => { setTrCustomQueryParams(typeof v === 'function' ? v(trCustomQueryParams) : v); setTraversalPage(0) }}
 trQueryPanelOpen={trQueryPanelOpen}
 onTrQueryPanelOpenChange={setTrQueryPanelOpen}
 trStagedQueryKey={trStagedQueryKey}
 onTrStagedQueryKeyChange={setTrStagedQueryKey}
 trStagedQueryValue={trStagedQueryValue}
 onTrStagedQueryValueChange={setTrStagedQueryValue}
 trStagedQueryRaw={trStagedQueryRaw}
 onTrStagedQueryRawChange={setTrStagedQueryRaw}
 trQueryInputMode={trQueryInputMode}
 onTrQueryInputModeChange={setTrQueryInputMode}
 trFilterThroughBuilderExpr={trFilterThroughBuilderExpr}
 onTrFilterThroughBuilderExprChange={(v) => { setTrFilterThroughBuilderExpr(typeof v === 'function' ? v(trFilterThroughBuilderExpr) : v); setTraversalPage(0) }}
 trStagedSetThroughKeys={trStagedSetThroughKeys}
 onTrStagedSetThroughKeysChange={setTrStagedSetThroughKeys}
 trStagedSetThroughMeta={trStagedSetThroughMeta}
 onTrStagedSetThroughMetaChange={setTrStagedSetThroughMeta}
 trSetsThroughInternalOp={trSetsThroughInternalOp}
 onTrSetsThroughInternalOpChange={setTrSetsThroughInternalOp}
 trSetsThroughDropdownOpen={trSetsThroughDropdownOpen}
 onTrSetsThroughDropdownOpenChange={setTrSetsThroughDropdownOpen}
 trWhereThroughBuilderExpr={trWhereThroughBuilderExpr}
 onTrWhereThroughBuilderExprChange={(v) => { setTrWhereThroughBuilderExpr(typeof v === 'function' ? v(trWhereThroughBuilderExpr) : v); setTraversalPage(0) }}
 trStagedWhereThroughClauses={trStagedWhereThroughClauses}
 onTrStagedWhereThroughClausesChange={setTrStagedWhereThroughClauses}
 trWhereThroughInternalOp={trWhereThroughInternalOp}
 onTrWhereThroughInternalOpChange={setTrWhereThroughInternalOp}
 trWhereThroughClauseOpen={trWhereThroughClauseOpen}
 onTrWhereThroughClauseOpenChange={setTrWhereThroughClauseOpen}
 trWhereThroughFieldSearch={trWhereThroughFieldSearch}
 onTrWhereThroughFieldSearchChange={setTrWhereThroughFieldSearch}
 trWhereThroughFieldHighlight={trWhereThroughFieldHighlight}
 onTrWhereThroughFieldHighlightChange={setTrWhereThroughFieldHighlight}
 traversalVisibleFields={traversalVisibleFields}
 onTraversalVisibleFieldsChange={setTraversalVisibleFields}
 fieldDisplayOrder={fieldDisplayOrder}
 onFieldDisplayOrderChange={setFieldDisplayOrder}
 onFetchRelation={onFetchRelatedRecord}
 onResolveField={onResolveField}
 onResolveTraversalField={onResolveTraversalField}
 onResolveFieldWithTemplate={onResolveFieldWithTemplate}
 onViewRecord={viewRecord}
 />
 )

 if (loading) {
 return (
 <div className="flex items-center justify-center h-48 text-gray-400 dark:text-slate-400 text-sm">
 <svg className="animate-spin w-5 h-5 mr-2 text-blue-500" fill="none" viewBox="0 0 24 24">
 <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
 <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
 </svg>
 Loading…
 </div>
 )
 }

 if (error) {
 return (
 <div className="flex flex-col items-center justify-center h-48 gap-3">
 <p className="text-red-400 text-sm">{error}</p>
 {onRefresh && (
 <button
 onClick={onRefresh}
 className="px-3 py-1.5 text-xs bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 text-gray-600 dark:text-slate-300 border border-gray-200 dark:border-slate-700 transition-colors"
 >
 Retry
 </button>
 )}
 </div>
 )
 }

 if (!data?.length) {
 return (
 <div className="flex flex-col items-center justify-center h-48 gap-2 text-gray-400 dark:text-slate-500 text-sm">
 <svg className="w-8 h-8 text-gray-200 dark:text-slate-700" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
 </svg>
 No records found
 </div>
 )
 }

 return (
 <div className={popupOnly ? undefined : 'border border-gray-200 dark:border-slate-800'}>
 <div ref={scrollContainerRef} className="overflow-x-auto bg-white dark:bg-transparent">
 {tooltip && (
 <div
 className="fixed z-50 pointer-events-none bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 px-3 py-2 shadow-xl text-xs"
 style={{ left: tooltip.x, top: tooltip.y }}
 >
 <div className="flex flex-col gap-1">
 <div className="flex items-center gap-2">
 <span className="text-gray-500 dark:text-slate-400 w-16">Valid from</span>
 <span className="text-gray-800 dark:text-slate-200 font-mono">{fmt(tooltip.row._validFromDateTime)}</span>
 </div>
 <div className="flex items-center gap-2">
 <span className="text-gray-500 dark:text-slate-400 w-16">Valid until</span>
 <span className="text-gray-800 dark:text-slate-200 font-mono">{fmt(tooltip.row._validUntilDateTime)}</span>
 </div>
 </div>
 </div>
 )}
 {colTooltip && (
 <div
 className="fixed z-50 pointer-events-none bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 px-2.5 py-1.5 shadow-xl"
 style={{ left: colTooltip.x, top: colTooltip.y }}
 >
 <span className="font-mono text-xs text-gray-700 dark:text-slate-300">{colTooltip.key}</span>
 </div>
 )}
 {popupOnly && expandedRow && renderExpandedPanel(expandedRow)}
 {!popupOnly && (
 <table className="text-sm" style={{ width: '100%' }}>
 <colgroup>
 {orderedColumns.map((col) => (
 <col key={col.key} style={colWidths[col.key] ? { minWidth: `${colWidths[col.key]}px`, width: `${colWidths[col.key]}px` } : undefined} />
 ))}
 </colgroup>
 <thead>
 <tr ref={theadRowRef} className="bg-gray-100 dark:bg-slate-800/60 border-b border-gray-200 dark:border-slate-700">
 {orderedColumns.map((col) => {
 const sortEntry = sortOrder?.find((s) => s.field === col.key)
 const isSorted = !!sortEntry
 const isDropTarget = dragOverKey === col.key
 return (
 <th
 key={col.key}
 data-colkey={col.key}
 onDragEnter={(e) => handleColDragEnter(e, col.key)}
 onDragOver={handleColDragOver}
 onDrop={(e) => handleColDrop(e, col.key)}
 style={colWidths[col.key] ? { minWidth: `${colWidths[col.key]}px`, width: `${colWidths[col.key]}px` } : undefined}
 className={`group relative text-left px-4 py-3 text-xs font-semibold uppercase tracking-wider whitespace-nowrap select-none transition-colors hover:bg-gray-200 dark:hover:bg-slate-700/50 ${isSorted ? 'text-blue-600 dark:text-blue-400' : 'text-gray-700 dark:text-slate-400'}${isDropTarget ? ' border-l-2 border-l-blue-500' : ''}`}
 onMouseEnter={(e) => {
 const rect = e.currentTarget.getBoundingClientRect()
 setColTooltip({ key: col.key, x: rect.left, y: rect.bottom + 4 })
 }}
 onMouseLeave={() => setColTooltip(null)}
 >
 <div className="flex items-center pr-6">
 <span className="inline-flex items-center gap-1.5 min-w-0">
 <button
 type="button"
 draggable
 onDragStart={(e) => handleColDragStart(e, col.key)}
 onDragEnd={handleColDragEnd}
 onClick={(e) => e.stopPropagation()}
 className="inline-flex items-center justify-center w-3.5 h-3.5 text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300 cursor-grab active:cursor-grabbing"
 title="Drag to reorder column"
 aria-label={`Drag ${col.label} column`}
 >
 <svg className="w-2.5 h-2.5 flex-shrink-0 opacity-40 group-hover:opacity-80" viewBox="0 0 8 14" fill="currentColor" aria-hidden="true">
 <circle cx="2" cy="2" r="1.2"/><circle cx="6" cy="2" r="1.2"/>
 <circle cx="2" cy="7" r="1.2"/><circle cx="6" cy="7" r="1.2"/>
 <circle cx="2" cy="12" r="1.2"/><circle cx="6" cy="12" r="1.2"/>
 </svg>
 </button>
 <span className="truncate">{col.label}</span>
 {isSorted ? (
 sortEntry.dir === 'ASC' ? (
 <svg className="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.75l7.5-7.5 7.5 7.5" />
 </svg>
 ) : (
 <svg className="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
 </svg>
 )
 ) : null}
 </span>
 </div>
 {(onSetSortColumn || onColumnApplyFilter || onColumnDeselectField || onColumnHideField) && (
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation()
 setOpenColumnMenuKey((prev) => (prev === col.key ? null : col.key))
 }}
 className={`absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-4 h-4 transition-all ${openColumnMenuKey === col.key ? 'opacity-100 bg-gray-200 dark:bg-slate-600 text-gray-700 dark:text-slate-200' : 'opacity-0 group-hover:opacity-100 text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700'}`}
 title="Column actions"
 aria-label={`Open actions for ${col.label}`}
 >
 <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
 </svg>
 </button>
 )}
 {openColumnMenuKey === col.key && (onSetSortColumn || onColumnApplyFilter || onColumnDeselectField || onColumnHideField) && (
 <div
 ref={columnMenuRef}
 className={`absolute top-full mt-1 z-[120] min-w-[190px] border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl overflow-hidden ${col.key === orderedColumns[0]?.key ? 'left-0' : 'right-0'}`}
 onClick={(e) => e.stopPropagation()}
 >
 {onSetSortColumn && (
 <>
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation()
 onSetSortColumn(col.key, 'ASC')
 setOpenColumnMenuKey(null)
 }}
 className="block w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white transition-colors"
 >
 Sort ascending
 </button>
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation()
 onSetSortColumn(col.key, 'DESC')
 setOpenColumnMenuKey(null)
 }}
 className="block w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white transition-colors"
 >
 Sort descending
 </button>
 {isSorted && (
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation()
 onSetSortColumn(col.key, null)
 setOpenColumnMenuKey(null)
 }}
 className="block w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white transition-colors"
 >
 Clear sort
 </button>
 )}
 </>
 )}
 {onSetSortColumn && (onColumnApplyFilter || onColumnDeselectField || onColumnHideField) && <div className="h-px bg-gray-100 dark:bg-slate-700/80" />}
 {onColumnApplyFilter && (
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation()
 onColumnApplyFilter(col.key)
 setOpenColumnMenuKey(null)
 }}
 className="block w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white transition-colors"
 >
 Apply Filter
 </button>
 )}
 {onColumnApplyFilter && (onColumnDeselectField || onColumnHideField) && <div className="h-px bg-gray-100 dark:bg-slate-700/80" />}
 {onColumnDeselectField && (
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation()
 onColumnDeselectField(col.key)
 setOpenColumnMenuKey(null)
 }}
 className="block w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white transition-colors"
 >
 Deselect field
 </button>
 )}
 {onColumnDeselectField && onColumnHideField && <div className="h-px bg-gray-100 dark:bg-slate-700/80" />}
 {onColumnHideField && (
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation()
 onColumnHideField(col.key)
 setOpenColumnMenuKey(null)
 }}
 className="block w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white transition-colors"
 >
 Hide field
 </button>
 )}
 {(onResolveField || isRelatedIdColumn(col.key)) && isRefColumn(col.key) && (
 <>
 <div className="h-px bg-gray-100 dark:bg-slate-700/80" />
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation()
 openShowFields(col.key)
 }}
 className="block w-full text-left px-3 py-2 text-xs text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 hover:text-gray-900 dark:hover:text-white transition-colors"
 >
 Chip fields
 </button>
 </>
 )}
 </div>
 )}
 {showFieldsDialog?.colKey === col.key && (
 <div
 ref={showFieldsRef}
 className={`absolute top-full mt-1 z-[120] w-60 border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl font-normal normal-case tracking-normal text-xs text-gray-700 dark:text-slate-300 ${col.key === orderedColumns[0]?.key ? 'left-0' : 'right-0'}`}
 onClick={(e) => e.stopPropagation()}
 >
 <ChipFieldsList
 fields={showFieldsDialog.fields}
 selected={showFieldsDialog.selected}
 loading={showFieldsDialog.loading}
 idPrefix={`show-field-${col.key}`}
 onToggle={(field, checked) => setShowFieldsDialog((prev) => {
 const selected = new Set(prev.selected)
 if (checked) selected.add(field)
 else selected.delete(field)
 return { ...prev, selected }
 })}
 />
 <div className="flex justify-end gap-2 px-3 py-2 border-t border-gray-100 dark:border-slate-800">
 <button
 type="button"
 onClick={() => setShowFieldsDialog(null)}
 className="px-2 py-1 border border-gray-200 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-800"
 >
 Cancel
 </button>
 <button
 type="button"
 onClick={() => {
 setRefFieldKeysByCol((prev) => ({ ...prev, [col.key]: showFieldsDialog.fields.filter((f) => showFieldsDialog.selected.has(f)) }))
 setShowFieldsDialog(null)
 }}
 disabled={showFieldsDialog.loading}
 className="px-2 py-1 border border-gray-300 dark:border-slate-600 bg-gray-100 dark:bg-slate-700 text-gray-900 dark:text-white hover:bg-gray-200 dark:hover:bg-slate-600 disabled:opacity-50"
 >
 Apply
 </button>
 </div>
 </div>
 )}
 {isSelectionEnabled && col.key === orderedColumns[0]?.key && (
 <div className="absolute left-2.5 top-1/2 -translate-y-1/2">
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation()
 onToggleAllRowsSelect?.(!allVisibleSelected)
 }}
 className={`inline-flex items-center justify-center w-4 h-4 border transition-all ${
 selectedVisibleCount > 0
 ? 'opacity-100 border-gray-400 dark:border-slate-500 bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-slate-200'
 : 'opacity-0 group-hover:opacity-100 border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300 hover:border-gray-400 dark:hover:border-slate-500'
 }`}
 title={allVisibleSelected ? 'Clear visible selection' : 'Select visible rows'}
 aria-label={allVisibleSelected ? 'Clear visible selection' : 'Select visible rows'}
 >
 <input
 type="checkbox"
 checked={allVisibleSelected}
 readOnly
 className="w-3 h-3 accent-slate-500 pointer-events-none"
 />
 </button>
 </div>
 )}
 {/* Column resize handle — hidden on the last column to avoid overflowing the table edge */}
 {col.key !== orderedColumns[orderedColumns.length - 1]?.key && (
 <div
 className="absolute top-0 bottom-0 w-3 cursor-col-resize opacity-0 group-hover:opacity-100 transition-opacity z-20 flex items-stretch"
 style={{ right: '-6px' }}
 onMouseDown={(e) => handleColResizeStart(e, col.key)}
 onClick={(e) => e.stopPropagation()}
 aria-hidden="true"
 >
 <div className="w-px mx-auto self-stretch bg-blue-400 dark:bg-blue-500" />
 </div>
 )}
 </th>
 )
 })}
 </tr>
 </thead>
 <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
 {data.map((row, i) => {
 const status = hasValidityDates ? computeRowStatus(row) : null
 const rowId = row._id ?? i
 const isExpanded = expandedRowId === rowId
 const selectableId = row?._id ?? row?.id
 const isSelected = selectableId !== null && selectableId !== undefined && selectedRowIds?.has(selectableId)
 return (
 <Fragment key={rowId}>
 <tr
 className={`group transition-colors bg-white dark:bg-transparent hover:bg-gray-50 dark:hover:bg-slate-800/40 cursor-pointer${status === 'expired' ? ' opacity-60' : ''}`}
 onClick={() => setExpandedRowId(isExpanded ? null : rowId)}
 >
 {orderedColumns.map((col, colIdx) => (
 <td
 key={col.key}
 className={`${!col.render && getTappRefUris(row[col.key])?.length === 2 ? 'py-1.5' : 'py-3'} text-gray-900 dark:text-slate-300 relative ${USER_SINGLE_FIELDS.has(col.key) || USER_ARRAY_FIELDS.has(col.key) ? 'px-1 text-center' : 'px-4'}`}
 onMouseEnter={col.key === '_id' && status ? (e) => {
 setHoveredRow(i)
 const rect = e.currentTarget.getBoundingClientRect()
 setTooltip({ x: rect.left + 16, y: rect.bottom + 6, row })
 } : undefined}
 onMouseLeave={col.key === '_id' && status ? () => {
 setHoveredRow(null)
 setTooltip(null)
 } : undefined}
 >
 <div className={`overflow-hidden whitespace-nowrap text-ellipsis flex items-center ${USER_SINGLE_FIELDS.has(col.key) || USER_ARRAY_FIELDS.has(col.key) ? 'justify-center' : ''}`}>
 {isSelectionEnabled && colIdx === 0 && selectableId !== null && selectableId !== undefined && (
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation()
 onToggleRowSelect(selectableId)
 }}
 className={`absolute left-2.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-4 h-4 border transition-all duration-150 ${
 isSelected
 ? 'opacity-100 translate-x-0 border-gray-400 dark:border-slate-500 bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-slate-200'
 : 'opacity-0 -translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300 hover:border-gray-400 dark:hover:border-slate-500'
 }`}
 title={isSelected ? 'Deselect row' : 'Select row'}
 aria-label={isSelected ? 'Deselect row' : 'Select row'}
 >
 <input
 type="checkbox"
 checked={!!isSelected}
 readOnly
 className="w-3 h-3 accent-slate-500 pointer-events-none"
 />
 </button>
 )}
 {col.render
 ? col.render(row[col.key], row)
 : RELATIVE_DATE_KEYS.has(col.key) && row[col.key]
 ? (
 <span title={fmt(row[col.key])} className="cursor-default">
 {timeAgo(row[col.key])}
 </span>
 )
 : col.key === '_id' && typeof row[col.key] === 'string'
 ? (
 <div className="group/idcell flex items-center gap-1.5" title={row[col.key]}>
 {status && (
 <span
 className="flex-shrink-0 w-1.5 h-1.5 rounded-full"
 style={{ backgroundColor: STATUS_SHADOW_COLOR[status] }}
 aria-label={status}
 />
 )}
 <span className="font-mono text-xs text-gray-700 dark:text-slate-300">{shortId(row[col.key])}</span>
 <button
 onClick={(e) => copyId(e, row[col.key])}
 className={`px-1.5 py-0.5 border text-[10px] leading-none transition-opacity ${
 copiedId === row[col.key]
 ? 'opacity-100 border-emerald-500 dark:border-emerald-600 bg-emerald-50 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-300'
 : 'opacity-0 group-hover/idcell:opacity-100 border-gray-200 dark:border-slate-700 text-gray-400 dark:text-slate-400 hover:text-gray-600 dark:hover:text-slate-200 hover:border-gray-300 dark:hover:border-slate-500'
 }`}
 title={copiedId === row[col.key] ? 'Copied' : 'Copy full ID'}
 aria-label="Copy ID"
 >
 {copiedId === row[col.key] ? (
 <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
 </svg>
 ) : (
 <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
 <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
 </svg>
 )}
 </button>
 </div>
 )
 : (col.key === '_entityId' || col.key === '_listId') && typeof row[col.key] === 'string' && row[col.key]
 ? <RelatedIdChip fieldKey={col.key} record={row} onViewRecord={viewRecord} fieldKeys={refFieldKeysByCol[col.key]} />
 : col.key === '_name'
 ? <span className="font-semibold">{String(row[col.key] ?? '—')}</span>
 : col.key === '_visibility'
 ? <VisibilityBadge value={row[col.key]} />
 : (col.key === '_createdBy' || col.key === '_lastUpdatedBy') && row[col.key]
 ? <UserAvatar userId={row[col.key]} />
 : (col.key === '_ownerUsers' || col.key === '_viewerUsers') && Array.isArray(row[col.key])
 ? <UserAvatarStack userIds={row[col.key]} />
 : (() => {
 const v = row[col.key]
 if (Array.isArray(v) && v.length > 0 && v.every(isColorValue))
 return <ColorSwatchStack colors={v} />
 if (isColorValue(v))
 return <ColorSwatch color={v} />
 const tappUris = getTappRefUris(v)
 if (tappUris) return <TappRefCell row={row} fieldKey={col.key} uris={tappUris} cache={refLookupCache} onResolveField={onResolveField} fallbackKind={SAME_KIND_REF_FIELDS.has(col.key) ? (row._kind ?? itemKind) : null} onViewRecord={viewRecord} fieldKeys={refFieldKeysByCol[col.key]} />
 if (typeof v === 'string' && v.length > LONG_STRING_THRESHOLD) {
 const firstLine = v.split('\n')[0]
 const shortened = firstLine.length > LONG_STRING_THRESHOLD ? `${firstLine.slice(0, LONG_STRING_THRESHOLD)}…` : `${firstLine}…`
 return <span title={v}>{shortened}</span>
 }
 return String(v ?? '—')
 })()}
 </div>
 </td>
 ))}
 </tr>
 {isExpanded && (
 <tr>
 <td colSpan={orderedColumns.length} className="p-0 border-b border-gray-200 dark:border-slate-700">
 <div style={{ position: panelPopupOpen ? 'static' : 'sticky', left: 0, width: 'var(--cw, 100%)' }}>
 {renderExpandedPanel(row)}
 </div>
 </td>
 </tr>
 )}
 </Fragment>
 )
 })}
 </tbody>
 </table>
 )}

 <ConfirmDialog
 open={pendingDeleteRow !== null}
 title="Delete record"
 message="This action cannot be undone."
 confirmLabel="Yes, delete"
 onConfirm={() => { onRowDelete(pendingDeleteRow); setPendingDeleteRow(null) }}
 onCancel={() => setPendingDeleteRow(null)}
 />
 <ConfirmDialog
 open={pendingActivateRow !== null}
 title={pendingActivateRow?._validFromDateTime && pendingActivateRow?._validUntilDateTime ? 'Reactivate record?' : 'Activate record?'}
 message={
 pendingActivateRow?._validFromDateTime && pendingActivateRow?._validUntilDateTime
 ? 'This will clear the valid-until date, making the record active again. You can undo this later by editing the field.'
 : 'This will set the valid-from date to now. You can undo this later by editing the field.'
 }
 confirmLabel={pendingActivateRow?._validFromDateTime && pendingActivateRow?._validUntilDateTime ? 'Yes, reactivate' : 'Yes, activate'}
 confirmVariant="success"
 onConfirm={() => { onRowActivate(pendingActivateRow); setPendingActivateRow(null) }}
 onCancel={() => setPendingActivateRow(null)}
 />
 <ConfirmDialog
 open={pendingDeactivateRow !== null}
 title="Deactivate record?"
 message="This will set the valid-until date to now, making the record inactive. You can undo this later by editing the field."
 confirmLabel="Yes, deactivate"
 confirmVariant="warning"
 onConfirm={() => { onRowDeactivate(pendingDeactivateRow); setPendingDeactivateRow(null) }}
 onCancel={() => setPendingDeactivateRow(null)}
 />
 <ConfirmDialog
 open={traversalDeleteAllPending}
 title={`Delete all ${selectedTraversal?.label}?`}
 message="This will delete all related items in this traversal. This action cannot be undone."
 confirmLabel="Yes, delete all"
 confirmVariant="danger"
 onConfirm={async () => {
 setTraversalDeleteAllPending(false)
 if (onTraversalDeleteAll && expandedRow && selectedTraversal) {
 try { await onTraversalDeleteAll(expandedRow, selectedTraversal.pathTemplate) } catch { /* caller handles errors */ }
 setTraversalRefreshKey((k) => k + 1)
 }
 }}
 onCancel={() => setTraversalDeleteAllPending(false)}
 />
 {traversalActionModal && (
 <div className="fixed inset-0 z-50 flex items-center justify-center" role="dialog" aria-modal="true">
 <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => { setTraversalActionModal(null); setTraversalActionError(null) }} />
 <div className="relative z-10 w-full max-w-md mx-4 border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl">
 <div className="p-5 space-y-4">
 <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100">
 {traversalActionModal.type === 'post' ? `Add to ${selectedTraversal?.label}` : `Update all ${selectedTraversal?.label}`}
 </h3>
 <textarea
 rows={10}
 value={traversalActionModal.body}
 onChange={(e) => setTraversalActionModal((m) => ({ ...m, body: e.target.value }))}
 className="w-full bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-3 py-2 text-xs font-mono text-gray-900 dark:text-slate-200 resize-y focus:outline-none focus:border-blue-600"
 spellCheck={false}
 autoFocus
 />
 {traversalActionError && <p className="text-xs text-rose-500 dark:text-rose-400">{traversalActionError}</p>}
 <div className="flex items-center justify-end gap-3">
 <button
 onClick={() => { setTraversalActionModal(null); setTraversalActionError(null) }}
 className="px-3 py-1.5 text-xs bg-gray-100 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors"
 >
 Cancel
 </button>
 <button
 disabled={traversalActionLoading}
 onClick={async () => {
 setTraversalActionLoading(true)
 setTraversalActionError(null)
 try {
 const cb = traversalActionModal.type === 'post' ? onTraversalPost : onTraversalPatchAll
 await cb(expandedRow, selectedTraversal.pathTemplate, traversalActionModal.body)
 setTraversalActionModal(null)
 setTraversalRefreshKey((k) => k + 1)
 } catch (err) {
 setTraversalActionError(err?.message ?? 'Request failed')
 } finally {
 setTraversalActionLoading(false)
 }
 }}
 className="px-3 py-1.5 text-xs bg-blue-700 hover:bg-blue-600 text-white disabled:opacity-50 transition-colors"
 >
 {traversalActionLoading ? 'Sending…' : 'Send'}
 </button>
 </div>
 </div>
 </div>
 </div>
 )}

 {/* Related record modal – opens from _entityId/_listId cell clicks or traversal card edit buttons */}
 {relatedRecordModal && (
   relatedRecordModal.navItem && !relatedRecordModal.loading && relatedRecordModal.record ? (
     <ItemEditModal
       navItem={relatedRecordModal.navItem}
       initialRecord={relatedRecordModal.record}
       api={api}
       onClose={() => setRelatedRecordModal(null)}
       onSaved={() => { setTraversalRefreshKey((k) => k + 1) }}
       popupDepth={panelPopupOpen ? popupDepth + 1 : popupDepth}
       onFetchRelatedRecord={onFetchRelatedRecord}
       onResolveField={onResolveField}
       renderViewPopup={renderRelatedViewPopup(popupGridProps)}
     />
   ) : (() => {
     const editPopupDepth = panelPopupOpen ? popupDepth + 1 : popupDepth
     const popupKind = relatedRecordModal.record?._kind ?? 'Record'
     const popupName = (typeof relatedRecordModal.record?._name === 'string' && relatedRecordModal.record._name.trim() !== '' ? relatedRecordModal.record._name.trim() : null)
       ?? (relatedRecordModal.record?._id ?? relatedRecordModal.record?.id ?? (relatedRecordModal.loading ? 'Loading…' : 'Related Record'))
     return (
       <>
         <div
           className="fixed inset-0 bg-black/40"
           style={{ zIndex: 40 + 2 * editPopupDepth }}
           onClick={() => setRelatedRecordModal(null)}
           aria-hidden="true"
         />
         <div
           className="fixed bottom-0 flex flex-col bg-white dark:bg-slate-950 border border-b-0 border-gray-200 dark:border-slate-700 shadow-2xl"
           style={(() => {
             const top = Math.round(32 + 192 * (1 - 0.65 ** editPopupDepth))
             const side = Math.round(32 + 96 * (1 - 0.6 ** editPopupDepth))
             return { top, left: side, right: side, zIndex: 41 + 2 * editPopupDepth }
           })()}
           role="dialog"
           aria-modal={true}
         >
           <div className="flex items-start justify-between gap-2 flex-shrink-0 px-4 pt-3 pb-1 min-w-0">
             <div className="min-w-0">
               {relatedRecordModal.record?._kind && (
                 <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-slate-500 truncate">{popupKind}</div>
               )}
               <div className="text-base font-semibold text-gray-900 dark:text-slate-100 truncate" title={popupName}>{popupName}</div>
             </div>
             <button
               type="button"
               onClick={() => setRelatedRecordModal(null)}
               className="ml-auto flex-shrink-0 flex items-center justify-center w-8 h-8 -mt-1 -mr-1.5 text-gray-400 dark:text-slate-500 hover:text-gray-800 dark:hover:text-slate-200 transition-colors"
               title="Close pop-up"
               aria-label="Close pop-up"
             >
               <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
                 <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
               </svg>
             </button>
           </div>
           <div className="flex-1 min-h-0 overflow-y-auto bg-gray-50 dark:bg-slate-900/60 p-4">
             {relatedRecordModal.loading && (
               <div className="flex items-center justify-center py-12 gap-2">
                 <svg className="animate-spin w-5 h-5 text-blue-500" fill="none" viewBox="0 0 24 24">
                   <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                   <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                 </svg>
                 <span className="text-gray-400 dark:text-slate-400 text-sm">Fetching record…</span>
               </div>
             )}
             {relatedRecordModal.error && (
               <div className="p-4 text-rose-500 dark:text-rose-400 text-sm">{relatedRecordModal.error}</div>
             )}
             {relatedRecordModal.record && (
               <ManagedFieldsPanel row={relatedRecordModal.record} />
             )}
           </div>
         </div>
       </>
     )
   })()
 )}
 </div>
 </div>
 )
}
