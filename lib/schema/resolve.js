import { BlockList } from 'node:net'
import { isDeepStrictEqual } from 'node:util'

import { UNSAFE_KEYS } from '../unsafe-keys.js'
import { isCollectionType } from './compile.js'

/**
 * @import { ConfigIssue } from '../parse.js'
 * @import { Env, ResolvedRef, Shape, ValueSource } from './types.js'
 */

const REF = /^\$\{(env|file):(.+)\}$/

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v) && !Buffer.isBuffer(v)

// Deep merge: objects merge key by key, anything else in `over` replaces `base`. Returns new objects only.
export function merge(base, over) {
  if (!isRecord(base) || !isRecord(over)) return over === undefined ? base : over
  const out = { ...base }
  for (const [k, v] of Object.entries(over)) {
    if (UNSAFE_KEYS.has(k)) continue
    out[k] = merge(Object.hasOwn(base, k) ? base[k] : undefined, v)
  }
  return out
}

/**
 * @typedef {object} RefContext
 * @property {string} file
 * @property {Env} env
 * @property {(path: string) => string} readFile
 * @property {ResolvedRef[]} refs
 * @property {ConfigIssue[]} issues
 * @property {ReadonlySet<string>} [skip] JSON-encoded paths an env override replaces: left as written
 */

/**
 * Replace whole-value `${env:…}` / `${file:…}` strings; returns a new tree.
 * @param {unknown} value
 * @param {RefContext} ctx
 * @param {readonly string[]} [path]
 * @returns {unknown}
 */
export function resolveRefs(value, ctx, path = []) {
  if (ctx.skip?.has(JSON.stringify(path))) return value
  if (typeof value === 'string') return resolveRef(value, ctx, path)
  if (Array.isArray(value)) return value.map((v, i) => resolveRefs(v, ctx, [...path, String(i)]))
  if (!isRecord(value)) return value
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    if (UNSAFE_KEYS.has(k)) continue
    out[k] = resolveRefs(v, ctx, [...path, k])
  }
  return out
}

function resolveRef(value, ctx, path) {
  const m = REF.exec(value)
  if (!m) return value
  const [, kind, body] = m
  if (kind === 'env') {
    const dash = body.indexOf(':-')
    const name = dash < 0 ? body : body.slice(0, dash)
    const found = ctx.env[name] ?? (dash < 0 ? undefined : body.slice(dash + 2))
    if (found === undefined) {
      ctx.issues.push({ file: ctx.file, path, message: `environment variable ${name} is not set` })
      return undefined
    }
    ctx.refs.push({ ref: value, kind, target: name, watched: false })
    return found
  }
  try {
    const text = ctx.readFile(body).replace(/\r?\n$/, '')
    ctx.refs.push({ ref: value, kind, target: body, watched: true })
    return text
  } catch (err) {
    ctx.issues.push({ file: ctx.file, path, message: `cannot read ${body}: ${err.message}` })
    return undefined
  }
}

const envPart = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '_')

/**
 * The env var that overrides a key: `smtp.ini [main] max_bytes` → `HARAKA_SMTP__MAIN__MAX_BYTES`.
 * @param {string} file
 * @param {readonly string[]} path
 * @returns {string}
 */
export function envName(file, path) {
  const base = file.replace(/\.[^.]+$/, '')
  return `HARAKA_${[envPart(base), ...path.map(envPart)].join('__')}`
}

const isField = (v) => typeof v === 'string' || (isRecord(v) && typeof v.type === 'string')

/**
 * Every leaf of a shape with its env name and restart flag. A map, keys or
 * wildcard section has no per-entry name, so it has no leaf.
 * @param {string} file
 * @param {Shape} shape
 * @param {readonly string[]} [path]
 * @returns {{ path: readonly string[], env: string, restart: boolean }[]}
 */
export function fieldsOf(file, shape, path = []) {
  const out = []
  for (const [key, node] of Object.entries(shape)) {
    if (key === '*') continue
    const at = [...path, key]
    if (!isField(node)) {
      out.push(...fieldsOf(file, node, at))
      continue
    }
    if (isCollectionType(typeof node === 'string' ? node : node.type)) continue
    const def = typeof node === 'string' ? undefined : node
    out.push({ path: at, env: def?.env ?? envName(file, at), restart: def?.restart === true })
  }
  return out
}

