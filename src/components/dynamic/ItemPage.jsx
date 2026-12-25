import { useCallback, useEffect, useMemo, useState } from 'react'
import { JsonEditor } from 'json-edit-react'
import { r18jvTheme } from '@json-edit-react/themes'
import { useNavigate, useParams, useOutletContext } from 'react-router-dom'
import { useApp } from '../../context/AppContext'
import { parseOasSpec } from '../../utils/oasParser'
import { useApiClient } from '../../services/apiClient'
import { useResourceList } from '../../hooks/useResourceList'
import Toast from '../ui/Toast'
import ConfirmDialog from '../ui/ConfirmDialog'
import { RefValueChips } from '../ui/RecordRefChip'
import { useRecordPopupTitle } from '../ui/popupTitle'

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
  _idempotencyKey: { label: 'Idempotency Key', desc: "Hashed string for uniqueness, computed using the record's fields.", type: 'string' },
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

const TYPE_COLOR = {
  datetime: 'text-violet-400',
  array: 'text-sky-400',
  number: 'text-sky-400',
  object: 'text-emerald-400',
  string: 'text-gray-400 dark:text-slate-500',
}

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

function detectFieldType(fieldKey, value, schema) {
  if (schema?.format === 'date-time' || MANAGED_FIELDS_META[fieldKey]?.type === 'datetime') return 'datetime'
  if (schema?.type === 'array' || Array.isArray(value) || MANAGED_FIELDS_META[fieldKey]?.type === 'array') return 'array'
  if (schema?.type === 'number' || schema?.type === 'integer' || typeof value === 'number' || MANAGED_FIELDS_META[fieldKey]?.type === 'number') return 'number'
  if (schema?.type === 'object' || (typeof value === 'object' && value !== null && !Array.isArray(value)) || MANAGED_FIELDS_META[fieldKey]?.type === 'object') return 'object'
  if (MANAGED_FIELDS_META[fieldKey]?.type) return MANAGED_FIELDS_META[fieldKey].type
  return typeof value === 'string' ? 'string' : (schema?.type ?? 'string')
}

const LONG_STRING_THRESHOLD = 80
function isLongString(val) {
  return typeof val === 'string' && val.length > LONG_STRING_THRESHOLD
}

function buildItemPath(template, id) {
 return template.replace(/\{[^}]+\}/, encodeURIComponent(id))
}

function formatValue(val) {
 if (Array.isArray(val)) return val.length === 0 ? '\u2014' : val.join(', ')
 if (val === null || val === undefined) return '\u2014'
 if (typeof val === 'object') return JSON.stringify(val)
 return String(val)
}

function EditorActions({ onCommit, onCancel }) {
 return (
 <div className="flex gap-2 mt-2">
 <button
 type="button"
 onClick={onCommit}
 className="px-2.5 py-1 text-xs bg-blue-600 hover:bg-blue-500 text-white transition-colors"
 >
 Apply
 </button>
 <button
 type="button"
 onClick={onCancel}
 className="px-2.5 py-1 text-xs border border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-300 hover:border-gray-400 dark:hover:border-slate-500 transition-colors"
 >
 Cancel
 </button>
 </div>
 )
}

