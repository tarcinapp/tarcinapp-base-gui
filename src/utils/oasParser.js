/**
 * OAS Parser
 *
 * Converts an OpenAPI 3.x spec object into:
 *   - navItems  – hierarchical sidebar navigation
 *   - tagMap    – raw tag → paths lookup
 *
 * Navigation structure:
 *   Top-level items  = tags that own a root collection endpoint (no path params, GET)
 *   Child items      = traversal endpoints under {id}/subResource
 */

export function slugify(str) {
  return str
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
}

function capitalize(str) {
  return str
    .split('/')
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join('/')
}

/** Resolve a JSON Pointer $ref from the spec root (e.g. '#/components/schemas/Foo') */
function resolveRef(spec, ref) {
  if (!ref?.startsWith('#/')) return null
  return ref.slice(2).split('/').reduce((cur, part) => cur?.[part], spec) ?? null
}

/**
 * Returns the schema for a single item in a collection GET 200 response.
 * Follows array → items and resolves $ref.
 */
function getCollectionItemSchema(spec, collectionPath) {
  let schema = spec?.paths?.[collectionPath]?.get?.responses?.['200']
    ?.content?.['application/json']?.schema
  if (!schema) return null
  if (schema.type === 'array' && schema.items) schema = schema.items
  if (schema.$ref) schema = resolveRef(spec, schema.$ref)
  return schema
}

/** Returns true when a path string contains at least one {param} segment */
function hasPathParam(pathStr) {
  return /\{[^}]+\}/.test(pathStr)
}

/**
 * Returns the sub-resource name if the path is a traversal, e.g.
 *   /api/v1/entities/{id}/children  →  "children"
 *   /api/v1/entities/{id}           →  null
 *   /api/v1/entities                →  null
 */
function traversalSubResource(pathStr) {
  const m = pathStr.match(/\{[^}]+\}\/(.+)$/)
  return m ? m[1] : null
}

/**
 * Normalizes a base record type value from the OAS x-base-record-type extension
 * into a consistent kebab-case string used throughout the UI.
 * Accepts camelCase (entityReaction, listReaction) from the OAS extension, and
 * kebab-case from the path-segment fallback.
 */
const BASE_TYPE_NORMALIZE = {
  entity: 'entity',
  list: 'list',
  relation: 'relation',
  entityReaction: 'entity-reaction',
  'entity-reaction': 'entity-reaction',
  listReaction: 'list-reaction',
  'list-reaction': 'list-reaction',
}

function normalizeBaseType(raw) {
  if (!raw) return null
  return BASE_TYPE_NORMALIZE[raw] ?? null
}

/**
 * Derives the base record type from a collection path as a fallback.
 * Looks for a known plural segment (entities, lists, relations, …) in the path.
 */
