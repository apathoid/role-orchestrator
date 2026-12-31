import {count, id, invalid, oneOf, optional, record} from './decode.js';
/** @import {Decoder} from './decode.js' */

/** @typedef {'profile' | 'role' | 'skill' | 'tool'} CatalogKind */
/** Canonical listing order. Order implies no priority.
 * @type {readonly CatalogKind[]} */
export const catalogKinds = Object.freeze(['profile', 'role', 'skill', 'tool']);

/** Typed lookup IDs use UTF-16 code units, not JSON Schema code points. */
export const catalogLookupIdLimit = 1024;

/** @param {unknown} value @param {string} path */
const entryName = (value, path) => {
  const name = id(value, path);
  return name.length <= catalogLookupIdLimit ? name : invalid(path, 'at most ' + catalogLookupIdLimit + ' code units');
};
const catalogKindDecoder = oneOf('profile', 'role', 'skill', 'tool');
const typedId = record({kind: catalogKindDecoder, id: entryName});
/** @param {number} max @returns {Decoder<number>} */
const positive = max => (value, path) => {
  const n = count(value, path);
  return n >= 1 && n <= max ? n : invalid(path, 'an integer from 1 to ' + max);
};
/** @type {Decoder<CatalogKind[]>} */
const categories = (value, path) => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 4) invalid(path, '1–4 catalog categories');
  return value.map((item, index) => catalogKindDecoder(item, path + '[' + index + ']'));
};
/** @type {Decoder<{kind: CatalogKind, id: string}[]>} */
const typedIds = (value, path) => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 32) invalid(path, '1–32 typed catalog IDs');
  return value.map((item, index) => typedId(item, path + '[' + index + ']'));
};
/** Deduplicate and canonically order typed IDs.
 * @param {readonly {kind: CatalogKind, id: string}[]} ids
 * @returns {{kind: CatalogKind, id: string}[]} */
export function sortTypedIds(ids) {
  /** @type {Map<string, {kind: CatalogKind, id: string}>} */
  const seen = new Map();
  for (const item of ids) seen.set(item.kind + ':' + item.id, item);
  return [...seen.values()].sort((a, b) =>
    catalogKinds.indexOf(a.kind) - catalogKinds.indexOf(b.kind) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** @type {Decoder<string>} */
const cursorKey = (value, path) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)
  ? value : invalid(path, 'a returned catalog cursor key');
const catalogCursor = record({index: count, key: cursorKey});
/** Typed `catalog_list` request. With `categories` omitted and `ids` present,
 * only the typed IDs are selected; with neither, all categories are scanned.
 * The decoder rejects empty arrays, unknown kinds and oversized ID lists. */
const listRequest = record({
  categories: optional(categories),
  ids: optional(typedIds),
  detail: optional(oneOf('summary', 'full', 'pairs')),
  limit: optional(positive(64)),
  cursor: optional(catalogCursor),
});
/** Pair pages enumerate one typed role or scan the role category. Normalize
 * ordinary union selections only after validating their supplied shape.
 * @type {typeof listRequest} */
export const catalogListRequest = (input, path) => {
  const request = listRequest(input, path);
  if (request.detail === 'pairs') {
    const single = !request.categories && request.ids?.length === 1 && request.ids[0].kind === 'role';
    const scan = !request.ids && request.categories?.length === 1 && request.categories[0] === 'role';
    if (!single && !scan) invalid(path, 'one typed role ID or the role category for pairs detail');
  }
  return {...request, ids:request.ids && sortTypedIds(request.ids),
    categories:request.categories && catalogKinds.filter(kind => request.categories?.includes(kind))};
};
/** @typedef {Partial<ReturnType<typeof catalogListRequest>>} CatalogListRequest */
