import { useEffect, useState } from 'react'
import { isTappUri, parseTappUri } from '../../utils/oasParser'

// ─── Status (activeness) helpers — shared with DataGrid ─────────────────────
export const STATUS_SHADOW_COLOR = {
  active: '#10b981',
  pending: '#fbbf24',
  expired: '#f43f5e',
}

export function computeRowStatus(row) {
  const from = row._validFromDateTime ? new Date(row._validFromDateTime) : null
  const until = row._validUntilDateTime ? new Date(row._validUntilDateTime) : null
  const now = new Date()
  if (!from && !until) return 'pending'
  if (until && until < now) return 'expired'
  if (from && from > now) return 'pending'
  return 'active'
}

/** Status of a (possibly partial) record; null when it carries no validity information. */
export function getRecordStatus(record) {
  if (!record || typeof record !== 'object') return null
  if (!('_validFromDateTime' in record) && !('_validUntilDateTime' in record)) return null
  return computeRowStatus(record)
}

// ─── Id / type helpers ──────────────────────────────────────────────────────
export function shortRecordId(id) {
  if (!id) return '—'
  if (id.length <= 14) return id
  return `${id.slice(0, 6)}...${id.slice(-4)}`
}

const TAPP_TYPE_PREFIX = {
  entities: 'E',
  lists: 'L',
  relations: 'R',
  'entity-reactions': 'ER',
  'list-reactions': 'LR',
}

/** Returns the tapp:// URIs contained in a scalar/array value, or null if the value is not purely tapp URIs. */
export function getTappRefUris(value) {
  if (typeof value === 'string') return isTappUri(value) ? [value] : null
  if (!Array.isArray(value) || value.length === 0) return null
  return value.every((v) => typeof v === 'string' && isTappUri(v)) ? value : null
}

/** Picks the lookup-resolved object that belongs to a tapp URI (by id, falling back to position). */
function resolveObjectForUri(objects, uri, idx, total) {
  if (!objects || objects.length === 0) return null
  const recordId = parseTappUri(uri)?.recordId
  const byId = objects.find((o) => (o?._id ?? o?.id) === recordId)
  if (byId) return byId
  return objects.length === total ? objects[idx] ?? null : null
}

/**
 * Metadata used to populate the chip of a plain `_entityId` / `_listId` field.
 *  - list-entity relations: `_toMetadata` describes the entity, `_fromMetadata` describes the list
 *  - reactions: `_relationMetadata` describes the referenced record
 * Every source is optional; returns null when none is present.
 */
function getRelatedIdMetadata(fieldKey, record) {
  const candidates = fieldKey === '_entityId'
    ? [record?._toMetadata, record?._relationMetadata]
    : [record?._fromMetadata, record?._relationMetadata]
  return candidates.find((m) => m && typeof m === 'object' && !Array.isArray(m)) ?? null
}

// ─── Chip ───────────────────────────────────────────────────────────────────
function Separator() {
  return <span className="w-px self-stretch bg-gray-200 dark:bg-slate-700" aria-hidden="true" />
}

/**
 * [● activeness dot] [E:cbe8d5...f82c] | [kind] | [+]
 * `kind` is omitted (with its separator) when unknown. `status` null renders a neutral dot.
 */
export default function RecordRefChip({ prefix, id, kind, status, title, onOpen, onAdd }) {
  const idLabel = `${prefix}:${shortRecordId(id)}`
  const idClass = 'py-1 pr-1.5 text-gray-700 dark:text-slate-200'

  return (
    <span
      className="inline-flex items-stretch flex-shrink-0 whitespace-nowrap border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 font-mono text-[10px] leading-none"
      title={title ?? id}
    >
      <span className="flex items-center pl-1.5 pr-1.5">
        <span
          className={`w-1.5 h-1.5 rounded-full ${status ? '' : 'bg-gray-300 dark:bg-slate-600'}`}
          style={status ? { backgroundColor: STATUS_SHADOW_COLOR[status] } : undefined}
          aria-label={status ?? 'status unknown'}
        />
      </span>
      {onOpen ? (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onOpen() }}
          className={`${idClass} hover:text-sky-600 dark:hover:text-sky-300 hover:underline underline-offset-2 transition-colors`}
        >
          {idLabel}
        </button>
      ) : (
        <span className={`flex items-center ${idClass}`}>{idLabel}</span>
      )}
      {kind && (
        <>
          <Separator />
          <span className="flex items-center px-1.5 py-1 text-violet-600 dark:text-violet-300">{kind}</span>
        </>
      )}
      <Separator />
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onAdd?.() }}
        className="flex items-center px-1.5 py-1 text-gray-400 dark:text-slate-500 hover:text-gray-700 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
        title="Actions"
        aria-label="Actions"
      >
        <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14m-7-7h14" />
        </svg>
      </button>
    </span>
  )
}

