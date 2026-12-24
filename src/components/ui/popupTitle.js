import { useEffect, useState } from 'react'
import { getRelatedIdMetadata } from './RecordRefChip'

const nonEmpty = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

/**
 * Heading of a record pop-up, shared by the viewing and the editing pop-ups so both name a record the same way:
 * its own `_name`; for a reaction without a name "<kind> on <name of the referenced entity/list>".
 * The referenced name comes from the reaction's metadata, or is fetched with `onFetchRelation(id)` when `enabled`.
 * `fallbackRecord` is the record as first known (e.g. the table row) and backs up `record` where it lacks something.
 * Returns { kind, name } - `name` is null while nothing is known.
 */
export function useRecordPopupTitle({ record, fallbackRecord = null, itemKind = null, onFetchRelation, enabled = true }) {
  const kind = record?._kind ?? fallbackRecord?._kind ?? itemKind
  const ownName = nonEmpty(record?._name) ?? nonEmpty(fallbackRecord?._name)
  const isReaction = record?._recordType === 'entityReaction' || record?._recordType === 'listReaction'
    || (!!record?._entityId !== !!record?._listId)
  const relatedFieldKey = record?._entityId && !record?._listId
    ? '_entityId'
    : record?._listId && !record?._entityId
      ? '_listId'
      : null
  const relatedId = relatedFieldKey ? record[relatedFieldKey] : null
  const relatedMeta = relatedFieldKey
    ? (getRelatedIdMetadata(relatedFieldKey, record) ?? getRelatedIdMetadata(relatedFieldKey, fallbackRecord))
    : null
  const metaRelatedName = nonEmpty(relatedMeta?._name)
  const [fetchedRelatedName, setFetchedRelatedName] = useState(null)

  useEffect(() => {
    if (!enabled || ownName || !isReaction || !relatedId || metaRelatedName || !onFetchRelation) {
      setFetchedRelatedName(null)
      return undefined
    }
    let cancelled = false
    onFetchRelation(relatedId)
      .then((res) => { if (!cancelled) setFetchedRelatedName(nonEmpty(res?.record?._name)) })
      .catch(() => { if (!cancelled) setFetchedRelatedName(null) })
    return () => { cancelled = true }
  }, [enabled, ownName, isReaction, relatedId, metaRelatedName, onFetchRelation])

  const relatedName = metaRelatedName ?? fetchedRelatedName
  const name = ownName ?? (isReaction && relatedName ? (kind ? `${kind} on ${relatedName}` : relatedName) : null)
  return { kind, name }
}
