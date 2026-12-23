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
export function getRelatedIdMetadata(fieldKey, record) {
  const candidates = fieldKey === '_entityId'
    ? [record?._toMetadata, record?._relationMetadata]
    : [record?._fromMetadata, record?._relationMetadata]
  return candidates.find((m) => m && typeof m === 'object' && !Array.isArray(m)) ?? null
}

// ─── Chip ───────────────────────────────────────────────────────────────────
function Separator() {
  return <span className="w-px self-stretch bg-gray-200 dark:bg-slate-700" aria-hidden="true" />
}

const NAME_TAIL_CHARS = 8
const NAME_MIN_LENGTH_FOR_TAIL = 14

/** First line of a (possibly multiline) `_name` value; null when there is nothing to show. */
function firstLineOf(name) {
  if (typeof name !== 'string') return null
  const line = name.split(/\r\n|\r|\n/)[0]
  return line.trim() === '' ? null : line
}

/**
 * Single-line text that fills the available width and, when it does not fit, is shortened with an ellipsis placed
 * before its last few characters ("A very long na…me end"). Done in CSS only: the head shrinks with
 * `text-overflow: ellipsis` while the tail keeps its width, so it re-flows by itself when the container is resized.
 * Splits on code points so surrogate pairs are never cut.
 */
function TailEllipsisText({ text }) {
  const chars = Array.from(text)
  const tailLen = chars.length >= NAME_MIN_LENGTH_FOR_TAIL ? NAME_TAIL_CHARS : 0
  const head = chars.slice(0, chars.length - tailLen).join('')
  const tail = chars.slice(chars.length - tailLen).join('')
  return (
    <span className="flex min-w-0 overflow-hidden whitespace-pre" title={text}>
      <span className="min-w-[2ch] overflow-hidden text-ellipsis">{head}</span>
      {tail && <span className="flex-shrink-0">{tail}</span>}
    </span>
  )
}

/** Compact single-line text for a record field value shown inside a chip. */
export function formatFieldValue(value) {
  if (value === null || value === undefined || value === '') return '—'
  if (Array.isArray(value)) return value.length === 0 ? '—' : value.map(formatFieldValue).join(', ')
  if (typeof value === 'object') return JSON.stringify(value)
  return firstLineOf(String(value)) ?? '—'
}

/**
 * [● activeness dot] [E:cbe8d5...f82c] | [kind] | [field: value]… | [name] | [+]
 * `kind` is omitted (with its separator) when unknown. `status` null renders a neutral dot.
 * `fields` is an optional list of [key, value] pairs of the referenced record, shown next to the kind.
 * Clicking [+] toggles `name` (first line of the record's `_name`), which then stretches the chip over the
 * horizontal space available in its container. Without a `name` the button does nothing.
 */
export default function RecordRefChip({ prefix, id, kind, status, title, name, fields = null, onOpen, onAdd }) {
  const [showName, setShowName] = useState(false)
  const idLabel = `${prefix}:${shortRecordId(id)}`
  const idClass = 'py-1 pr-1.5 text-gray-700 dark:text-slate-200'
  const nameLine = firstLineOf(name)
  const nameVisible = showName && nameLine !== null

  return (
    <span
      className={`items-stretch whitespace-nowrap border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 font-mono text-[10px] leading-none ${nameVisible ? 'flex flex-1 min-w-0' : 'inline-flex flex-shrink-0'}`}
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
          <span className="flex items-center flex-shrink-0 px-1.5 py-1 text-violet-600 dark:text-violet-300">{kind}</span>
        </>
      )}
      {fields?.map(([key, value]) => (
        <span key={key} className="flex items-center flex-shrink-0 border-l border-violet-200 dark:border-violet-500/30 bg-violet-50 dark:bg-violet-500/15 px-1.5 py-1 text-violet-700 dark:text-violet-200" title={`${key}: ${formatFieldValue(value)}`}>
          <span className="max-w-[24ch] truncate">{formatFieldValue(value)}</span>
        </span>
      ))}
      {nameVisible && (
        <>
          <Separator />
          <span className="flex flex-1 min-w-0 items-center bg-violet-50 dark:bg-violet-500/15 px-1.5 py-1 text-violet-700 dark:text-violet-200">
            <TailEllipsisText text={nameLine} />
          </span>
        </>
      )}
      <Separator />
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setShowName((v) => !v); onAdd?.() }}
        className="flex items-center flex-shrink-0 px-1.5 py-1 text-gray-400 dark:text-slate-500 hover:text-gray-700 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
        title={nameVisible ? 'Hide name' : 'Show name'}
        aria-label={nameVisible ? 'Hide name' : 'Show name'}
        aria-expanded={nameVisible}
      >
        <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d={nameVisible ? 'M5 12h14' : 'M12 5v14m-7-7h14'} />
        </svg>
      </button>
    </span>
  )
}

// ─── Chip variants ──────────────────────────────────────────────────────────

/** Fields whose references always point at records of the same kind as the record that holds them. */
export const SAME_KIND_REF_FIELDS = new Set(['_children', '_parents'])

/** In compact (table cell) mode, up to this many references are listed inline; more are shown as a stack. */
const MAX_INLINE_REFS = 3
/** Offset (px) of each chip behind the front one in a stack. */
const STACK_OFFSET_X = 4
const STACK_OFFSET_Y = 3

