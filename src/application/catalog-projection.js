import {createHash} from 'node:crypto';
import {decode} from '../core/decode.js';
import {catalogKinds, catalogListRequest, catalogLookupIdLimit, sortTypedIds} from '../core/catalog-query.js';
import {eligibleWorkerProfiles} from './configuration/catalog.js';

/** @import {CatalogEntry, Capability, ReasoningCatalog} from '../core/ports.js' */
/** @import {CatalogKind, CatalogListRequest} from '../core/catalog-query.js' */

/**
 * C36.3 — bounded read-only `catalog_list` projection over the existing
 * Catalog list contract. One `catalog.list()` snapshot answers category
 * scans and typed ID lookups together; the projection never calls
 * `loadSkill`, `selectReasoning`, tool invocation or any other executable
 * Catalog surface, and never changes authority. Registration is not a
 * guarantee of successful execution; only recorded metadata is projected.
 *
 * Model-facing details are whitelisted per kind, never spread from raw
 * entries: launch commands, environment references, private settings and
 * skill bodies cannot appear even if a legacy Catalog implementation
 * attaches extra fields. Usable role/profile pairs reuse the single C36.2
 * technical predicate used by Worker assignment.
 */

/**
 * @typedef {{kind: 'profile', id: string, providerId: string, model: string, unavailable?: string,
 *   reasoning?: ReasoningCatalog, capabilities?: Readonly<Record<string, Capability>>} |
 *  {kind: 'role', id: string, purpose?: string, eligibleProfiles: readonly string[],
 *   instructions?: string, preferredProfiles?: readonly string[]} |
 *  {kind: 'skill', id: string, description?: string, unavailable?: string, version?: string,
 *   resources?: readonly string[]} |
 *  {kind: 'tool', id: string, description: string, effect: 'read' | 'write', resource: string} |
 *  {kind: 'pair', roleId: string, profileId: string} |
 *  {kind: 'oversized', entryKind: CatalogKind, id: string, bytes: number, pairsQuery?: CatalogListRequest} |
 *  {kind: 'oversized', entryKind: CatalogKind | 'pair', index: number, bytes: number, pairsQuery?: CatalogListRequest}} CatalogListItem
 * @typedef {{kind: 'available', detail: 'summary' | 'full' | 'pairs', total: number, represented: number,
 *   omitted: number, oversized: number, items: readonly CatalogListItem[],
 *   counts: {profile: number, role: number, skill: number, tool: number}, eligiblePairs: number,
 *   duplicates: number, excluded: number,
 *   unknown?: readonly {kind: CatalogKind, id: string, status: 'unknown' | 'denied'}[],
 *   nextCursor?: {index: number, key: string}}} CatalogListPage
 * @typedef {CatalogListPage | {kind: 'unavailable', reason: 'invalid_cursor' | 'budget'}} CatalogListResult
 * @typedef {{kind: 'available', roles: {id: string, profiles: readonly string[]}[],
 *   profiles: string[], skills: string[], tools: string[],
 *   omitted?: {roles?: number, profiles?: number, skills?: number, tools?: number, pairs?: number}} |
 *  {kind: 'unavailable', reason: 'budget'}} CatalogDirectoryResult
 */

/** @param {unknown} value @returns {value is string} */
const nonEmpty = value => typeof value === 'string' && value.trim().length > 0;

/** The id a well-formed entry of each kind carries.
 * @param {CatalogEntry} entry */
function idOf(entry) {
  return entry.kind === 'profile' ? entry.value.profileId : entry.value.id;
}

/** Structural projectability: an entry must carry the model-facing identity
 * its kind requires. Anything else is excluded without echoing its content.
 * @param {CatalogEntry} entry @returns {string | undefined} */