function deriveBaseTypeFromPath(collectionPath) {
  if (!collectionPath) return null
  const PATH_SEGMENT_MAP = {
    entities: 'entity',
    lists: 'list',
    relations: 'relation',
    'entity-reactions': 'entity-reaction',
    'list-reactions': 'list-reaction',
  }
  for (const seg of collectionPath.replace(/^\//, '').split('/')) {
    if (PATH_SEGMENT_MAP[seg]) return PATH_SEGMENT_MAP[seg]
  }
  return null
}

/**
 * Parse an OAS spec and return nav items + tag map.
 *
 * @param {object} spec  OpenAPI 3.x spec
 * @returns {{ navItems: NavItem[], tagMap: object }}
 *
 * NavItem: {
 *   id, label, routePath, collectionPath,
 *   collectionMethods, itemPathTemplate, itemMethods,
 *   children: [{ id, label, routePath, pathTemplate, parentTag, subResource }]
 * }
 */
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

// Relation records (ListToEntityRelation) extend only RecordsCommonBase.
// They have _validFromDateTime, _validUntilDateTime, _createdDateTime but
// NO _visibility, _ownerUsers/Groups, _viewerUsers/Groups, or _parentsCount.
// Only the temporal set keys are valid for through-route filtering.
const FALLBACK_SET_THROUGH_PROPS = {
  actives:    { isObject: false },
  expireds:   { isObject: false },
  pendings:   { isObject: false },
}

export function parseOasSpec(spec) {
  if (!spec?.paths) return { navItems: [], tagMap: {} }

  // Build a lookup of tag name → baseType from the top-level tags array.
  // Primary source: tag.extensions['x-base-record-type'] (set by the backend).
  // Also handles flat tag['x-base-record-type'] for standard OAS serializers.
  const tagBaseTypeMap = {}
  for (const tagDef of spec.tags ?? []) {
    if (!tagDef?.name) continue
    const raw = tagDef.extensions?.['x-base-record-type']
      ?? tagDef['x-base-record-type']
      ?? null
    tagBaseTypeMap[tagDef.name] = normalizeBaseType(raw)
  }

  // tag name → _kind of the records served by a domain-projected (kind alias) tag.
  // Set by the gateway as the `x-kind` tag extension; absent on generic routes.
  const tagKindMap = {}
  for (const tagDef of spec.tags ?? []) {
    if (!tagDef?.name) continue
    const kind = tagDef.extensions?.['x-kind'] ?? tagDef['x-kind'] ?? null
    if (typeof kind === 'string' && kind) tagKindMap[tagDef.name] = kind
  }

  // tagMap: { [tagName]: { tag, collectionPath, collectionMethods, itemPathTemplate, itemMethods, traversals } }
  const tagMap = {}

  for (const [pathStr, pathObj] of Object.entries(spec.paths)) {
    if (!pathObj || typeof pathObj !== 'object') continue

    for (const [method, op] of Object.entries(pathObj)) {
      // Skip non-operation keys (parameters, summary, etc.)
      if (!op?.tags || !Array.isArray(op.tags)) continue

      for (const tag of op.tags) {
        if (!tagMap[tag]) {
          tagMap[tag] = {
            tag,
            collectionPath: null,
            collectionMethods: new Set(),
            itemPathTemplate: null,
            itemMethods: new Set(),
            traversals: [],
          }
        }

        // Root collection: no path params, GET, not a /count path
        if (
          !hasPathParam(pathStr) &&
          !pathStr.endsWith('/count')
        ) {
          if (!tagMap[tag].collectionPath) {
            tagMap[tag].collectionPath = pathStr
          }
          if (tagMap[tag].collectionPath === pathStr) {
            tagMap[tag].collectionMethods.add(method)
          }
        }

        // Traversal: has {param}/subResource — collect all methods
        const sub = traversalSubResource(pathStr)
        if (sub) {
          const existing = tagMap[tag].traversals.find((t) => t.subResource === sub)
          if (existing) {
            existing.methods.add(method)
          } else {
            tagMap[tag].traversals.push({ subResource: sub, pathTemplate: pathStr, methods: new Set([method]) })
          }
        }

        // Single-item operations: /collection/{id} with no additional segment
        const isSingleItemPath =
          hasPathParam(pathStr) &&
          !traversalSubResource(pathStr) &&
          /\/\{[^}]+\}$/.test(pathStr)

        if (isSingleItemPath && ['get', 'put', 'patch', 'delete'].includes(method)) {
          if (!tagMap[tag].itemPathTemplate || tagMap[tag].itemPathTemplate === pathStr) {
            tagMap[tag].itemPathTemplate = pathStr
            tagMap[tag].itemMethods.add(method)
          }
        }
      }
    }
  }

  // Build flat nav items (only tags with a collection path)
  const navItems = Object.values(tagMap)
    .filter((t) => t.collectionPath)
    .map((t) => {
      const collectionGetParams = Array.isArray(spec?.paths?.[t.collectionPath]?.get?.parameters)
        ? spec.paths[t.collectionPath].get.parameters
        : []
      // Simplified search: gateway translates ?s=value to filter[where][_name][regexp]=.*value.*
      const hasSimplifiedSearch = collectionGetParams.some((p) => p?.name === 's' && p?.in === 'query')

      const itemSchema = getCollectionItemSchema(spec, t.collectionPath)
      const schemaProps = itemSchema?.properties ?? {}
      const hasValidityDates = '_validFromDateTime' in schemaProps || '_validUntilDateTime' in schemaProps

      // Detect filter deepObject: covers filter[where], filter[fields], filter[order], filter[limit], filter[skip]
      const filterParam = collectionGetParams.find(
        (p) => p?.name === 'filter' && p?.in === 'query' && p?.style === 'deepObject'
      )
      const hasFilterFields = !!(filterParam?.schema?.properties?.fields)
      const hasFilterOrder = !!(filterParam?.schema?.properties?.order)
      // filter[where] is the base fallback for search when ?s= is not available
      const hasFilterWhere = !!(filterParam?.schema?.properties?.where)
      // search box is shown when either the simplified ?s= or the base filter[where] is declared
      const hasSearch = hasSimplifiedSearch || hasFilterWhere

      // Pagination: prefer native ?limit=/?skip=; fall back to filter[limit]/filter[skip]
      const hasNativeLimit = collectionGetParams.some((p) => p?.name === 'limit' && p?.in === 'query')
      const hasFilterLimit = !!(filterParam?.schema?.properties?.limit)
      // hasPagination: false only when neither form is declared in the spec
      const hasPagination = hasNativeLimit || hasFilterLimit

      // Related-object filters (relations: both; entity reactions: entityFilter; list reactions: listFilter)
      const hasEntityFilter = collectionGetParams.some((p) => p?.name === 'entityFilter' && p?.in === 'query')
      const hasListFilter = collectionGetParams.some((p) => p?.name === 'listFilter' && p?.in === 'query')

      const hasFieldset = collectionGetParams.some((p) => p?.name === 'fieldset' && p?.in === 'query')
      const hasFields = collectionGetParams.some((p) => p?.name === 'fields' && p?.in === 'query')

      // Detect set parameter capability: deepObject query param named 'set'
      const setParam = collectionGetParams.find(
        (p) => p?.name === 'set' && p?.in === 'query' && p?.style === 'deepObject'
      )
      const hasSet = !!setParam

      // Derive set schema props for Sets dropdown (key → { isObject })
      const setSchemaProps = setParam
        ? (setParam.schema?.properties
            ? Object.fromEntries(
                Object.entries(setParam.schema.properties).map(([k, v]) => [
                  k, { isObject: v?.type === 'object' || v?.properties != null },
                ])
              )
            : FALLBACK_SET_PROPS)
        : null

      // Detect q parameter and its enum values
      const qParam = collectionGetParams.find((p) => p?.name === 'q' && p?.in === 'query')
      const qEnumValues = Array.isArray(qParam?.schema?.enum) ? qParam.schema.enum : null

      // Detect fieldset parameter and its enum values
      const fieldsetParam = collectionGetParams.find((p) => p?.name === 'fieldset' && p?.in === 'query')
      const fieldsetEnumValues = Array.isArray(fieldsetParam?.schema?.enum) ? fieldsetParam.schema.enum : null

      // Derive available field names from the response schema properties (all fields, including validity dates)
      const availableFields = Object.keys(schemaProps)

      // Prefer the extension value from spec.tags; fall back to path-segment detection.
      const baseType = tagBaseTypeMap[t.tag] ?? deriveBaseTypeFromPath(t.collectionPath)

      return ({
        id: slugify(t.tag),
        label: t.tag,
        baseType,
        kind: tagKindMap[t.tag] ?? null,
        routePath: `/r/${slugify(t.tag)}`,
      collectionPath: t.collectionPath,
      collectionMethods: ['get', 'post', 'patch', 'put', 'delete'].filter((m) => t.collectionMethods.has(m)),
        hasSearch,
        hasSimplifiedSearch,
        hasFilterWhere,
        hasEntityFilter,
        hasListFilter,
        hasPagination,
        hasValidityDates,
        hasSet,
        setSchemaProps,
        hasFilterFields,
        hasFilterOrder,
        hasFieldset,
        hasFields,
        qEnumValues,
        fieldsetEnumValues,
        availableFields,
        itemSchemaProps: schemaProps,
        itemAllowsAdditionalProps: itemSchema != null && itemSchema.additionalProperties !== false,
        itemPathTemplate: t.itemPathTemplate,
        itemMethods: ['get', 'put', 'patch', 'delete'].filter((m) => t.itemMethods.has(m)),
        children: t.traversals.map((tr) => {
          // Derive OAS capabilities for the traversal's own GET parameters
          const trGetParams = Array.isArray(spec?.paths?.[tr.pathTemplate]?.get?.parameters)
            ? spec.paths[tr.pathTemplate].get.parameters
            : []
          const trFilterParam = trGetParams.find(
            (p) => p?.name === 'filter' && p?.in === 'query' && p?.style === 'deepObject'
          )
          const trHasFilterWhere = !!(trFilterParam?.schema?.properties?.where)
          const trHasFilterOrder = !!(trFilterParam?.schema?.properties?.order)
          const trHasFilterFields = !!(trFilterParam?.schema?.properties?.fields)
          const trSetParam = trGetParams.find(
            (p) => p?.name === 'set' && p?.in === 'query' && p?.style === 'deepObject'
          )
          const trHasSet = !!trSetParam
          const trSetSchemaProps = trSetParam
            ? (trSetParam.schema?.properties
                ? Object.fromEntries(
                    Object.entries(trSetParam.schema.properties).map(([k, v]) => [
                      k, { isObject: v?.type === 'object' || v?.properties != null },
                    ])
                  )
                : FALLBACK_SET_PROPS)
            : null

          // Detect setThrough parameter: deepObject query param named 'setThrough'
          const trSetThroughParam = trGetParams.find(
            (p) => p?.name === 'setThrough' && p?.in === 'query' && p?.style === 'deepObject'
          )
          // setThrough is only meaningful when the traversal goes through a relation:
          // entity → lists, or list → entities. Reaction traversals (entity/list → reactions)
          // have no through-relation, so the option is suppressed.
          const trSub = tr.subResource ?? ''
          const trIsThroughRelation =
            (baseType === 'entity' && trSub.startsWith('lists')) ||
            (baseType === 'list' && trSub.startsWith('entities'))
          const trHasSetThrough = !!trSetThroughParam && trIsThroughRelation
          // setThrough schema props — fall back to FALLBACK_SET_THROUGH_PROPS (temporal keys only)
          // because the relation model (ListToEntityRelation → RecordsCommonBase) has no
          // _visibility, _ownerUsers/Groups, _viewerUsers/Groups, or _parentsCount fields.
          const trSetThroughSchemaProps = trHasSetThrough
            ? (trSetThroughParam.schema?.properties
                ? Object.fromEntries(
                    Object.entries(trSetThroughParam.schema.properties).map(([k, v]) => [
                      k, { isObject: v?.type === 'object' || v?.properties != null },
                    ])
                  )
                : FALLBACK_SET_THROUGH_PROPS)
            : null

          // Detect filterThrough parameter: deepObject query param named 'filterThrough'
          const trFilterThroughParam = trGetParams.find(
            (p) => p?.name === 'filterThrough' && p?.in === 'query' && p?.style === 'deepObject'
          )
          const trHasFilterThrough = !!trFilterThroughParam

          // Derive available field names from the traversal collection response schema
          const trItemSchema = getCollectionItemSchema(spec, tr.pathTemplate)
          const trSchemaProps = trItemSchema?.properties ?? {}
          const trAvailableFields = Object.keys(trSchemaProps)
          const trShowFieldSelector = trHasFilterFields
          return {
            id: `${slugify(t.tag)}-${slugify(tr.subResource)}`,
            label: capitalize(tr.subResource),
            routePath: `/r/${slugify(t.tag)}/${encodeURIComponent(tr.subResource)}`,
            pathTemplate: tr.pathTemplate,
            // Hierarchy tabs (children/parents/replies…) list records of the same kind as the item they hang off.
            isHierarchy: /(Children|Parents)$/.test(spec?.paths?.[tr.pathTemplate]?.get?.['x-original-route-id'] ?? ''),
            kind: null, // resolved below, once every nav item is known
            isThroughRelation: false, // resolved below, together with kind
            parentTag: slugify(t.tag),
            subResource: tr.subResource,
            methods: ['get', 'post', 'patch', 'delete'].filter((m) => tr.methods.has(m)),
            hasFilterWhere: trHasFilterWhere,
            hasFilterOrder: trHasFilterOrder,
            hasSet: trHasSet,
            setSchemaProps: trSetSchemaProps,
            hasSetThrough: trHasSetThrough,
            setThroughSchemaProps: trSetThroughSchemaProps,
            hasFilterThrough: trHasFilterThrough,
            showFieldSelector: trShowFieldSelector,
            availableFields: trAvailableFields,
            itemSchemaProps: trSchemaProps,
          }
        }),
      })
    })

  // Resolve the kind of the records listed by each traversal tab, and whether the tab goes
  // through a list↔entity relation (only there `_relationMetadata` is join-table data; on
  // reactions it describes the referenced record instead).
  for (const item of navItems) {
    for (const tr of item.children) {
      if (tr.isHierarchy) {
        tr.kind = item.kind
        continue
      }
      const lastSeg = tr.subResource.split('/').pop()
      const target = navItems.find((n) => n.collectionPath?.endsWith(`/${tr.subResource}`))
        ?? navItems.find((n) => n.collectionPath?.endsWith(`/${lastSeg}`))
      tr.kind = target?.kind ?? null
      tr.isThroughRelation =
        (item.baseType === 'entity' && target?.baseType === 'list') ||
        (item.baseType === 'list' && target?.baseType === 'entity')
    }
  }

  const BASE_TYPE_ORDER = ['entity', 'list', 'relation', 'entity-reaction', 'list-reaction']
  navItems.sort((a, b) => {
    const ai = BASE_TYPE_ORDER.indexOf(a.baseType)
    const bi = BASE_TYPE_ORDER.indexOf(b.baseType)
    const ao = ai === -1 ? BASE_TYPE_ORDER.length : ai
    const bo = bi === -1 ? BASE_TYPE_ORDER.length : bi
    return ao - bo
  })

  return { navItems, tagMap }
}

