import {count, id, invalid, oneOf, optional, record} from './decode.js';
/** @import {Decoder} from './decode.js' */

/** @typedef {'profile' | 'role' | 'skill' | 'tool'} CatalogKind */
/** Canonical listing order. Order implies no priority.
 * @type {readonly CatalogKind[]} */
export const catalogKinds = Object.freeze(['profile', 'role', 'skill', 'tool']);

/** @param {unknown} value @param {string} path */
const entryName = (value, path) => {
  const name = id(value, path);
  return name.length <= 1024 ? name : invalid(path, 'at most 1024 code units');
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
  const kinds = value.map((item, index) => catalogKindDecoder(item, path + '[' + index + ']'));
  return catalogKinds.filter(kind => kinds.includes(kind));
};
/** @type {Decoder<{kind: CatalogKind, id: string}[]>} */
const typedIds = (value, path) => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 32) invalid(path, '1–32 typed catalog IDs');
  const decoded = value.map((item, index) => typedId(item, path + '[' + index + ']'));
  return sortTypedIds(decoded);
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
export const catalogListRequest = record({
  categories: optional(categories),
  ids: optional(typedIds),
  detail: optional(oneOf('summary', 'full')),
  limit: optional(positive(64)),
  cursor: optional(catalogCursor),
});
/** @typedef {Partial<ReturnType<typeof catalogListRequest>>} CatalogListRequest */

