/** @import {Configuration} from './decode-config.js' */
/** @import {Capability, Catalog, CatalogEntry, ProviderDescription} from '../../core/ports.js' */
/** @typedef {{kind: 'eligible', role: Extract<CatalogEntry, {kind: 'role'}>['value'], profile: Extract<CatalogEntry, {kind: 'profile'}>['value']} |
 *   {kind: 'ineligible', category: 'role' | 'profile', resource: string}} WorkerEligibility */

/**
 * Capture the model-facing portion of trusted configuration. Launch commands,
 * environment references and adapter-native settings remain in composition.
 * @param {Configuration} configuration
 * @param {readonly ProviderDescription[]} [descriptions]
 * @param {{records: readonly import('../../core/ports.js').SkillMetadata[], loadSkill: NonNullable<Catalog['loadSkill']>}} [skills]
 * @param {readonly import('../../core/ports.js').ToolMetadata[]} [tools]
 * @param {{unavailable?: ReadonlyMap<string, string>, preferences?: Catalog['preferences']}} [options]
 * @returns {Catalog}
 */
export function createCatalog(configuration, descriptions = [], skills, tools = [], { unavailable, preferences } = {}) {
  const providers = new Map(descriptions.map(item => [item.providerId, item]));
  /** @type {Map<string, {mode: 'native'} | {mode: 'selectable', defaultLevel: string, values: ReadonlyMap<string, string | undefined>}>} */
  const reasoning = new Map();
  /** @type {Map<CatalogEntry['kind'], Map<string, CatalogEntry>>} */
  const byKind = new Map([['profile', new Map()], ['role', new Map()], ['skill', new Map()], ['tool', new Map()]]);
  for (const [profileId, profile] of Object.entries(configuration.profiles)) {
    const description = providers.get(profile.provider);
    const capabilities = Object.freeze(Object.fromEntries(Object.entries(description?.capabilities ?? {})
      .map(([key, value]) => [key, Object.freeze({ ...value })])));
    const reason = unavailable?.get(profile.provider);
    const template = profile.features?.reasoningEffort;
    const declared = template === undefined ? undefined : configuration.features?.reasoningEffort?.[template];
    const selection = !declared
      ? /** @type {const} */ ({mode: 'native'})
      : {mode: /** @type {const} */ ('selectable'),
        defaultLevel: declared.default,
        values: new Map(declared.options.map(item => [item.id, typeof item.nativeValue === 'string' ? item.nativeValue : undefined]))};
    reasoning.set(profileId, selection);
    const modelView = selection.mode === 'native'
      ? Object.freeze({mode: /** @type {const} */ ('native')})
      : Object.freeze({mode: /** @type {const} */ ('selectable'),
        levels: Object.freeze([...selection.values.keys()].sort()), defaultLevel: selection.defaultLevel,
        capability: Object.freeze({support: /** @type {const} */ ('unknown'), source: /** @type {const} */ ('configured')})});
    const value = Object.freeze({
      ...(reason && { unavailable: reason }),
      profileId, providerId: profile.provider, model: profile.model, reasoning: modelView,
      capabilities: description ? capabilities : undefined,
    });
    byKind.get('profile')?.set(profileId, Object.freeze({ kind: 'profile', value }));
  }
  for (const [id, role] of Object.entries(configuration.roles ?? {})) {
    const value = Object.freeze({
      id, purpose: role.purpose, instructions: role.instructions,
      preferredProfiles: Object.freeze([...(role.preferredProfiles ?? [])]),
    });
    byKind.get('role')?.set(id, Object.freeze({ kind: 'role', value }));
  }
  for (const skill of skills?.records ?? []) {
    byKind.get('skill')?.set(skill.id, Object.freeze({ kind: 'skill', value: skill }));
  }
  for (const { id, description, effect, resource } of tools) {
    byKind.get('tool')?.set(id, Object.freeze({ kind: 'tool', value: Object.freeze({
      id, description, effect, resource,
    }) }));
  }
  const entries = Object.freeze([...byKind.values()].flatMap(items => [...items.values()]));
  return Object.freeze({
    loadSkill: skills?.loadSkill,
    preferences,
    selectReasoning(profileId, level) {
      const entry = reasoning.get(profileId);
      const availableLevels = entry?.mode === 'selectable' ? [...entry.values.keys()].sort() : [];
      if (!entry || (entry.mode === 'native' && level !== undefined) ||
          (entry.mode === 'selectable' && level !== undefined && !entry.values.has(level))) {
        return {kind: 'rejected', profileId, requestedLevel: level, availableLevels};
      }
      if (entry.mode === 'native') return {kind: 'selected', selection: Object.freeze({mode: 'native'})};
      const chosen = level ?? entry.defaultLevel;
      if (chosen === 'native') return {kind: 'selected', selection: Object.freeze({
        mode: /** @type {const} */ ('native'), level: /** @type {const} */ ('native'),
        selectionSource: level === undefined ? 'default' : 'model',
      })};
      return {kind: 'selected', selection: Object.freeze({
        mode: 'selectable', level: chosen, nativeValue: /** @type {string} */ (entry.values.get(chosen)),
        selectionSource: level === undefined ? 'default' : 'model',
      })};
    },
    async list() { return entries; },
    async resolve(kind, id) { return byKind.get(kind)?.get(id); },
  });
}