// ─── Chip variants ──────────────────────────────────────────────────────────

/** Fields whose references always point at records of the same kind as the record that holds them. */
export const SAME_KIND_REF_FIELDS = new Set(['_children', '_parents'])

/**
 * Chips for tapp://{host}/{recordtype}/{id} references.
 * `resolvedObjects` (from a lookup) is optional; when present it supplies _kind and activeness.
 * `fallbackKind` is used for _kind while (or if) the lookup has not supplied one.
 */
export function TappRefChips({ uris, resolvedObjects = null, fallbackKind = null, onViewRecord, maxVisible = null }) {
  const visible = maxVisible ? uris.slice(0, maxVisible) : uris
  const hiddenCount = uris.length - visible.length

  return (
    <span className={`inline-flex items-center gap-1 min-w-0 ${maxVisible ? '' : 'flex-wrap'}`}>
      {visible.map((uri, idx) => {
        const parsed = parseTappUri(uri)
        const obj = resolveObjectForUri(resolvedObjects, uri, idx, uris.length)
        const id = parsed?.recordId ?? uri
        return (
          <RecordRefChip
            key={`${uri}-${idx}`}
            prefix={TAPP_TYPE_PREFIX[parsed?.recordType?.toLowerCase()] ?? '?'}
            id={id}
            kind={obj?._kind ?? fallbackKind}
            status={getRecordStatus(obj)}
            title={obj?._name ? `${obj._name}\n${uri}` : uri}
            onOpen={onViewRecord && parsed ? () => onViewRecord(obj ?? { _id: id }) : undefined}
          />
        )
      })}
      {hiddenCount > 0 && (
        <span
          className="inline-flex items-center justify-center min-w-4 h-4 px-1 border border-gray-200 dark:border-slate-700 bg-gray-100 dark:bg-slate-900/70 text-[9px] font-mono text-gray-700 dark:text-slate-200"
          title={uris.slice(visible.length).join('\n')}
        >
          +{hiddenCount}
        </span>
      )}
    </span>
  )
}

/**
 * Chip for a plain `_entityId` / `_listId` value, populated from the record's metadata fields when present.
 * `contextRecord` is the record the user expanded in the table (e.g. the entity/list whose reactions are listed);
 * when its id equals the referenced id it is the referenced record itself and takes precedence over metadata.
 * `contextKind` is the kind of that record when the record itself carries no `_kind` (domain-projected endpoints).
 */
export function RelatedIdChip({ fieldKey, record, contextRecord = null, contextKind = null, onViewRecord }) {
  const id = record?.[fieldKey]
  if (!id || typeof id !== 'string') return null
  const isContext = !!contextRecord && (contextRecord._id ?? contextRecord.id) === id
  const meta = isContext ? contextRecord : getRelatedIdMetadata(fieldKey, record)
  return (
    <RecordRefChip
      prefix={fieldKey === '_entityId' ? 'E' : 'L'}
      id={id}
      kind={meta?._kind ?? (isContext ? contextKind : null)}
      status={getRecordStatus(meta)}
      title={meta?._name ? `${meta._name}\n${id}` : id}
      onOpen={onViewRecord ? () => onViewRecord({ _id: id }) : undefined}
    />
  )
}

/**
 * Resource-table cell holding tapp:// reference(s). Records are resolved lazily with the same lookup used by the
 * expanded view (`onResolveField`) so that _kind and activeness can be shown. Results are shared through `cache`.
 */
export function TappRefCell({ row, fieldKey, uris, cache, onResolveField, fallbackKind = null, onViewRecord, maxVisible = 2 }) {
  const rowId = row?._id ?? row?.id
  const [objects, setObjects] = useState(null)
  const cacheKey = `${rowId}::${fieldKey}::${uris.join('|')}`

  useEffect(() => {
    if (!onResolveField || !cache || rowId === undefined || rowId === null) return undefined
    let cancelled = false
    let pending = cache.get(cacheKey)
    if (!pending) {
      pending = Promise.resolve(onResolveField(fieldKey, [row]))
        .then((map) => map?.get(rowId) ?? [])
        .catch(() => {
          cache.delete(cacheKey)
          return []
        })
      cache.set(cacheKey, pending)
    }
    pending.then((objs) => { if (!cancelled) setObjects(objs) })
    return () => { cancelled = true }
    // `row` is intentionally omitted: the cache key already captures what the lookup depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, cache, onResolveField, fieldKey])

  return <TappRefChips uris={uris} resolvedObjects={objects} fallbackKind={fallbackKind} onViewRecord={onViewRecord} maxVisible={maxVisible} />
}
