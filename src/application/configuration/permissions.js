import { createHash } from 'node:crypto';
import { sameRecord } from '../../core/operation.js';
import { decode, jsonValue } from '../../core/decode.js';

/** @import {IdFactory} from '../../core/diagnostics.js' */
/** @import {AuthorityPort, PermissionPort, PermissionRequest, PermissionResult} from '../../core/ports.js' */

/**
 * @typedef {{profileId: string, resource: string, optionId: string, kind: 'allow' | 'deny'}} StandingDecision
 * @typedef {PermissionRequest & {requestId: string, attemptId: string, profileId: string, operationId?: string}} PendingPermission
 * @typedef {{request: PendingPermission, settle: (result: PermissionResult) => void,
 *   authorized: () => boolean}} Pending
 * @typedef {(request: PendingPermission, signal: AbortSignal) => Promise<PermissionResult>} PermissionHandler
 * @typedef {{requestId: string, attemptId: string, providerRequestId: string, optionId: string}} PermissionReply
 */

/**
 * The broker belongs to the Host. A provider only receives a request function
 * for its own attempt. A UI or other trusted client calls respond().
 * @param {{
 *   authority: AuthorityPort, ids: IdFactory,
 *   onRequest?: (request: PendingPermission) => void, handleRequest?: PermissionHandler,
 *   standing?: readonly StandingDecision[]
 * }} options
 */
export function createPermissionBroker({ authority, ids, onRequest, handleRequest, standing = [] }) {
  const standingDecisions = standing.map(item => ({ ...item }));
  /** @type {Map<string, Pending>} */
  const pending = new Map();

  /** @param {PermissionReply} reply */
  function respond(reply) {
    const entry = pending.get(reply.requestId);
    if (!entry || entry.request.attemptId !== reply.attemptId || entry.request.providerRequestId !== reply.providerRequestId) {
      return { kind: 'rejected', code: 'UNKNOWN_PERMISSION_REQUEST' };
    }
    const choice = entry.request.options.find(option => option.id === reply.optionId);
    if (!choice) return { kind: 'rejected', code: 'UNKNOWN_PERMISSION_OPTION' };
    if (!entry.authorized()) {
      entry.settle({ kind: 'denied' });
      return { kind: 'rejected', code: 'PERMISSION_DENIED' };
    }
    entry.settle({ kind: 'selected', option: choice.id });
    return { kind: 'accepted' };
  }

  /** @type {PermissionPort['bind']} */
  function bind({ operationId, attemptId, authorityRef, profileId, signal, report }) {
    const delivery = new AbortController();
    let closed = signal.aborted;
    /** @type {Map<string, {fingerprint: string, result: Promise<PermissionResult>} | {input: PermissionRequest, result: Promise<PermissionResult>}>} */
    const deliveries = new Map();
    /** @type {Set<string>} */
    const owned = new Set();

    /** @type {NonNullable<Parameters<PermissionPort['bind']>[0]['report']>} */
    function trace(event, reason) {
      try { report?.(event, reason); } catch { /* Diagnostics are best effort. */ }
    }

    function close() {
      closed = true;
      delivery.abort();
      signal.removeEventListener('abort', close);
      for (const requestId of owned) pending.get(requestId)?.settle({ kind: 'cancelled' });
      deliveries.clear();
    }
    if (!closed) signal.addEventListener('abort', close, { once: true });

    function authorized() {
      return !closed && authority.authorize(authorityRef, profileId) === 'ALLOWED';
    }

    return {
      close,
      async request(input) {
        if (closed) return { kind: 'cancelled' };
        if (!authorized()) return { kind: 'denied' };
        if (!input.providerRequestId || !input.resource || !input.options.length ||
            new Set(input.options.map(option => option.id)).size !== input.options.length ||
            input.options.some(option => !option.id || !['allow', 'deny'].includes(option.kind))) {
          return { kind: 'invalid' };
        }
        const earlier = deliveries.get(input.providerRequestId);
        if (earlier) {
          const equivalent = 'fingerprint' in earlier
            ? permissionFingerprint(input) === earlier.fingerprint
            : sameRecord(earlier.input, input);
          return equivalent ? earlier.result : { kind: 'invalid' };
        }
        let details = input.action?.details;
        // Only the new structured JSON alternative needs a deep owned snapshot.
        // Old string details keep their exact previous representation.
        if (details !== undefined && typeof details !== 'string') {
          const decoded = decode(jsonValue, details);
          if (decoded.kind !== 'accepted' || !decoded.value || typeof decoded.value !== 'object' || Array.isArray(decoded.value)) {
            return { kind: 'invalid' };
          }
          details = /** @type {Readonly<Record<string, unknown>>} */ (freezeJson(decoded.value));
        }
        const requestData = {
          ...input, options: input.options.map(item => Object.freeze({ ...item })),
          ...(input.action && { action: Object.freeze({
            ...input.action, details, locations: input.action.locations &&
              Object.freeze(input.action.locations.map(location => Object.freeze({ ...location }))),
          }) }),
        };
        const { promise, resolve } = /** @type {{promise: Promise<PermissionResult>, resolve: (result: PermissionResult) => void}} */ (Promise.withResolvers());
        // Keep only the technical identity and response when an exact typed
        // fingerprint is available. The pending map still owns the live request.
        // Non-fingerprintable legacy input keeps the old equality path.
        const fingerprint = permissionFingerprint(requestData);
        deliveries.set(input.providerRequestId, fingerprint === undefined
          ? { input: requestData, result: promise } : { fingerprint, result: promise });

        const rule = standingDecisions.find(item => item.profileId === profileId && item.resource === input.resource);
        const choice = rule && requestData.options.find(option => option.id === rule.optionId && option.kind === rule.kind);
        if (choice || rule?.kind === 'deny') {
          trace('permission.resolved', 'STANDING_' + (choice?.kind ?? 'deny').toUpperCase());
          resolve(choice ? { kind: 'selected', option: choice.id } : { kind: 'denied' });
          return promise;
        }
        if (!onRequest && !handleRequest) {
          trace('permission.resolved', 'PERMISSION_UNAVAILABLE');
          resolve({ kind: 'unavailable' });
          return promise;
        }
        const requestId = ids.newId();
        if (pending.has(requestId)) {
          resolve({ kind: 'invalid' });
          return promise;
        }
        const request = Object.freeze({
          ...requestData, options: Object.freeze(requestData.options), requestId, attemptId, profileId, operationId,
        });
        owned.add(requestId);
        const settle = /** @param {PermissionResult} result */ result => {
          owned.delete(requestId);
          pending.delete(requestId);
          const selected = result.kind === 'selected' ? request.options.find(option => option.id === result.option) : undefined;
          trace(result.kind === 'cancelled' ? 'permission.expired' : 'permission.resolved',
            selected?.kind.toUpperCase() ?? result.kind.toUpperCase());
          resolve(result);
        };
        pending.set(requestId, { request, settle, authorized });
        trace('permission.requested', 'AWAITING_TRUSTED_REPLY');
        if (handleRequest) {
          void Promise.resolve().then(() => owned.has(requestId)
            ? handleRequest(request, delivery.signal) : undefined).then(result => {
            if (!result || !owned.has(requestId)) return;
            if (result.kind === 'selected') {
              const reply = respond({ requestId, attemptId, providerRequestId: input.providerRequestId, optionId: result.option });
              if (reply.kind === 'rejected' && owned.has(requestId)) settle({ kind: 'invalid' });
            } else settle(result);
          }).catch(() => { if (owned.has(requestId)) settle({ kind: 'unavailable' }); });
        } else {
          try { onRequest?.(request); }
          catch { if (owned.has(requestId)) settle({ kind: 'unavailable' }); }
        }
        return promise;
      },
    };
  }

  return Object.freeze({ bind, respond });
}