function FieldEditor({ currentValue, schema, onCommit, onCancel }) {
 const rawType = schema?.type
 const format = schema?.format
 const enumVals = Array.isArray(schema?.enum) ? schema.enum : null
 const nullable =
 schema?.nullable === true ||
 (Array.isArray(rawType) && rawType.includes('null'))
 const actualType = Array.isArray(rawType)
 ? rawType.find((t) => t !== 'null') ?? 'string'
 : rawType ?? 'string'

 const [localVal, setLocalVal] = useState(currentValue)
 const [arrayInput, setArrayInput] = useState('')

 // Boolean
 if (actualType === 'boolean') {
 const opts = [true, false, ...(nullable ? [null] : [])]
 return (
 <div>
 <div className="flex gap-1.5 mt-1">
 {opts.map((v) => (
 <button
 key={String(v)}
 type="button"
 onClick={() => setLocalVal(v)}
 className={`px-2.5 py-1 text-xs border transition-colors ${
 localVal === v
 ? 'bg-blue-600 border-blue-500 text-white'
 : 'border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:border-gray-400 dark:hover:border-slate-500 hover:text-gray-700 dark:hover:text-slate-300'
 }`}
 >
 {v === null ? 'null' : String(v)}
 </button>
 ))}
 </div>
 <EditorActions onCommit={() => onCommit(localVal)} onCancel={onCancel} />
 </div>
 )
 }

 // Visibility (public / protected / private) → button group
 const VISIBILITY_VALS = ['public', 'protected', 'private']
 if (
 enumVals?.length === VISIBILITY_VALS.length &&
 VISIBILITY_VALS.every((v) => enumVals.includes(v))
 ) {
 const opts = [...enumVals, ...(nullable ? [null] : [])]
 return (
 <div>
 <div className="inline-flex mt-1 border border-gray-200 dark:border-slate-700 overflow-hidden">
 {opts.map((v) => (
 <button
 key={String(v)}
 type="button"
 onClick={() => setLocalVal(v)}
 className={`px-3 py-1.5 text-xs border-r border-gray-200 dark:border-slate-700 last:border-r-0 transition-colors ${
 localVal === v
 ? 'bg-blue-600 text-white'
 : 'bg-gray-50 dark:bg-slate-800 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700'
 }`}
 >
 {v === null ? 'null' : String(v)}
 </button>
 ))}
 </div>
 <EditorActions onCommit={() => onCommit(localVal)} onCancel={onCancel} />
 </div>
 )
 }

 // Enum
 if (enumVals?.length) {
 return (
 <div>
 <select
 value={localVal ?? ''}
 onChange={(e) => setLocalVal(e.target.value === '' ? null : e.target.value)}
 className="mt-1 w-full bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-600 px-2 py-1.5 text-sm text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
 >
 {nullable && <option value="">null</option>}
 {enumVals.map((v) => (
 <option key={v} value={v}>{v}</option>
 ))}
 </select>
 <EditorActions onCommit={() => onCommit(localVal)} onCancel={onCancel} />
 </div>
 )
 }

 // Date-time
 if (format === 'date-time') {
 const toInput = (v) => (v ? String(v).slice(0, 16) : '')
 const fromInput = (s) => (s ? new Date(s).toISOString() : null)
 return (
 <div>
 <input
 type="datetime-local"
 value={toInput(localVal)}
 onChange={(e) => setLocalVal(fromInput(e.target.value))}
 className="mt-1 w-full bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-600 px-2 py-1.5 text-sm text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
 />
 <EditorActions onCommit={() => onCommit(localVal)} onCancel={onCancel} />
 </div>
 )
 }

 // Number / Integer
 if (actualType === 'integer' || actualType === 'number') {
 return (
 <div>
 <input
 type="number"
 step={actualType === 'integer' ? 1 : 'any'}
 value={localVal ?? ''}
 onChange={(e) =>
 setLocalVal(e.target.value === '' ? null : Number(e.target.value))
 }
 className="mt-1 w-full bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-600 px-2 py-1.5 text-sm text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
 />
 <EditorActions onCommit={() => onCommit(localVal)} onCancel={onCancel} />
 </div>
 )
 }

 // Array
 if (actualType === 'array') {
 const arr = Array.isArray(localVal) ? localVal : []
 const addItem = () => {
 const trimmed = arrayInput.trim()
 if (!trimmed) return
 setLocalVal([...arr, trimmed])
 setArrayInput('')
 }
 return (
 <div className="mt-1">
 <div className="flex flex-wrap gap-1.5 mb-2 min-h-[24px]">
 {arr.length === 0 ? (
 <span className="text-xs text-gray-400 dark:text-slate-500 italic">empty — add items below</span>
 ) : (
 arr.map((it, i) => (
 <span
 key={i}
 className="flex items-center gap-1 px-2 py-0.5 bg-gray-100 dark:bg-slate-700 text-xs text-gray-800 dark:text-slate-200"
 >
 {String(it)}
 <button
 type="button"
 onClick={() => setLocalVal(arr.filter((_, j) => j !== i))}
 className="text-gray-400 dark:text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors leading-none ml-0.5"
 >
 ×
 </button>
 </span>
 ))
 )}
 </div>
 <div className="flex gap-1.5">
 <input
 value={arrayInput}
 onChange={(e) => setArrayInput(e.target.value)}
 onKeyDown={(e) => {
 if (e.key === 'Enter') { e.preventDefault(); addItem() }
 }}
 placeholder="Type item and press Enter"
 className="flex-1 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-600 px-2 py-1 text-xs text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
 />
 <button
 type="button"
 onClick={addItem}
 className="px-2 py-1 text-xs bg-gray-100 dark:bg-slate-700 hover:bg-gray-200 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-300 transition-colors"
 >
 Add
 </button>
 </div>
 <EditorActions onCommit={() => onCommit(localVal)} onCancel={onCancel} />
 </div>
 )
 }

 // Object
 if (actualType === 'object' || (typeof currentValue === 'object' && currentValue !== null && !Array.isArray(currentValue))) {
 return (
 <div className="mt-1">
 <JsonEditor
 data={localVal ?? {}}
 setData={setLocalVal}
 theme={r18jvTheme}
 sortKeys
 baseFontSize="14px"
 minWidth="100%"
 maxWidth="100%"
 />
 <EditorActions onCommit={() => onCommit(localVal)} onCancel={onCancel} />
 </div>
 )
 }

 // String / default
 return (
 <div>
 <input
 autoFocus
 type="text"
 value={localVal ?? ''}
 onChange={(e) => setLocalVal(e.target.value)}
 className="mt-1 w-full bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-600 px-2 py-1.5 text-sm text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
 />
 <EditorActions onCommit={() => onCommit(localVal)} onCancel={onCancel} />
 </div>
 )
}

const PencilIcon = () => (
 <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
 </svg>
)

const RevertIcon = () => (
 <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h10a8 8 0 018 8v2M3 10l6 6M3 10l6-6" />
 </svg>
)

const ADD_FIELD_TYPES = [
 { key: 'string', label: 'String' },
 { key: 'number', label: 'Number' },
 { key: 'boolean', label: 'Boolean' },
 { key: 'array', label: 'Array' },
 { key: 'object', label: 'Object' },
 { key: 'null', label: 'Null' },
]