/**
 * Resolve pagination query keys for an operation.
 * Prefer native `limit`/`skip` when declared by OAS, otherwise fall back to LoopBack filter notation.
 */
export function resolvePaginationQueryKeys(spec, pathStr, method = 'get') {
  const op = spec?.paths?.[pathStr]?.[method]
  const queryParams = Array.isArray(op?.parameters)
    ? op.parameters.filter((p) => p?.in === 'query').map((p) => p?.name)
    : []

  const hasLimit = queryParams.includes('limit')
  const hasSkip = queryParams.includes('skip')

  return {
    limitKey: hasLimit ? 'limit' : 'filter[limit]',
    skipKey: hasSkip ? 'skip' : 'filter[skip]',
    hasNativeLimit: hasLimit,
    hasNativeSkip: hasSkip,
  }
}

const HIDDEN_FIELDS = new Set(['_validFromDateTime', '_validUntilDateTime', '_fromMetadata', '_toMetadata', '_relationMetadata'])

/** Pinned columns always shown first, in this fixed order. */
const PINNED_FIRST = ['_id', '_name']

/** Additional pinned columns for relation rows (identified by having both keys), placed after _id/_name. */
const PINNED_RELATION = ['_listId', '_entityId']

/**
 * Derive DataGrid column definitions from an array of row objects.
 *
 * Order (left → right):
 *   1. _id, _name  (pinned, fixed); for relations (rows with both _listId and
 *      _entityId, which have no _name) _listId, _entityId follow _id
 *   2. non-empty & non-managed fields  (alphabetical)
 *   3. non-empty managed fields        (alphabetical, excluding pinned)
 *   4. empty non-managed fields        (alphabetical)
 *   5. empty managed fields            (alphabetical, excluding pinned)
 *
 * "Managed" = key starts with "_".
 * "Non-empty" = at least one row has a value that is not null / undefined / "".
 */