// Leaves of a raw value: env overrides for a schema with no DSL shape (zod, valibot).
export function leavesOf(file, value, path = []) {
  if (!isRecord(value)) return path.length ? [{ path, env: envName(file, path), restart: false }] : []
  return Object.entries(value).flatMap(([k, v]) => leavesOf(file, v, [...path, k]))
}

/**
 * @param {Record<string, unknown>} target
 * @param {readonly string[]} path
 * @param {unknown} value
 */
export function setPath(target, path, value) {
  if (path.some((k) => UNSAFE_KEYS.has(k))) return
  let node = target
  for (const key of path.slice(0, -1)) {
    if (!Object.hasOwn(node, key) || !isRecord(node[key])) node[key] = {}
    node = node[key]
  }
  node[path.at(-1)] = value
}

export function getPath(value, path) {
  let node = value
  for (const key of path) node = isRecord(node) && Object.hasOwn(node, key) ? node[key] : undefined
  return node
}

/**
 * The source of every leaf of `value`, keyed by dotted path.
 * @returns {Map<string, ValueSource>}
 */
export function sourcesOf(value, given, envPaths, given_source, path = [], out = new Map()) {
  if (isRecord(value)) {
    for (const [k, v] of Object.entries(value))
      sourcesOf(v, getPath(given, [k]), envPaths, given_source, [...path, k], out)
    return out
  }
  const key = path.join('.')
  out.set(key, envPaths.has(key) ? 'env' : given === undefined ? 'default' : given_source)
  return out
}

const hidesContent = (v) => [Map, Set, RegExp, Date, BlockList].some((type) => v instanceof type)

// isDeepStrictEqual ignores the order of a Map or Set, and the rules of a BlockList.
function orderedContent(v) {
  if (v instanceof BlockList) return v.rules
  return v instanceof Map || v instanceof Set ? [...v] : v
}

function sameLeaf(a, b) {
  if (!hidesContent(a) && !hidesContent(b)) return JSON.stringify(a) === JSON.stringify(b)
  return isDeepStrictEqual(a, b) && isDeepStrictEqual(orderedContent(a), orderedContent(b))
}

const isTree = (v) => isRecord(v) && !hidesContent(v)

// Paths, as key arrays, whose leaf value differs between two trees: a key may contain a dot.
export function changedPaths(a, b, path = [], out = []) {
  if (isTree(a) && isTree(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) changedPaths(a[k], b[k], [...path, k], out)
    return out
  }
  if (!sameLeaf(a, b)) out.push(path)
  return out
}

// The path to the first value that contains its own ancestor (a yaml alias cycle), or undefined.
export function cycleAt(value, path = [], open = new Set(), done = new WeakSet()) {
  if (typeof value !== 'object' || value === null || Buffer.isBuffer(value) || done.has(value)) return undefined
  if (open.has(value)) return path
  open.add(value)
  for (const [k, v] of Object.entries(value)) {
    const found = cycleAt(v, [...path, k], open, done)
    if (found) return found
  }
  open.delete(value)
  done.add(value)
  return undefined
}

// A copy that keeps null prototypes (structuredClone gives them Object.prototype); other values are structured-cloned.
export function cloneTree(value) {
  if (Array.isArray(value)) return value.map(cloneTree)
  const proto = isRecord(value) ? Object.getPrototypeOf(value) : undefined
  if (proto !== null && proto !== Object.prototype) return structuredClone(value)
  const out = Object.create(proto)
  for (const [k, v] of Object.entries(value)) out[k] = cloneTree(v)
  return out
}

// Freezes a tree in place.
export function deepFreeze(value) {
  if (typeof value === 'object' && value !== null && !Buffer.isBuffer(value) && !Object.isFrozen(value)) {
    for (const v of Object.values(value)) deepFreeze(v)
    Object.freeze(value)
  }
  return value
}