function AddFieldRow({ onAdd }) {
 const [open, setOpen] = useState(false)
 const [fieldName, setFieldName] = useState('')
 const [fieldType, setFieldType] = useState('string')
 const [stringVal, setStringVal] = useState('')
 const [numberVal, setNumberVal] = useState('')
 const [boolVal, setBoolVal] = useState(true)
 const [arrayItems, setArrayItems] = useState([])
 const [arrayInput, setArrayInput] = useState('')
 const [objectVal, setObjectVal] = useState({})

 function reset() {
 setFieldName('')
 setFieldType('string')
 setStringVal('')
 setNumberVal('')
 setBoolVal(true)
 setArrayItems([])
 setArrayInput('')
 setObjectVal({})
 }

 function getValue() {
 switch (fieldType) {
 case 'number': return numberVal === '' ? 0 : Number(numberVal)
 case 'boolean': return boolVal
 case 'array': return arrayItems
 case 'object': return objectVal
 case 'null': return null
 default: return stringVal
 }
 }

 function handleConfirm() {
 const name = fieldName.trim()
 if (!name) return
 onAdd(name, getValue())
 reset()
 }

 const addArrayItem = () => {
 const trimmed = arrayInput.trim()
 if (!trimmed) return
 setArrayItems((prev) => [...prev, trimmed])
 setArrayInput('')
 }

 if (!open) {
 return (
 <button
 type="button"
 onClick={() => setOpen(true)}
 className="flex items-center gap-1 mt-1 text-xs text-gray-400 dark:text-slate-500 hover:text-gray-700 dark:hover:text-slate-300 transition-colors"
 >
 <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
 </svg>
 Add field
 </button>
 )
 }

 return (
 <div className="w-full lg:w-3/4 2xl:w-1/2 bg-gray-50 dark:bg-slate-800/40 border border-dashed border-gray-200 dark:border-slate-600 p-3 space-y-2.5">
 <div>
 <p className="text-[10px] text-gray-400 dark:text-slate-500 uppercase tracking-wide mb-1">Field name</p>
 <input
 autoFocus
 type="text"
 value={fieldName}
 onChange={(e) => setFieldName(e.target.value)}
 onKeyDown={(e) => { if (e.key === 'Enter') handleConfirm() }}
 placeholder="e.g. rating"
 className="w-full bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-600 px-2 py-1.5 text-sm text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
 />
 </div>

 <div>
 <p className="text-[10px] text-gray-400 dark:text-slate-500 uppercase tracking-wide mb-1">Type</p>
 <div className="inline-flex border border-gray-200 dark:border-slate-700 overflow-hidden">
 {ADD_FIELD_TYPES.map(({ key, label }) => (
 <button
 key={key}
 type="button"
 onClick={() => setFieldType(key)}
 className={`px-2.5 py-1 text-xs border-r border-gray-200 dark:border-slate-700 last:border-r-0 transition-colors ${
 fieldType === key
 ? 'bg-blue-600 text-white'
 : 'bg-gray-50 dark:bg-slate-800 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-700'
 }`}
 >
 {label}
 </button>
 ))}
 </div>
 </div>

 {fieldType === 'string' && (
 <div>
 <p className="text-[10px] text-gray-400 dark:text-slate-500 uppercase tracking-wide mb-1">Value</p>
 <input
 type="text"
 value={stringVal}
 onChange={(e) => setStringVal(e.target.value)}
 className="w-full bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-600 px-2 py-1.5 text-sm text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
 />
 </div>
 )}
 {fieldType === 'number' && (
 <div>
 <p className="text-[10px] text-gray-400 dark:text-slate-500 uppercase tracking-wide mb-1">Value</p>
 <input
 type="number"
 step="any"
 value={numberVal}
 onChange={(e) => setNumberVal(e.target.value)}
 className="w-full bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-600 px-2 py-1.5 text-sm text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
 />
 </div>
 )}
 {fieldType === 'boolean' && (
 <div>
 <p className="text-[10px] text-gray-400 dark:text-slate-500 uppercase tracking-wide mb-1">Value</p>
 <div className="flex gap-1.5">
 {[true, false].map((v) => (
 <button
 key={String(v)}
 type="button"
 onClick={() => setBoolVal(v)}
 className={`px-2.5 py-1 text-xs border transition-colors ${
 boolVal === v
 ? 'bg-blue-600 border-blue-500 text-white'
 : 'border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:border-gray-400 dark:hover:border-slate-500 hover:text-gray-700 dark:hover:text-slate-300'
 }`}
 >
 {String(v)}
 </button>
 ))}
 </div>
 </div>
 )}
 {fieldType === 'array' && (
 <div>
 <p className="text-[10px] text-gray-400 dark:text-slate-500 uppercase tracking-wide mb-1">Items</p>
 <div className="flex flex-wrap gap-1.5 mb-2 min-h-[24px]">
 {arrayItems.length === 0 ? (
 <span className="text-xs text-gray-400 dark:text-slate-500 italic">No items yet</span>
 ) : (
 arrayItems.map((it, i) => (
 <span key={i} className="flex items-center gap-1 px-2 py-0.5 bg-gray-100 dark:bg-slate-700 text-xs text-gray-800 dark:text-slate-200">
 {String(it)}
 <button
 type="button"
 onClick={() => setArrayItems((prev) => prev.filter((_, j) => j !== i))}
 className="text-gray-400 dark:text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors leading-none"
 >
 &times;
 </button>
 </span>
 ))
 )}
 </div>
 <div className="flex gap-1.5">
 <input
 value={arrayInput}
 onChange={(e) => setArrayInput(e.target.value)}
 onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addArrayItem() } }}
 placeholder="Type item and press Enter"
 className="flex-1 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-600 px-2 py-1 text-xs text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
 />
 <button type="button" onClick={addArrayItem} className="px-2 py-1 text-xs bg-gray-100 dark:bg-slate-700 hover:bg-gray-200 dark:hover:bg-slate-600 text-gray-700 dark:text-slate-300 transition-colors">Add</button>
 </div>
 </div>
 )}
 {fieldType === 'object' && (
 <div>
 <p className="text-[10px] text-gray-400 dark:text-slate-500 uppercase tracking-wide mb-1">Value (JSON)</p>
 <JsonEditor
 data={objectVal}
 setData={setObjectVal}
 theme={r18jvTheme}
 sortKeys
 baseFontSize="14px"
 minWidth="100%"
 maxWidth="100%"
 />
 </div>
 )}
 {fieldType === 'null' && (
 <p className="text-xs text-gray-400 dark:text-slate-500 italic">Value will be set to null</p>
 )}

 <div className="flex gap-2">
 <button
 type="button"
 onClick={handleConfirm}
 disabled={!fieldName.trim()}
 className="px-2.5 py-1 text-xs bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white transition-colors"
 >
 Add
 </button>
 <button
 type="button"
 onClick={() => { reset(); setOpen(false) }}
 className="px-2.5 py-1 text-xs border border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-300 hover:border-gray-400 dark:hover:border-slate-500 transition-colors"
 >
 Cancel
 </button>
 </div>
 </div>
 )
}