export function deriveColumns(data) {
  if (!data?.length) return []

  const allKeys = new Set()
  for (const row of data) {
    for (const k of Object.keys(row)) {
      if (!HIDDEN_FIELDS.has(k)) allKeys.add(k)
    }
  }

  // Determine which keys have at least one non-empty value across all rows
  const nonEmpty = new Set()
  for (const key of allKeys) {
    for (const row of data) {
      const v = row[key]
      if (v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)) {
        nonEmpty.add(key)
        break
      }
    }
  }

  const isRelation = PINNED_RELATION.every((k) => allKeys.has(k))
  const pinnedKeys = isRelation ? [...PINNED_FIRST, ...PINNED_RELATION] : PINNED_FIRST
  const pinned = pinnedKeys.filter((k) => allKeys.has(k))
  const rest = [...allKeys].filter((k) => !pinnedKeys.includes(k))

  const nonEmptyNonManaged = rest.filter((k) => !k.startsWith('_') && nonEmpty.has(k)).sort((a, b) => a.localeCompare(b))
  const nonEmptyManaged    = rest.filter((k) =>  k.startsWith('_') && nonEmpty.has(k)).sort((a, b) => a.localeCompare(b))
  const emptyNonManaged    = rest.filter((k) => !k.startsWith('_') && !nonEmpty.has(k)).sort((a, b) => a.localeCompare(b))
  const emptyManaged       = rest.filter((k) =>  k.startsWith('_') && !nonEmpty.has(k)).sort((a, b) => a.localeCompare(b))

  const keys = [...pinned, ...nonEmptyNonManaged, ...nonEmptyManaged, ...emptyNonManaged, ...emptyManaged]

  return keys.map((key) => ({
    key,
    label: formatLabel(key),
  }))
}

