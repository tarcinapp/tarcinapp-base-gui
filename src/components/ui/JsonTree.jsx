import { useState } from 'react'
import { JsonEditor } from 'json-edit-react'
import { githubDarkTheme, r18jvTheme } from '@json-edit-react/themes'
import { useTheme } from '../../context/ThemeContext'

// Server-computed fields: the JSON editor shows them (a PUT must echo them back
// unchanged) but never lets the user change, remove or restructure them.
const JSON_EDITOR_READ_ONLY_KEYS = new Set(['_fromMetadata', '_toMetadata', '_relationMetadata', '_recordType'])
const isEditable = ({ path }) => !JSON_EDITOR_READ_ONLY_KEYS.has(path[0])
const grayOut = ({ path }) => (path.length === 1 && !isEditable({ path }) ? { opacity: 0.5 } : null)

export const jsonEditorReadOnlyProps = {
  allowEdit: isEditable,
  allowDelete: isEditable,
  allowAdd: isEditable,
  allowDrag: isEditable,
  allowTypeSelection: isEditable,
}

// Append to the editor theme: `theme={[r18jvTheme, jsonEditorReadOnlyTheme]}`.
export const jsonEditorReadOnlyTheme = { collectionElement: grayOut, valueRow: grayOut }

// JsonEditor that follows the app's light/dark mode.
export function ThemedJsonEditor({ theme, ...props }) {
  const { theme: mode } = useTheme()
  const base = mode === 'dark' ? githubDarkTheme : r18jvTheme
  return <JsonEditor theme={theme ? [base, theme] : base} {...props} />
}

// An object (or an array holding objects/arrays) with something inside to expand.
export function isExpandableJson(v) {
  if (v === null || typeof v !== 'object') return false
  if (Array.isArray(v)) return v.some((x) => x !== null && typeof x === 'object')
  return Object.keys(v).length > 0
}

function jsonValueType(v) {
  if (Array.isArray(v)) return 'array'
  if (v !== null && typeof v === 'object') return 'object'
  if (typeof v === 'number') return 'number'
  return 'string'
}

function defaultLeaf(_key, value) {
  if (value === null || value === undefined) return <span className="text-gray-400 dark:text-slate-500 italic text-[11px]">—</span>
  const text = Array.isArray(value) ? (value.length === 0 ? '—' : value.join(', ')) : typeof value === 'object' ? JSON.stringify(value) : String(value)
  return <span className="text-gray-800 dark:text-slate-200 text-[11px] font-mono break-all">{text}</span>
}

export function JsonToggle({ value, expanded, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 text-emerald-400 text-[11px] font-mono hover:text-emerald-300 transition-colors"
    >
      <span>{Array.isArray(value) ? `[${value.length}]` : '{…}'}</span>
      <svg className={`w-2.5 h-2.5 transition-transform ${expanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
      </svg>
    </button>
  )
}

/**
 * Children of an expanded object/array, each rendered like a regular field row.
 *
 * Props:
 *   value      – the object/array being expanded
 *   TypeIcon   – component rendering the type icon for a type name
 *   typeColor  – map of type name -> text colour class
 *   renderLeaf – optional (key, value, type) => node for non-expandable values
 */
export function JsonChildren({ value, TypeIcon, typeColor, renderLeaf = defaultLeaf }) {
  return (
    <div className="ml-2 pl-3 mt-0.5 border-l border-gray-200 dark:border-slate-700/60">
      {Object.entries(value).map(([k, v]) => (
        <JsonNode key={k} nodeKey={k} value={v} TypeIcon={TypeIcon} typeColor={typeColor} renderLeaf={renderLeaf} />
      ))}
    </div>
  )
}

function JsonNode({ nodeKey, value, TypeIcon, typeColor, renderLeaf }) {
  const [expanded, setExpanded] = useState(false)
  const type = jsonValueType(value)
  const expandable = isExpandableJson(value)

  return (
    <div className="py-1 min-w-0">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className={`flex-shrink-0 ${typeColor[type] ?? 'text-gray-400 dark:text-slate-500'}`}>
          <TypeIcon type={type} />
        </span>
        <span className="text-gray-600 dark:text-slate-500 text-xs font-mono truncate flex-shrink-0 w-28" title={nodeKey}>
          {nodeKey}
        </span>
        <span className="min-w-0 flex-1">
          {expandable
            ? <JsonToggle value={value} expanded={expanded} onClick={() => setExpanded((v) => !v)} />
            : renderLeaf(nodeKey, value, type)}
        </span>
      </div>
      {expandable && expanded && <JsonChildren value={value} TypeIcon={TypeIcon} typeColor={typeColor} renderLeaf={renderLeaf} />}
    </div>
  )
}