// Fields that can never be edited.
const READ_ONLY_FIELDS = new Set(['_id', '_relationMetadata', '_fromMetadata', '_toMetadata'])

function EditableFieldRow({
  fieldKey,
  displayValue,
  schema,
  isEditing,
  isPending,
  canEdit: canEditProp,
  isLongString,
  record,
  onViewRecord,
  onEdit,
  onCommit,
  onCancel,
  onRevert,
}) {
  const [objectExpanded, setObjectExpanded] = useState(false)
  const canEdit = canEditProp && !READ_ONLY_FIELDS.has(fieldKey)
  const isObjectView = typeof displayValue === 'object' && displayValue !== null && !Array.isArray(displayValue)
  const detectedType = detectFieldType(fieldKey, displayValue, schema)

  if (isEditing) {
    return (
      <div className="w-full lg:w-3/4 2xl:w-1/2 bg-gray-50 dark:bg-slate-800/40 border border-gray-200 dark:border-slate-700/60 p-2.5 my-1">
        <div className="flex items-center gap-2 mb-1">
          <span className={`flex-shrink-0 ${TYPE_COLOR[detectedType] ?? 'text-gray-400 dark:text-slate-500'}`}>
            <TypeIcon type={detectedType} />
          </span>
          <span className="text-gray-600 dark:text-slate-400 text-xs font-mono">{fieldKey}</span>
        </div>
        <FieldEditor
          currentValue={displayValue}
          schema={schema}
          onCommit={onCommit}
          onCancel={onCancel}
        />
      </div>
    )
  }

  return (
    <div className="py-1.5 min-w-0 group">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className={`flex-shrink-0 ${TYPE_COLOR[detectedType] ?? 'text-gray-400 dark:text-slate-500'}`}>
          <TypeIcon type={detectedType} />
        </span>
        <span className="inline-flex items-center gap-1 flex-shrink-0 w-40">
          <span className="text-gray-600 dark:text-slate-500 text-xs font-mono truncate" title={fieldKey}>
            {fieldKey}
          </span>
        </span>
        <span className="min-w-0 flex-1 flex items-center gap-2">
          <span className="min-w-0 flex items-center gap-1.5">
            {isPending && (
              <span className="w-1.5 h-1.5 bg-amber-400 shrink-0" title="Unsaved change" />
            )}
            {isObjectView ? (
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
              <RefValueChips
                fieldKey={fieldKey}
                value={displayValue}
                record={record}
                onViewRecord={onViewRecord}
                fallback={(
                  <span
                    className={`text-[11px] font-mono break-all ${
                      isPending
                        ? 'text-amber-700 dark:text-amber-200'
                        : displayValue === null || displayValue === undefined
                        ? 'text-gray-400 dark:text-slate-500 italic'
                        : 'text-gray-800 dark:text-slate-200'
                    }`}
                  >
                    {formatValue(displayValue)}
                  </span>
                )}
              />
            )}
          </span>
          <div className="flex items-center gap-0.5 flex-shrink-0">
            {isPending && onRevert && (
              <button
                type="button"
                onClick={onRevert}
                className="opacity-0 group-hover:opacity-100 flex items-center justify-center w-5 h-5 text-amber-500 hover:text-amber-300 hover:bg-gray-100 dark:hover:bg-slate-700 transition-all"
                aria-label={`Revert ${fieldKey}`}
                title="Revert to original"
              >
                <RevertIcon />
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="opacity-0 group-hover:opacity-100 flex items-center justify-center w-5 h-5 text-gray-400 dark:text-slate-500 hover:text-gray-700 dark:hover:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700 transition-all"
                aria-label={`Edit ${fieldKey}`}
                title={`Edit ${fieldKey}`}
              >
                <PencilIcon />
              </button>
            )}
          </div>
        </span>
      </div>
      {isObjectView && objectExpanded && (
        <pre className="ml-6 mt-1 text-xs font-mono text-gray-700 dark:text-slate-300 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 p-2 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">
          {JSON.stringify(displayValue, null, 2)}
        </pre>
      )}
    </div>
  )
}