function formatLabel(key) {
  return key
    .replace(/^_/, '')
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (s) => s.toUpperCase())
    .trim()
}

/**
 * Returns the resolved POST request body schema for a collection endpoint.
 * Follows $ref if needed. Returns null if no POST body schema is found.
 */
export function getPostBodySchema(spec, collectionPath) {
  if (!spec || !collectionPath) return null
  let schema = spec?.paths?.[collectionPath]?.post
    ?.requestBody?.content?.['application/json']?.schema
  if (!schema) return null
  if (schema.$ref) schema = resolveRef(spec, schema.$ref)
  return schema ?? null
}

/**
 * Returns true if the value is a tapp:// reference URI.
 * Format: tapp://{hostname}/{recordtype}/{recordId}
 */
export function isTappUri(val) {
  return typeof val === 'string' && val.startsWith('tapp://')
}

/**
 * Returns true if a field value (scalar or array) contains at least one tapp:// URI.
 */
export function isResolvableValue(val) {
  if (Array.isArray(val)) return val.some((v) => isTappUri(v))
  return isTappUri(val)
}

/**
 * Parse a tapp:// URI into its parts.
 * Returns { hostname, recordType, recordId } or null if invalid.
 */
export function parseTappUri(uri) {
  if (!isTappUri(uri)) return null
  // tapp://hostname/recordtype/recordId
  const withoutScheme = uri.slice('tapp://'.length)
  const parts = withoutScheme.split('/')
  if (parts.length < 3) return null
  const [hostname, recordType, ...rest] = parts
  const recordId = rest.join('/')
  return { hostname, recordType, recordId }
}