/** @param {unknown} value @returns {unknown} */
function freezeJson(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * The typed permission record uses sameRecord equality: object keys unordered,
 * undefined properties absent, arrays distinguished from objects, primitives
 * exact. Hash length-framed UTF-16 code units (not replacement-prone UTF-8)
 * and explicitly tagged values without constructing another full JSON string.
 * Unsupported legacy JS values keep the previous exact comparison path.
 * @param {unknown} input @returns {string | undefined}
 */
function permissionFingerprint(input) {
  const hash = createHash('sha256');
  const ancestors = new Set();
  /** @param {string} value */
  function string(value) {
    hash.update(String(value.length) + ':');
    hash.update(value, 'utf16le');
  }
  /** @param {unknown} value */
  function visit(value) {
    if (value === null) { hash.update('z'); return; }
    if (typeof value === 'string') { hash.update('s'); string(value); return; }
    if (typeof value === 'boolean') { hash.update(value ? 't' : 'f'); return; }
    if (typeof value === 'number' && Number.isFinite(value)) { hash.update('n'); string(String(value)); return; }
    if (!value || typeof value !== 'object' || ancestors.has(value)) throw new Error('Unsupported fingerprint value');
    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
      throw new Error('Unsupported fingerprint record');
    }
    ancestors.add(value);
    try {
      const entries = Object.entries(Object.getOwnPropertyDescriptors(value))
        .filter(([, field]) => field.enumerable);
      if (entries.some(([, field]) => !('value' in field))) throw new Error('Unsupported fingerprint field');
      const fields = entries.filter(([, field]) => field.value !== undefined)
        .sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0);
      hash.update((array ? 'a' : 'o') + fields.length + ':');
      for (const [key, field] of fields) { string(key); visit(field.value); }
    } finally { ancestors.delete(value); }
  }
  try { visit(input); return hash.digest('hex'); }
  catch { return undefined; }
}