/**
 * The single technical predicate for RO Worker eligibility. A registered role's
 * `preferredProfiles` is the allowed set for a Worker assignment: an absent role,
 * an unregistered role, a role with an absent or empty grant, an unregistered
 * profile and a disallowed pair are all ineligible. Order implies no priority and
 * a profile may appear in several roles. This predicate decides only RO Worker
 * assignments; it never restricts the Controller or native delegation.
 *
 * The refusal keeps the existing `resource`/`category` shape of an action
 * refusal. An unregistered role or profile is identified by its own id; the
 * remaining conditions carry an explicit reason token with the ids they name.
 *
 * @param {readonly CatalogEntry[]} entries Current catalog entries.
 * @param {{roleId?: string, profileId: string}} action
 * @returns {WorkerEligibility}
 */
export function workerEligibility(entries, { roleId, profileId }) {
  const role = roleId === undefined ? undefined : entries.find(item => item.kind === 'role' && item.value.id === roleId);
  return checkAssignment(roleId, role, profileId, id => entries.find(item => item.kind === 'profile' && item.value.profileId === id));
}

/** Enumerate the same predicate over one projectable role and the current
 * visible profile index. Set membership avoids rescanning a grant for each
 * edge; the set lives only while this role is enumerated.
 * @param {Extract<CatalogEntry, {kind: 'role'}>} role
 * @param {ReadonlyMap<string, CatalogEntry> | undefined} profiles */
export function* eligibleWorkerProfiles(role, profiles) {
  const grant = role.value.preferredProfiles;
  if (!Array.isArray(grant)) return;
  const indexedGrant = new Set(grant);
  /** @param {string} id */
  const resolveProfile = id => profiles?.get(id);
  for (const id of indexedGrant) {
    if (typeof id !== 'string') continue;
    const result = checkAssignment(role.value.id, role, id, resolveProfile, indexedGrant);
    if (result.kind === 'eligible') yield result.profile;
  }
}

/** Shared technical predicate. Point assignment need not index the whole
 * catalog; bulk discovery supplies an index over this same role's grant.
 * @param {string | undefined} roleId @param {CatalogEntry | undefined} role
 * @param {string} profileId @param {(id: string) => CatalogEntry | undefined} resolveProfile
 * @param {ReadonlySet<string>} [indexedGrant]
 * @returns {WorkerEligibility} */
function checkAssignment(roleId, role, profileId, resolveProfile, indexedGrant) {
  if (roleId === undefined) return { kind: 'ineligible', category: 'role', resource: 'missing_role' };
  if (role?.kind !== 'role') return { kind: 'ineligible', category: 'role', resource: roleId };
  const allowed = role.value.preferredProfiles;
  // An absent grant is not a wildcard and a malformed entry grants nothing.
  if (!Array.isArray(allowed) || allowed.length === 0) {
    return { kind: 'ineligible', category: 'role', resource: 'no_allowed_profiles:' + roleId };
  }
  const profile = resolveProfile(profileId);
  if (profile?.kind !== 'profile') return { kind: 'ineligible', category: 'profile', resource: profileId };
  if (!(indexedGrant ? indexedGrant.has(profileId) : allowed.includes(profileId))) {
    return { kind: 'ineligible', category: 'role', resource: 'disallowed_pair:' + roleId + ':' + profileId };
  }
  return { kind: 'eligible', role: role.value, profile: profile.value };
}

/**
 * Resolve only explicit requirements. An absent declaration has unknown support.
 * @param {Readonly<Record<string, Capability>>} capabilities
 * @param {Iterable<string>} required
 */
export function unavailableCapabilities(capabilities, required) {
  return Array.from(required).flatMap(key => {
    const entry = Object.hasOwn(capabilities, key) ? capabilities[key] : undefined;
    if (entry?.support === 'supported') return [];
    return [{ key, support: entry?.support ?? 'unknown', detail: entry?.detail }];
  });
}

/**
 * Optional legacy Catalog implementations remain native-only. A missing
 * selectable resolver never authorizes a model-supplied override.
 * @param {Catalog} catalog @param {import('../../core/ports.js').Profile} profile @param {string} [level]
 * @returns {import('../../core/ports.js').ReasoningResolution}
 */
export function resolveRequestedReasoning(catalog, profile, level) {
  const resolved = catalog.selectReasoning?.(profile.profileId, level);
  if (resolved) return resolved;
  if (level !== undefined || profile.reasoning?.mode === 'selectable') {
    return {kind: 'rejected', profileId: profile.profileId, requestedLevel: level,
      availableLevels: profile.reasoning?.mode === 'selectable' ? profile.reasoning.levels : []};
  }
  return {kind: 'selected', selection: Object.freeze({mode: 'native'})};
}