function LongTextRow({
  fieldKey,
  value,
  schema,
  isEditing,
  isPending,
  canEdit,
  onEdit,
  onCommit,
  onCancel,
  onRevert,
}) {
  const [expanded, setExpanded] = useState(false)
  const firstLine = typeof value === 'string' ? value.split('\n')[0] : String(value ?? '')

  if (isEditing) {
    return (
      <div className="w-full lg:w-3/4 2xl:w-1/2 bg-gray-50 dark:bg-slate-800/40 border border-gray-200 dark:border-slate-700/60 p-2.5">
        <p className="text-[11px] font-mono text-gray-500 dark:text-slate-400 mb-1">{fieldKey}</p>
        <FieldEditor currentValue={value} schema={schema} onCommit={onCommit} onCancel={onCancel} />
      </div>
    )
  }

  return (
    <div className="group">
      <div className="flex items-center justify-between mb-0.5">
        <p className="text-[11px] font-mono text-gray-500 dark:text-slate-400">{fieldKey}</p>
        <div className="flex items-center gap-0.5">
          {isPending && onRevert && (
            <button
              type="button"
              onClick={onRevert}
              className="opacity-0 group-hover:opacity-100 flex items-center justify-center w-5 h-5 text-amber-500 hover:text-amber-400 hover:bg-gray-100 dark:hover:bg-slate-700 transition-all"
              title="Revert to original"
              aria-label={`Revert ${fieldKey}`}
            >
              <RevertIcon />
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={onEdit}
              className="opacity-0 group-hover:opacity-100 flex items-center justify-center w-5 h-5 text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700 transition-all"
              title={`Edit ${fieldKey}`}
              aria-label={`Edit ${fieldKey}`}
            >
              <PencilIcon />
            </button>
          )}
        </div>
      </div>
      {expanded ? (
        <p className={`text-xs whitespace-pre-wrap break-words leading-relaxed ${isPending ? 'text-amber-700 dark:text-amber-200' : 'text-gray-800 dark:text-slate-200'}`}>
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
          <span className={`min-w-0 truncate text-xs leading-relaxed ${isPending ? 'text-amber-700 dark:text-amber-200' : 'text-gray-800 dark:text-slate-200'}`}>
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

export default function ItemPage() {
  const { tagSlug, itemId } = useParams()
  const navigate = useNavigate()
  const outletContext = useOutletContext()
  const popupDepth = outletContext?.popupDepth ?? 0
  const onFetchRelatedRecord = outletContext?.onFetchRelatedRecord
  const renderViewPopup = outletContext?.renderViewPopup
 const { oasSpec } = useApp()
 const api = useApiClient()
 const { navItems } = parseOasSpec(oasSpec)
 const navItem = navItems.find((n) => n.id === tagSlug)

 const itemPath = useMemo(() => {
 if (!navItem?.itemPathTemplate || !itemId) return null
 return buildItemPath(navItem.itemPathTemplate, itemId)
 }, [navItem?.itemPathTemplate, itemId])

 const fetcher = useCallback((signal) => {
 if (!itemPath) return Promise.resolve([])
 return api.get(itemPath, signal).then((obj) => [obj])
 }, [api, itemPath])

 const { data, loading, error, refresh } = useResourceList(fetcher)
 const item = data[0] ?? {}

 const [tab, setTab] = useState('fields')
 const [managedFieldsOpen, setManagedFieldsOpen] = useState(false)
 const [bodyText, setBodyText] = useState('{}')
 const [jsonData, setJsonData] = useState({})
 const [jsonEditorEnabled, setJsonEditorEnabled] = useState(true)
 const [jsonCopied, setJsonCopied] = useState(false)
 const [actionError, setActionError] = useState(null)
 const [actionSuccess, setActionSuccess] = useState(null)
 const [acting, setActing] = useState(false)
 const [confirmDelete, setConfirmDelete] = useState(false)
 const [toastError, setToastError] = useState(null)
 const [viewedRecord, setViewedRecord] = useState(null) // record whose view pop-up is stacked on top of this one

 // Inline edit state
 const [editingField, setEditingField] = useState(null)
 const [pendingEdits, setPendingEdits] = useState({})
 const [patchSaving, setPatchSaving] = useState(false)
 const [patchError, setPatchError] = useState(null)
 const [toastSuccess, setToastSuccess] = useState(null)
 const [activating, setActivating] = useState(false)
 const [deactivating, setDeactivating] = useState(false)
 const [pendingActivate, setPendingActivate] = useState(false)
 const [pendingDeactivate, setPendingDeactivate] = useState(false)

 useEffect(() => {
 if (data[0]) {
 setBodyText(JSON.stringify(data[0], null, 2))
 setJsonData(data[0])
 setPendingEdits({})
 setEditingField(null)
 }
 }, [data])

 useEffect(() => {
 if (!toastError) return undefined
 const timeoutId = window.setTimeout(() => setToastError(null), 3500)
 return () => window.clearTimeout(timeoutId)
 }, [toastError])

 useEffect(() => {
 if (!toastSuccess) return undefined
 const timeoutId = window.setTimeout(() => setToastSuccess(null), 3500)
 return () => window.clearTimeout(timeoutId)
 }, [toastSuccess])

 async function copyJson() {
  try {
   await navigator.clipboard.writeText(jsonEditorEnabled ? JSON.stringify(jsonData, null, 2) : bodyText)
   setJsonCopied(true)
   setTimeout(() => setJsonCopied(false), 1800)
  } catch {
   // clipboard permission can be denied
  }
 }

 function toggleJsonEditor() {
  if (jsonEditorEnabled) {
   setBodyText(JSON.stringify(jsonData, null, 2))
   setActionError(null)
   setJsonEditorEnabled(false)
   return
  }
  try {
   setJsonData(JSON.parse(bodyText || '{}'))
   setActionError(null)
   setJsonEditorEnabled(true)
  } catch (err) {
   setActionError(`Invalid JSON: ${err.message}`)
  }
 }

 function close() {
 navigate(`/r/${tagSlug}`)
 }

 async function runAction(type) {
 setActionError(null)
 setActionSuccess(null)
 setActing(true)
 try {
 if (type === 'delete') {
 await api.del(itemPath)
 close()
 return
 }
 const payload = jsonEditorEnabled ? jsonData : JSON.parse(bodyText || '{}')
 if (type === 'patch') {
 await api.patch(itemPath, payload)
 setActionSuccess('PATCH successful')
 } else if (type === 'put') {
 await api.put(itemPath, payload)
 setActionSuccess('PUT successful')
 }
 await refresh()
 } catch (err) {
 const message = err?.message ?? 'Operation failed'
 setActionError(message)
 setToastError(message)
 } finally {
 setActing(false)
 }
 }

 async function handleInlinePatch() {
 setPatchSaving(true)
 setPatchError(null)
 try {
 await api.patch(itemPath, pendingEdits)
 await refresh()
 setPendingEdits({})
 setEditingField(null)
 setToastSuccess('Changes saved successfully')
 } catch (err) {
 const message = err?.message ?? 'Save failed'
 setPatchError({
 message,
 details: err?.body?.error?.details ?? [],
 })
 setToastError(message)
 } finally {
 setPatchSaving(false)
 }
 }

 async function handleActivate() {
 setActivating(true)
 try {
 const bothEmpty = !item._validFromDateTime && !item._validUntilDateTime
 const payload = bothEmpty
 ? { _validFromDateTime: new Date().toISOString() }
 : { _validUntilDateTime: null }
 await api.patch(itemPath, payload)
 await refresh()
 setToastSuccess(bothEmpty ? 'Activated successfully' : 'Reactivated successfully')
 } catch (err) {
 setToastError(err?.message ?? 'Activate failed')
 } finally {
 setActivating(false)
 }
 }

 async function handleDeactivate() {
 setDeactivating(true)
 try {
 await api.patch(itemPath, { _validUntilDateTime: new Date().toISOString() })
 await refresh()
 setToastSuccess('Deactivated successfully')
 } catch (err) {
 setToastError(err?.message ?? 'Deactivate failed')
 } finally {
 setDeactivating(false)
 }
 }

 function commitEdit(key, value) {
 setPendingEdits((prev) => ({ ...prev, [key]: value }))
 setEditingField(null)
 }

 function revertEdit(key) {
 setPendingEdits((prev) => {
 const next = { ...prev }
 delete next[key]
 return next
 })
 }

 const displayRecord = { ...item, ...pendingEdits }
 const { kind: popupKind, name: titleName } = useRecordPopupTitle({
   record: displayRecord,
   fallbackRecord: item,
   itemKind: navItem?.kind ?? navItem?.label ?? 'Record',
   onFetchRelation: onFetchRelatedRecord,
 })

 if (!navItem || !itemPath) return null

 const schemaProps = navItem.itemSchemaProps ?? {}
 const hasEdit = navItem.itemMethods?.some((m) => ['patch', 'put', 'delete'].includes(m))
 const hasPatch = navItem.itemMethods?.includes('patch')
 const bothEmpty = !item._validFromDateTime && !item._validUntilDateTime
 const bothPopulated = !!item._validFromDateTime && !!item._validUntilDateTime
 const isReactivate = bothPopulated
 const canActivate = hasPatch && '_validFromDateTime' in schemaProps && (bothEmpty || bothPopulated)
 const canDeactivate = hasPatch && '_validUntilDateTime' in schemaProps && !!item._validFromDateTime && new Date(item._validFromDateTime) <= new Date()
 const decodedId = decodeURIComponent(itemId ?? '')
 const hasPendingEdits = Object.keys(pendingEdits).length > 0
 const popupName = titleName ?? decodedId ?? navItem.label
 const onViewRecord = renderViewPopup ? (ref) => { if (ref?._id ?? ref?.id) setViewedRecord(ref) } : undefined

 return (
   <>
     {/* Backdrop */}
     <div
       className="fixed inset-0 bg-black/40"
       style={{ zIndex: 40 + 2 * popupDepth }}
       onClick={close}
       aria-hidden="true"
     />

     {/* Pop-up panel */}
     <div
       className="fixed bottom-0 flex flex-col bg-white dark:bg-slate-950 border border-b-0 border-gray-200 dark:border-slate-700 shadow-2xl"
       style={(() => {
         const top = Math.round(32 + 192 * (1 - 0.65 ** popupDepth))
         const side = Math.round(32 + 96 * (1 - 0.6 ** popupDepth))
         return { top, left: side, right: side, zIndex: 41 + 2 * popupDepth }
       })()}
       role="dialog"
       aria-modal={true}
     >
       {/* Header */}
       <div className="flex items-start justify-between gap-2 flex-shrink-0 px-4 pt-3 pb-1 min-w-0">
         {(popupKind || popupName) && (
           <div className="min-w-0">
             {popupKind && <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-slate-500 truncate">{popupKind}</div>}
             {popupName && <div className="text-base font-semibold text-gray-900 dark:text-slate-100 truncate" title={popupName}>{popupName}</div>}
           </div>
         )}
         <button
           type="button"
           onClick={close}
           className="ml-auto flex-shrink-0 flex items-center justify-center w-8 h-8 -mt-1 -mr-1.5 text-gray-400 dark:text-slate-500 hover:text-gray-800 dark:hover:text-slate-200 transition-colors"
           title="Close pop-up"
           aria-label="Close pop-up"
         >
           <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
             <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
           </svg>
         </button>
       </div>

       {/* Tab bar */}
       <div className="flex items-stretch border-b border-gray-200 dark:border-slate-800 flex-shrink-0">
         <div className="flex items-stretch overflow-x-auto min-w-0">
           {['fields', ...(hasEdit ? ['edit'] : [])].map((t) => (
             <button
               key={t}
               type="button"
               onClick={() => setTab(t)}
               className={`px-4 py-2.5 text-xs font-medium whitespace-nowrap border-b-2 transition-colors ${
                 tab === t
                   ? 'border-blue-500 text-blue-600 dark:text-blue-300'
                   : 'border-transparent text-gray-500 dark:text-slate-400 hover:text-gray-800 dark:hover:text-slate-200 hover:border-gray-300 dark:hover:border-slate-600'
               }`}
             >
               {t === 'fields' ? (
                 <span className="flex items-center gap-1.5">
                   Fields
                   {hasPendingEdits && (
                     <span className="w-1.5 h-1.5 bg-amber-400 shrink-0" title="Unsaved changes" />
                   )}
                 </span>
               ) : 'JSON'}
             </button>
           ))}
         </div>
       </div>

       {/* Content */}
       <div className="flex-1 min-h-0 overflow-y-auto bg-gray-50 dark:bg-slate-900/60 border-t border-gray-100 dark:border-slate-700/40 px-4 pt-2.5 pb-3">
 {tab === 'fields' && (() => {
   const businessKeys = [
     ...('_name' in item || '_name' in schemaProps ? ['_name'] : []),
     ...new Set([
       ...Object.keys(item).filter((k) => !k.startsWith('_')),
       ...Object.keys(schemaProps).filter((k) => !k.startsWith('_')),
       ...Object.keys(pendingEdits).filter((k) => !k.startsWith('_')),
     ]),
   ]

   const managedKeys = []
   for (const k of MANAGED_FIELD_ORDER) {
     if (k === '_name') continue
     if (k in item || k in schemaProps || k in pendingEdits) {
       managedKeys.push(k)
     }
   }
   for (const k of Object.keys(item)) {
     if (k.startsWith('_') && k !== '_name' && !managedKeys.includes(k)) {
       managedKeys.push(k)
     }
   }
   for (const k of Object.keys(pendingEdits)) {
     if (k.startsWith('_') && k !== '_name' && !managedKeys.includes(k)) {
       managedKeys.push(k)
     }
   }

   const allKeys = [...new Set([...businessKeys, ...managedKeys])]
   const longStringFields = allKeys
     .map((key) => {
       const val = pendingEdits[key] !== undefined ? pendingEdits[key] : (key in item ? item[key] : null)
       return { key, val, schema: schemaProps[key] }
     })
     .filter(({ val }) => isLongString(val))

   return (
     <>
       <p className="text-[11px] uppercase tracking-wider text-gray-500 dark:text-slate-400 font-semibold mb-2">Fields</p>

       {loading ? (
         <p className="text-gray-500 dark:text-slate-400 text-sm">Loading…</p>
       ) : error ? (
         <p className="text-red-400 text-sm">{error}</p>
       ) : (
         <>
           {/* Business fields */}
           <div>
             {businessKeys.map((key) => {
               const val = pendingEdits[key] !== undefined ? pendingEdits[key] : (key in item ? item[key] : null)
               return (
                 <EditableFieldRow
                   key={key}
                   fieldKey={key}
                   displayValue={val}
                   schema={schemaProps[key]}
                   isEditing={editingField === key}
                   isPending={key in pendingEdits}
                   canEdit={hasPatch}
                   isLongString={isLongString(val)}
                   record={displayRecord}
                   onViewRecord={onViewRecord}
                   onEdit={() => setEditingField(key)}
                   onCommit={(v) => commitEdit(key, v)}
                   onCancel={() => setEditingField(null)}
                   onRevert={() => revertEdit(key)}
                 />
               )
             })}
           </div>
           {hasPatch && navItem.itemAllowsAdditionalProps && (
             <AddFieldRow onAdd={(name, val) => commitEdit(name, val)} />
           )}
           {/* Managed fields */}
           {managedKeys.length > 0 && (
             <div className="border-t border-gray-100 dark:border-slate-800/70 pt-2.5 mt-3">
               <button
                 onClick={() => setManagedFieldsOpen((o) => !o)}
                 className="flex items-center gap-1.5 mb-2 group cursor-pointer"
                 aria-label={managedFieldsOpen ? 'Collapse managed fields' : 'Expand managed fields'}
               >
                 <p className="text-[11px] uppercase tracking-wider text-gray-500 dark:text-slate-400 font-semibold group-hover:text-gray-700 dark:group-hover:text-slate-300 transition-colors">
                   Managed fields
                 </p>
                 <svg
                   className={`w-3 h-3 text-gray-400 dark:text-slate-500 group-hover:text-gray-600 dark:group-hover:text-slate-300 transition-transform ${managedFieldsOpen ? 'rotate-180' : ''}`}
                   fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"
                 >
                   <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                 </svg>
               </button>
               {managedFieldsOpen && (
                 <div>
                   {managedKeys.map((key) => {
                     const val = pendingEdits[key] !== undefined ? pendingEdits[key] : (key in item ? item[key] : null)
                     return (
                       <EditableFieldRow
                         key={key}
                         fieldKey={key}
                         displayValue={val}
                         schema={schemaProps[key]}
                         isEditing={editingField === key}
                         isPending={key in pendingEdits}
                         canEdit={hasPatch}
                         isLongString={isLongString(val)}
                         record={displayRecord}
                         onViewRecord={onViewRecord}
                         onEdit={() => setEditingField(key)}
                         onCommit={(v) => commitEdit(key, v)}
                         onCancel={() => setEditingField(null)}
                         onRevert={() => revertEdit(key)}
                       />
                     )
                   })}
                 </div>
               )}
             </div>
           )}

           {/* Long text fields section */}
           {longStringFields.length > 0 && (
             <div className="mt-3 pt-2.5 border-t border-gray-100 dark:border-slate-800/70 -mx-4 px-4 flex flex-col gap-2">
               {longStringFields.map(({ key, val, schema }) => (
                 <LongTextRow
                   key={key}
                   fieldKey={key}
                   value={val}
                   schema={schema}
                   isEditing={editingField === key}
                   isPending={key in pendingEdits}
                   canEdit={hasPatch}
                   onEdit={() => setEditingField(key)}
                   onCommit={(v) => commitEdit(key, v)}
                   onCancel={() => setEditingField(null)}
                   onRevert={() => revertEdit(key)}
                 />
               ))}
             </div>
           )}
         </>
       )}
     </>
   )
 })()}

{tab === 'edit' && (
<div className="space-y-2">
 <div className="flex items-center justify-between gap-2">
   <p className="text-xs text-gray-500 dark:text-slate-400">Request body (JSON)</p>
   <div className="flex items-stretch gap-2">
   <button
     type="button"
     onClick={toggleJsonEditor}
     className="px-2.5 py-1 text-xs border border-gray-200 dark:border-slate-600 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:border-gray-300 dark:hover:border-slate-500 transition-colors"
     title={jsonEditorEnabled ? 'Switch to plain text (paste a whole JSON body)' : 'Switch back to the visual JSON editor'}
   >
     {jsonEditorEnabled ? 'Disable editor (plain text)' : 'Enable editor'}
   </button>
   <button
     type="button"
     onClick={copyJson}
     className={`flex items-center justify-center w-7 border transition-colors ${
       jsonCopied
         ? 'border-emerald-500 dark:border-emerald-600 bg-emerald-50 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-300'
         : 'border-gray-200 dark:border-slate-700 text-gray-400 dark:text-slate-400 hover:text-gray-600 dark:hover:text-slate-200 hover:border-gray-300 dark:hover:border-slate-500'
     }`}
     title={jsonCopied ? 'Copied' : 'Copy JSON'}
     aria-label="Copy JSON"
   >
     {jsonCopied ? (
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
 </div>
 {jsonEditorEnabled ? (
   <JsonEditor
     data={jsonData}
     setData={setJsonData}
     theme={r18jvTheme}
     sortKeys
     baseFontSize="14px"
     minWidth="100%"
     maxWidth="100%"
   />
 ) : (
   <textarea
     value={bodyText}
     onChange={(e) => setBodyText(e.target.value)}
     rows={12}
     className="w-full bg-white dark:bg-slate-950 border border-gray-200 dark:border-slate-800 p-3 text-xs font-mono text-gray-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
     placeholder={'{\n"_name":"Updated name"\n}'}
     spellCheck={false}
   />
 )}
</div>
)}
</div>

{/* Sticky footer — action buttons */}
<div className="flex flex-col gap-2 px-4 py-2.5 border-t border-gray-100 dark:border-slate-800/70 bg-white dark:bg-slate-950 flex-shrink-0">
  {tab === 'fields' && patchError && (
    <div className="text-red-500 dark:text-red-400 text-xs space-y-0.5">
      <p>{patchError.message}</p>
      {patchError.details?.length > 0 && (
        <ul className="list-disc list-inside space-y-0.5 text-red-400 dark:text-red-300 text-[11px]">
          {patchError.details.map((d, i) => (
            <li key={i}>{d.field ? `${d.field}: ${d.message}` : d.message}</li>
          ))}
        </ul>
      )}
    </div>
  )}
  {tab === 'edit' && actionError && <p className="text-red-400 text-xs">{actionError}</p>}
  {tab === 'edit' && actionSuccess && <p className="text-emerald-400 text-xs">{actionSuccess}</p>}
  <div className="flex items-center justify-between gap-2">
    <div className="flex items-center gap-2">
      {tab === 'fields' ? (
        <>
          {hasPendingEdits && (
            <>
              <button
                type="button"
                onClick={handleInlinePatch}
                disabled={patchSaving}
                className="px-3 py-1.5 text-xs bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors"
              >
                {patchSaving
                  ? 'Saving…'
                  : `Save ${Object.keys(pendingEdits).length} change${Object.keys(pendingEdits).length > 1 ? 's' : ''}`}
              </button>
              <button
                type="button"
                onClick={() => { setPendingEdits({}); setEditingField(null); setPatchError(null) }}
                disabled={patchSaving}
                className="px-3 py-1.5 text-xs border border-gray-200 dark:border-slate-600 text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-300 hover:border-gray-400 dark:hover:border-slate-500 disabled:opacity-50 transition-colors"
              >
                Discard
              </button>
            </>
          )}
          {(canActivate || canDeactivate) && (
            <div className="inline-flex border border-gray-200 dark:border-slate-700 overflow-hidden">
              {canActivate && (
                <button
                  type="button"
                  onClick={() => setPendingActivate(true)}
                  disabled={activating}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white disabled:opacity-50 transition-colors"
                  title={isReactivate ? 'Clear valid-until date' : 'Set valid from now'}
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  {activating ? (isReactivate ? 'Reactivating…' : 'Activating…') : (isReactivate ? 'Reactivate' : 'Activate')}
                </button>
              )}
              {canActivate && canDeactivate && <span className="w-px bg-gray-200 dark:bg-slate-700" />}
              {canDeactivate && (
                <button
                  type="button"
                  onClick={() => setPendingDeactivate(true)}
                  disabled={deactivating}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white disabled:opacity-50 transition-colors"
                  title="Set valid until now"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
                  </svg>
                  {deactivating ? 'Deactivating…' : 'Deactivate'}
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        navItem.itemMethods.includes('put') && (
          <button
            type="button"
            onClick={() => runAction('put')}
            disabled={acting}
            className="px-3 py-1.5 text-xs bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white transition-colors"
          >
            Replace
          </button>
        )
      )}
    </div>
    {navItem.itemMethods.includes('delete') && (
      <button
        type="button"
        onClick={() => setConfirmDelete(true)}
        disabled={acting}
        className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 hover:bg-gray-50 dark:hover:bg-slate-800 text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white border border-gray-200 dark:border-slate-700 hover:border-gray-300 dark:hover:border-slate-600 disabled:opacity-50 transition-colors"
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
        </svg>
        Delete
      </button>
    )}
  </div>
</div>
</div>


 {viewedRecord && renderViewPopup(viewedRecord, popupDepth + 1, () => setViewedRecord(null))}

 <Toast message={toastSuccess} onClose={() => setToastSuccess(null)} type="success" />
 <Toast message={toastError} onClose={() => setToastError(null)} type="error" />
 <ConfirmDialog
 open={confirmDelete}
 title="Delete this record?"
 message="This action cannot be undone."
 confirmLabel="Yes, delete"
 onConfirm={() => { setConfirmDelete(false); runAction('delete') }}
 onCancel={() => setConfirmDelete(false)}
 />
 <ConfirmDialog
 open={pendingActivate}
 title={isReactivate ? 'Reactivate this record?' : 'Activate this record?'}
 message={
 isReactivate
 ? 'This will clear the valid-until date, making the record active again. You can undo this later by editing the field.'
 : 'This will set the valid-from date to now. You can undo this later by editing the field.'
 }
 confirmLabel={isReactivate ? 'Yes, reactivate' : 'Yes, activate'}
 confirmVariant="success"
 onConfirm={() => { setPendingActivate(false); handleActivate() }}
 onCancel={() => setPendingActivate(false)}
 />
 <ConfirmDialog
 open={pendingDeactivate}
 title="Deactivate this record?"
 message="This will set the valid-until date to now, making the record inactive. You can undo this later by editing the field."
 confirmLabel="Yes, deactivate"
 confirmVariant="warning"
 onConfirm={() => { setPendingDeactivate(false); handleDeactivate() }}
 onCancel={() => setPendingDeactivate(false)}
 />
 </>
 )
}