/**
 * Chips for tapp://{host}/{recordtype}/{id} references.
 * `resolvedObjects` (from a lookup) is optional; when present it supplies _kind and activeness.
 * `fallbackKind` is used for _kind while (or if) the lookup has not supplied one.
 * `compact` (table cells): more than MAX_INLINE_REFS references are drawn as a stack of the first two and the
 * last one, each peeking out from behind the previous, followed by a "+N" badge for the ones not drawn.
 */
export function TappRefChips({ uris, resolvedObjects = null, fallbackKind = null, onViewRecord, compact = false, fieldKeys = null }) {
  const renderChip = (uri, idx) => {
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
        name={obj?._name}
        fields={obj && fieldKeys?.length ? fieldKeys.map((k) => [k, obj[k]]) : null}
        onOpen={onViewRecord && parsed ? () => onViewRecord(obj ?? { _id: id }) : undefined}
      />
    )
  }

  if (compact && uris.length > MAX_INLINE_REFS) {
    const stackedIdx = [0, 1, uris.length - 1]
    const hiddenUris = uris.slice(2, -1)
    const layers = stackedIdx.length - 1
    return (
      <span className="flex items-center gap-1 min-w-0">
        {/* the first chip is in front; the others peek out from behind it. Margins reserve their room. */}
        <span
          className="relative isolate inline-flex flex-shrink-0"
          style={{ marginRight: STACK_OFFSET_X * layers, marginBottom: STACK_OFFSET_Y * layers }}
        >
          {stackedIdx.slice(1).map((idx, i) => (
            <span
              key={`${uris[idx]}-${idx}`}
              className="absolute inset-0 overflow-hidden opacity-70 pointer-events-none"
              style={{
                transform: `translate(${STACK_OFFSET_X * (i + 1)}px, ${STACK_OFFSET_Y * (i + 1)}px)`,
                zIndex: -(i + 1),
              }}
              aria-hidden="true"
              inert=""
            >
              {renderChip(uris[idx], idx)}
            </span>
          ))}
          {renderChip(uris[0], 0)}
        </span>
        <span
          className="inline-flex items-center justify-center min-w-4 h-4 px-1 border border-gray-200 dark:border-slate-700 bg-gray-100 dark:bg-slate-900/70 text-[9px] font-mono text-gray-700 dark:text-slate-200"
          title={[`${uris.length} references`, ...hiddenUris].join('\n')}
        >
          +{hiddenUris.length}
        </span>
      </span>
    )
  }

  // table cell with exactly two references: one per line
  const twoLines = compact && uris.length === 2

  return (
    <span className={`flex min-w-0 ${twoLines ? 'flex-col items-start gap-0.5' : `items-center gap-1 ${compact ? '' : 'flex-wrap'}`}`}>
      {uris.map((uri, idx) => renderChip(uri, idx))}
    </span>
  )
}

/**
 * Chip for a plain `_entityId` / `_listId` value, populated from the record's metadata fields when present.
 * `contextRecord` is the record the user expanded in the table (e.g. the entity/list whose reactions are listed);
 * when its id equals the referenced id it is the referenced record itself and takes precedence over metadata.
 * `contextKind` is the kind of that record when the record itself carries no `_kind` (domain-projected endpoints).
 */
export function RelatedIdChip({ fieldKey, record, contextRecord = null, contextKind = null, onViewRecord, fieldKeys = null }) {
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
      name={meta?._name}
      fields={meta && fieldKeys?.length ? fieldKeys.map((k) => [k, meta[k]]) : null}
      onOpen={onViewRecord ? () => onViewRecord({ _id: id }) : undefined}
    />
  )
}

/**
 * Resolves the records referenced by `row[fieldKey]` through `onResolveField`; shared via `cache` so each
 * (row, field, uris) is looked up once. Resolves to [] when the lookup is unavailable or fails.
 */
export function loadRefObjects(cache, onResolveField, row, fieldKey, uris) {
  const rowId = row?._id ?? row?.id
  if (!onResolveField || !cache || rowId === undefined || rowId === null) return Promise.resolve([])
  const cacheKey = `${rowId}::${fieldKey}::${uris.join('|')}`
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
  return pending
}

/**
 * Resource-table cell holding tapp:// reference(s). Records are resolved lazily with the same lookup used by the
 * expanded view (`onResolveField`) so that _kind and activeness can be shown. Results are shared through `cache`.
 * `fieldKeys` lists extra fields of the referenced records to show next to each chip's kind.
 */
export function TappRefCell({ row, fieldKey, uris, cache, onResolveField, fallbackKind = null, onViewRecord, fieldKeys = null }) {
  const rowId = row?._id ?? row?.id
  const [objects, setObjects] = useState(null)
  const cacheKey = `${rowId}::${fieldKey}::${uris.join('|')}`

  useEffect(() => {
    if (!onResolveField || !cache || rowId === undefined || rowId === null) return undefined
    let cancelled = false
    loadRefObjects(cache, onResolveField, row, fieldKey, uris).then((objs) => { if (!cancelled) setObjects(objs) })
    return () => { cancelled = true }
    // `row` and `uris` are intentionally omitted: the cache key already captures what the lookup depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, cache, onResolveField, fieldKey])

  return <TappRefChips uris={uris} resolvedObjects={objects} fallbackKind={fallbackKind} onViewRecord={onViewRecord} compact fieldKeys={fieldKeys} />
}