function projectableId(entry) {
  if (!entry || typeof entry !== 'object' || !entry.value || typeof entry.value !== 'object') return undefined;
  switch (entry.kind) {
    case 'profile': {
      const value = entry.value;
      return nonEmpty(value.profileId) && nonEmpty(value.providerId) && nonEmpty(value.model) ? value.profileId : undefined;
    }
    case 'role': {
      const value = entry.value;
      return nonEmpty(value.id) && typeof value.instructions === 'string' ? value.id : undefined;
    }
    case 'skill':
      return nonEmpty(entry.value.id) ? entry.value.id : undefined;
    case 'tool': {
      const value = entry.value;
      return nonEmpty(value.id) && typeof value.description === 'string' && nonEmpty(value.resource) &&
        (value.effect === 'read' || value.effect === 'write') ? value.id : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * One bounded snapshot: canonical order (kind order, then id code-unit
 * order), first-occurrence duplicate removal and structural exclusion.
 * The same id in different kinds is a distinct entry.
 * @param {readonly CatalogEntry[]} listed
 */
function indexEntries(listed) {
  /** @type {Map<CatalogKind, Map<string, CatalogEntry>>} */
  const byKind = new Map(catalogKinds.map(kind => [kind, new Map()]));
  let duplicates = 0;
  let excluded = 0;
  for (const entry of listed) {
    const entryId = projectableId(entry);
    const bucket = entry && byKind.get(entry.kind);
    if (entryId === undefined || !bucket) { excluded += 1; continue; }
    if (bucket.has(entryId)) { duplicates += 1; continue; }
    bucket.set(entryId, entry);
  }
  /** @type {CatalogEntry[]} */
  const entries = [];
  for (const kind of catalogKinds) {
    const bucket = /** @type {Map<string, CatalogEntry>} */ (byKind.get(kind));
    for (const entryId of [...bucket.keys()].sort()) entries.push(/** @type {CatalogEntry} */ (bucket.get(entryId)));
  }
  return {byKind, entries, duplicates, excluded};
}

/** Presentation excludes unavailable profiles even if technically granted.
 * @param {ReturnType<typeof indexEntries>['byKind']} byKind
 * @param {Extract<CatalogEntry, {kind: 'role'}>} role */
function* usableProfileIds(byKind, role) {
  for (const profile of eligibleWorkerProfiles(role, byKind.get('profile'))) {
    if (!profile.unavailable) yield profile.profileId;
  }
}

/** @param {Capability} capability */
function projectCapability({support, source, detail}) {
  return {support, source, ...(typeof detail === 'string' && {detail})};
}

/** @param {ReasoningCatalog} reasoning @returns {ReasoningCatalog} */
function projectReasoning(reasoning) {
  if (reasoning.mode === 'native') return {mode: 'native'};
  return {mode: 'selectable', levels: [...reasoning.levels], defaultLevel: reasoning.defaultLevel,
    ...(reasoning.capability && {capability: projectCapability(reasoning.capability)})};
}

/**
 * Whitelisted model-facing projection. Summary keeps identity and discovery
 * metadata; full adds the remaining permitted detail. Skill instructions
 * (bodies) are never included at either detail level.
 * @param {CatalogEntry} entry
 * @param {'summary' | 'full'} detail
 * @param {ReadonlyMap<string, readonly string[]>} eligible
 * @returns {CatalogListItem}
 */
function projectEntry(entry, detail, eligible) {
  switch (entry.kind) {
    case 'profile': {
      const value = entry.value;
      return {kind: 'profile', id: value.profileId, providerId: value.providerId, model: value.model,
        ...(typeof value.unavailable === 'string' && {unavailable: value.unavailable}),
        ...(detail === 'full' && value.reasoning && {reasoning: projectReasoning(value.reasoning)}),
        ...(detail === 'full' && value.capabilities && {capabilities: Object.fromEntries(
          Object.entries(value.capabilities).map(([id, capability]) => [id, projectCapability(capability)]))})};
    }
    case 'role': {
      const value = entry.value;
      return {kind: 'role', id: value.id,
        ...(typeof value.purpose === 'string' && {purpose: value.purpose}),
        eligibleProfiles: eligible.get(value.id) ?? [],
        ...(detail === 'full' && {instructions: value.instructions})};
    }
    case 'skill': {
      const value = entry.value;
      return {kind: 'skill', id: value.id,
        ...(typeof value.description === 'string' && {description: value.description}),
        ...(typeof value.unavailable === 'string' && {unavailable: value.unavailable}),
        ...(detail === 'full' && typeof value.version === 'string' && {version: value.version}),
        ...(detail === 'full' && Array.isArray(value.resources) && {resources: [...value.resources]})};
    }
    case 'tool': {
      const value = entry.value;
      return {kind: 'tool', id: value.id, description: value.description, effect: value.effect, resource: value.resource};
    }
  }
}

/** JSON Schema matching the decoder, for transport wiring. Runtime UTF-16
 * length validation stays authoritative; no misleading code-point maxLength.
 * @type {Record<string, unknown>} */
export const catalogListInputSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    categories: {type: 'array', minItems: 1, maxItems: 4,
      items: {type: 'string', enum: ['profile', 'role', 'skill', 'tool']}},
    ids: {type: 'array', minItems: 1, maxItems: 32, items: {
      type: 'object', additionalProperties: false, required: ['kind', 'id'],
      properties: {kind: {type: 'string', enum: ['profile', 'role', 'skill', 'tool']},
        id: {type: 'string', minLength: 1}}}},
    detail: {type: 'string', enum: ['summary', 'full', 'pairs']},
    limit: {type: 'integer', minimum: 1, maximum: 64},
    cursor: {type: 'object', additionalProperties: false, required: ['index', 'key'],
      properties: {index: {type: 'integer', minimum: 0}, key: {type: 'string', pattern: '^[a-f0-9]{64}$'}}},
  },
  allOf: [{
    if: {properties: {detail: {const:'pairs'}}, required:['detail']},
    then: {oneOf:[
      {required:['ids'], properties:{categories:false, ids:{type:'array', maxItems:1,
        items:{type:'object', properties:{kind:{const:'role'}}}}}},
      {required:['categories'], properties:{ids:false, categories:{const:['role']}}},
    ]},
  }],
};

/** @param {unknown} value */
const byteLength = value => Buffer.byteLength(JSON.stringify(value), 'utf8');

/**
 * Read-only `catalog_list` over one `catalog.list()` snapshot. Category scans
 * and typed ID lookups are answered from the same snapshot (the port's
 * `resolve(kind, id)` contract names the same entries); nothing is executed,
 * no skill body is loaded and no authority changes.
 *
 * Selection: `categories` omitted with `ids` present selects only those IDs;
 * `categories` present unions the category scan with the typed IDs; neither
 * selects the whole catalog. Order is canonical (kind order, then id code-unit
 * order), duplicates are removed first-occurrence, and the same id in different
 * kinds stays distinct. `counts` and `eligiblePairs` describe the whole current
 * catalog, not the page. For one typed role or the role category, detail:'pairs'
 * enumerates current visible grants. Totals and offsets count pairs, and the
 * cursor additionally binds their actual membership.
 *
 * Continuation: copy `nextCursor` exactly. Its key binds both the normalized
 * selection and the catalog's canonical identity sequence, so a changed
 * request or catalog yields `invalid_cursor`; restart without a cursor.
 * `omitted` counts selection entries still pending after this page.
 *
 * Paging: `limit` (request, 1–64, default 32) caps entries; host-owned
 * `maxBytes` (default 16 KiB) caps the serialized page including its envelope.
 * A single entry larger than the page is represented by a bounded
 * `{kind: 'oversized', entryKind, id, bytes}` descriptor and pagination
 * advances past it. When even the identifier cannot fit, use the selection
 * ordinal (as for an oversized pair), not a shortened or synthetic identity.
 * If the minimal descriptor and required continuation cannot fit, the page
 * is an explicit `budget` refusal. Requested IDs that are absent are reported as
 * `unknown`; IDs present but structurally unprojectable are `denied`.
 *
 * @param {readonly CatalogEntry[]} listed
 * @param {CatalogListRequest} [request]
 * @param {{maxBytes?: number}} [options]
 * @returns {CatalogListResult}
 */
export function projectCatalogList(listed, request = {}, {maxBytes = 16 * 1024} = {}) {
  return catalogPage(listed, indexEntries(listed), request, maxBytes);
}

/**
 * @param {readonly CatalogEntry[]} listed
 * @param {ReturnType<typeof indexEntries>} index
 * @param {CatalogListRequest} request
 * @param {number} maxBytes
 * @returns {CatalogListResult}
 */
function catalogPage(listed, {byKind, entries, duplicates, excluded}, request, maxBytes) {
  const detail = request.detail ?? 'summary';
  const limit = request.limit ?? 32;
  const ids = sortTypedIds(request.ids ?? []);
  const categories = request.categories
    ? catalogKinds.filter(kind => request.categories?.includes(kind))
    : ids.length ? [] : [...catalogKinds];
  /** @type {Set<string>} */
  const chosen = new Set();
  for (const entry of entries) if (categories.includes(entry.kind)) chosen.add(entry.kind + ':' + idOf(entry));
  for (const item of ids) if (byKind.get(item.kind)?.has(item.id)) chosen.add(item.kind + ':' + item.id);
  const selection = entries.filter(entry => chosen.has(entry.kind + ':' + idOf(entry)));
  const {eligible, eligiblePairs} = eligibleByRole(byKind, id => chosen.has('role:' + id));
  // Reuse the canonical grant lists. Never materialize one row per pair
  // across a large role scan: construct only the rows probed for this page.
  const groups = detail === 'pairs' ? selection.flatMap(entry => entry.kind === 'role'
    ? [{roleId:entry.value.id, profiles:eligible.get(entry.value.id) ?? []}] : []) : undefined;
  const total = groups ? groups.reduce((n, group) => n + group.profiles.length, 0) : selection.length;
  /** @type {{kind: CatalogKind, id: string, status: 'unknown' | 'denied'}[]} */
  const unknown = [];
  for (const item of ids) {
    if (byKind.get(item.kind)?.has(item.id)) continue;
    const present = listed.some(entry => entry?.kind === item.kind &&
      (entry.kind === 'profile' ? entry.value?.profileId : entry.value?.id) === item.id);
    unknown.push({...item, status: present ? 'denied' : 'unknown'});
  }
  const hash = createHash('sha256')
    .update(JSON.stringify([{categories, ids, detail}, entries.map(entry => [entry.kind, idOf(entry)])]));
  if (groups) {
    for (const {roleId, profiles} of groups) {
      hash.update(JSON.stringify(['role', roleId]));
      for (const profileId of profiles) hash.update(JSON.stringify(profileId));
    }
  }
  const key = hash.digest('hex');
  if (request.cursor && (request.cursor.key !== key || request.cursor.index > total)) {
    return {kind: 'unavailable', reason: 'invalid_cursor'};
  }
  const counts = {profile: byKind.get('profile')?.size ?? 0, role: byKind.get('role')?.size ?? 0,
    skill: byKind.get('skill')?.size ?? 0, tool: byKind.get('tool')?.size ?? 0};
  /** @type {Omit<CatalogListPage, 'items' | 'represented' | 'omitted' | 'oversized' | 'nextCursor'>} */
  const base = {kind: 'available', detail, total, counts, eligiblePairs, duplicates, excluded,
    ...(unknown.length && {unknown})};
  /** @type {CatalogListItem[]} */
  const items = [];
  let oversized = 0;
  let position = request.cursor?.index ?? 0;
  let groupStart = 0, groupIndex = 0;
  while (position < total && items.length < limit) {
    /** @type {CatalogListItem} */
    let item;
    if (groups) {
      while (position - groupStart >= groups[groupIndex].profiles.length) groupStart += groups[groupIndex++].profiles.length;
      const {roleId, profiles} = groups[groupIndex];
      item = {kind:'pair', roleId, profileId:profiles[position - groupStart]};
    } else {
      item = projectEntry(selection[position], detail === 'full' ? 'full' : 'summary', eligible);
    }
    const candidate = [...items, item];
    const probe = {...base, items: candidate, represented: candidate.length,
      omitted: total - (position + 1), oversized,
      ...(position + 1 < total && {nextCursor: {index: position + 1, key}})};
    if (byteLength(probe) <= maxBytes) {
      items.push(item);
      position += 1;
      continue;
    }
    if (items.length === 0) {
      // One impossible entry must not stall the traversal: keep a bounded
      // descriptor and advance, or refuse the page explicitly.
      /** @type {CatalogKind | 'pair'} */
      const entryKind = item.kind === 'pair' ? 'pair' : selection[position].kind;
      const itemBytes = byteLength(item);
      const ordinal = {kind: /** @type {const} */ ('oversized'), entryKind, index:position, bytes:itemBytes};
      /** @param {CatalogListItem} descriptor */
      const fits = descriptor => byteLength({...base, items:[descriptor], represented:1,
        omitted:total - (position + 1), oversized:oversized + 1,
        ...(position + 1 < total && {nextCursor:{index:position + 1,key}})}) <= maxBytes;
      /** @type {CatalogListItem[]} */
      const variants = [];
      if (item.kind !== 'pair' && entryKind !== 'pair') {
        /** @type {CatalogListItem} */
        const named = {kind:'oversized',entryKind,id:idOf(selection[position]),bytes:itemBytes};
        if (item.kind === 'role' && item.eligibleProfiles.length > 0) {
          /** @type {CatalogListRequest} */
          const category = {categories:['role'],detail:'pairs'};
          // Preserve the real ID and its scoped hint when possible. A role
          // beyond the typed-ID limit (or too large to echo) uses the existing
          // role-category pairs route. No address or grant derives from index.
          if (item.id.length <= catalogLookupIdLimit) variants.push({...named,
            pairsQuery:{ids:[{kind:'role',id:item.id}],detail:'pairs'}});
          variants.push({...named,pairsQuery:category}, named, {...ordinal,entryKind,pairsQuery:category});
        } else variants.push(named);
      }
      variants.push(ordinal);
      const descriptor = variants.find(fits);
      if (descriptor) {
        items.push(descriptor);
        oversized += 1;
        position += 1;
        continue;
      }
      return {kind: 'unavailable', reason: 'budget'};
    }
    break;
  }
  const page = {...base, items, represented: items.length, omitted: total - position, oversized,
    ...(position < total && {nextCursor: {index: position, key}})};
  return byteLength(page) <= maxBytes ? page : {kind:'unavailable', reason:'budget'};
}

/** Count usable pairs across the entire snapshot. Keep and sort members only
 * for roles in the selection; a single profile lookup needs just the count.
 * @param {ReturnType<typeof indexEntries>['byKind']} byKind
 * @param {(id: string) => boolean} [retain] */
function eligibleByRole(byKind, retain) {
  /** @type {Map<string, readonly string[]>} */
  const eligible = new Map();
  let eligiblePairs = 0;
  for (const role of byKind.get('role')?.values() ?? []) {
    if (role.kind !== 'role') continue;
    const id = role.value.id;
    /** @type {string[] | undefined} */
    const members = !retain || retain(id) ? [] : undefined;
    for (const profileId of usableProfileIds(byKind, role)) {
      eligiblePairs++;
      members?.push(profileId);
    }
    if (members) eligible.set(id, members.sort());
  }
  return {eligible, eligiblePairs};
}

/**
 * Compact actionable directory for a first prompt without a usable bridge:
 * roles with at least one usable profile (valid pairs), then available
 * profile/skill/tool identifiers. Pure bounded projection in canonical order;
 * when the budget cannot hold everything, fitting entries are kept and
 * `omitted` names the remaining count per category so the model can request
 * them explicitly later. No execution, no skill bodies, no authority change.
 * @param {readonly CatalogEntry[]} entries
 * @param {number} maxBytes
 * @returns {CatalogDirectoryResult}
 */
export function catalogDirectory(entries, maxBytes) {
  return compactDirectory(indexEntries(entries), maxBytes);
}

/** @param {ReturnType<typeof indexEntries>} index @param {number} maxBytes @returns {CatalogDirectoryResult} */
function compactDirectory({entries:indexed, byKind}, maxBytes) {
  const {eligible} = eligibleByRole(byKind);
  const roles = indexed.flatMap(entry => entry.kind === 'role'
    ? [{id: entry.value.id, profiles: eligible.get(entry.value.id) ?? []}] : []).filter(row => row.profiles.length > 0);
  const profiles = indexed.flatMap(entry => entry.kind === 'profile' && !entry.value.unavailable ? [entry.value.profileId] : []);
  const skills = indexed.flatMap(entry => entry.kind === 'skill' && !entry.value.unavailable ? [entry.value.id] : []);
  const tools = indexed.flatMap(entry => entry.kind === 'tool' ? [entry.value.id] : []);
  const full = {kind: /** @type {const} */ ('available'), roles, profiles, skills, tools};
  if (byteLength(full) <= maxBytes) return full;
  /** @typedef {{kind: 'available', roles: {id: string, profiles: readonly string[]}[],
   *   profiles: string[], skills: string[], tools: string[],
   *   omitted: {roles: number, profiles: number, skills: number, tools: number, pairs?: number}}} PackedDirectory */
  /** @type {PackedDirectory} */
  let packed = {kind: 'available', roles: [], profiles: [], skills: [], tools: [],
    omitted: {roles: roles.length, profiles: profiles.length, skills: skills.length, tools: tools.length}};
  /** @param {PackedDirectory['omitted']} counts */
  function omission(counts) {
    return Object.fromEntries(Object.entries(counts).filter(([,count])=>count>0));
  }
  /** @param {PackedDirectory} value */
  function wire(value) {
    const {omitted:counts,...directory}=value;
    const omitted=omission(counts);
    return {...directory,...(Object.keys(omitted).length&&{omitted})};
  }
  /** @param {PackedDirectory['omitted']} counts */
  function omissionBytes(counts) {
    const omitted=omission(counts);
    return Object.keys(omitted).length ? byteLength({omitted})-1 : 0;
  }
  // Consider every role before filling the remaining space with identifiers.
  for (const row of roles) {
    const candidate = {...packed, roles: [...packed.roles, row],
      omitted: {...packed.omitted, roles: packed.omitted.roles - 1}};
    if (byteLength(wire(candidate)) > maxBytes) continue;
    packed = candidate;
  }
  const identifiers = /** @type {const} */ ([['profiles', profiles], ['skills', skills], ['tools', tools]]);
  if (roles.length && !packed.roles.length) {
    // Pair reachability depends on the final wire, not on a role-only prefix.
    // For each identifier category a smallest envelope uses either ALL or NONE:
    // removing an ID from a proper subset saves at least its quoted bytes and
    // grows the existing omission count by at most one digit. Finishing the
    // category, however, removes the entire counter. With any omissions the
    // per-field price includes its separating comma (the envelope overhead is
    // constant); the only zero-omission candidate is the full directory above.
    const counts = {...packed.omitted, roles:roles.length - 1};
    const seed = {...packed, omitted:counts};
    let completedCategory = false;
    for (const [key, ids] of identifiers) {
      if (!ids.length) continue;
      const fieldBytes = byteLength({[key]:ids.length}) - 1; // property + comma
      let payload = ids.length - 1; // array commas, brackets already present
      for (const id of ids) {
        payload += byteLength(id);
        if (payload > fieldBytes) break;
      }
      if (payload <= fieldBytes) {
        seed[key] = ids;
        counts[key] = 0;
        completedCategory = true;
      }
    }
    const baseBytes = byteLength(wire(seed)); // empty roles array, one role reserved
    // One row suffices: removing another row saves more than even introducing
    // omitted.roles=1 and its envelope. Recheck full rows before partial ones,
    // preserving canonical preference. Never enumerate subsets of entries.
    const complete = completedCategory && roles.find(row => baseBytes + byteLength(row) <= maxBytes);
    if (complete) packed = {...seed,roles:[complete]};
    else {
      // For a partial row, removing any grant except the last saves more
      // bytes than a digit change in omitted.pairs. Thus testing individual
      // grants suffices, and we keep the first one that actually fits.
      for (const row of roles) {
        if (row.profiles.length < 2) continue; // already tested as a full row
        const omitted = {...counts, pairs:row.profiles.length - 1};
        const rowBase = baseBytes + byteLength({id:row.id,profiles:[]}) +
          omissionBytes(omitted) - omissionBytes(counts);
        const id = row.profiles.find(id => rowBase + byteLength(id) <= maxBytes);
        if (id !== undefined) {
          packed = {...seed,roles:[{id:row.id,profiles:[id]}],omitted};
          break;
        }
      }
    }
  }
  // An individual identifier cannot exhaust discovery of later fitting IDs.
  // Charge the exact final omission envelope, including disappearing zero counts. Increment only
  // the JSON array/count fields that change, rather than reserializing the
  // entire already packed directory for every remaining identifier.
  let packedBytes = byteLength(wire(packed));
  for (const [key, ids] of identifiers) {
    const target = packed[key];
    if (!packed.omitted[key]) continue; // a complete category may already be in the pair seed
    for (const identifier of ids) {
      const remaining = packed.omitted[key];
      const delta = byteLength(identifier) + (target.length ? 1 : 0) +
        omissionBytes({...packed.omitted,[key]:remaining-1}) - omissionBytes(packed.omitted);
      if (packedBytes + delta > maxBytes) continue;
      target.push(identifier);
      packed.omitted[key] = remaining - 1;
      packedBytes += delta;
    }
  }
  const bounded = wire(packed);
  if (byteLength(bounded) > maxBytes) return {kind: 'unavailable', reason: 'budget'};
  return bounded;
}

/**
 * Both inline and live discovery use the dispatch Catalog snapshot and the
 * same current visibility filter. Only typed projections cross the port.
 * @param {() => readonly CatalogEntry[]} permitted
 * @param {() => boolean} isActive
 * @returns {import('../core/ports.js').CatalogDiscovery}
 */
export function bindCatalogDiscovery(permitted, isActive) {
  return {
    inputSchema: catalogListInputSchema,
    list(input) {
      if (!isActive()) return {kind:'unavailable', reason:'closed'};
      const parsed = decode(catalogListRequest, input);
      return parsed.kind === 'accepted'
        ? projectCatalogList(permitted(), parsed.value)
        : {kind:'rejected', reason:'invalid_input', diagnostic:parsed.reason};
    },
  };
}

/**
 * @param {readonly CatalogEntry[]} listed
 * @param {import('../core/ports.js').Catalog['preferences']} preferences
 * @param {CatalogListRequest} [selection]
 * @param {string} [lookup]
 */
export function controllerCatalogProjection(listed, preferences, selection, lookup) {
  const index = indexEntries(listed);
  const {byKind} = index;
  const role = preferences?.roleId === undefined ? undefined : byKind.get('role')?.get(preferences.roleId);
  const roleId = role?.kind === 'role' && !usableProfileIds(byKind, role).next().done ? role.value.id : undefined;
  const skillIds = [...new Set(preferences?.skillIds.filter(id => byKind.get('skill')?.has(id)))];
  const visiblePreferences = roleId || skillIds.length ? {roleId, skillIds} : undefined;
  const directory = selection ? {
    selection: catalogPage(listed, index, selection, 8 * 1024), ...(lookup && {lookup}),
  } : lookup ? {
    lookup,
    counts: Object.fromEntries(catalogKinds.map(kind => [kind, byKind.get(kind)?.size ?? 0])),
    purpose:'Discover eligible Role Orchestrator Workers and catalog resources. Delegation is optional and consumes invocation resources. Native capabilities are independent.',
  } : compactDirectory(index, 8 * 1024);
  return {directory, preferences:visiblePreferences};
}
