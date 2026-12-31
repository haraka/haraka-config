import { isIP } from 'node:net'

import { Address } from '@haraka/email-address'

import regex from '../regex.js'
import { UNSAFE_KEYS } from '../unsafe-keys.js'
import { ConfigError } from './error.js'

/**
 * @import { StandardSchemaV1 } from '@standard-schema/spec'
 * @import { ConfigSchema, Infer, Shape } from './types.js'
 */

const SCALARS = new Set([
  'string',
  'int',
  'number',
  'bool',
  'duration',
  'bytes',
  'secret',
  'ip',
  'cidr',
  'host',
  'email',
  'url',
  'path',
])
const TRUE = new Set(['true', 'yes', 'on', '1'])
const FALSE = new Set(['false', 'no', 'off', '0'])
const DURATION = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)?$/
const DURATION_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }
// no /i flag: the source is exported as a JSON Schema pattern
const BYTES = /^(\d+(?:\.\d+)?)\s*([kKmMgGtT]?)(?:[iI]?[bB])?$/
const HOST_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/i

// exactly one RFC 5321 mailbox: `user@domain`, no angle brackets; the parser also takes a bare `postmaster`
// (RFC 5321 §4.5.1), which has no domain
const isMailbox = (s) => {
  try {
    const a = new Address(s)
    return Boolean(a.host) && a.address === s
  } catch {
    return false
  }
}

const ok = (value) => ({ ok: true, value })
const fail = (message) => ({ ok: false, message })

function listItemType(type) {
  if (type === 'list') return 'string'
  const inner = /^list<(\w+)>$/.exec(type)?.[1]
  return inner !== undefined && SCALARS.has(inner) ? inner : null
}

function mapItemType(type) {
  const inner = /^map<(\w+)>$/.exec(type)?.[1]
  return inner !== undefined && SCALARS.has(inner) ? inner : null
}

/** A section type: `keys` or `map<scalar>`. */
export const isCollectionType = (type) => type === 'keys' || mapItemType(type) !== null

const isFieldType = (type) =>
  SCALARS.has(type) || listItemType(type) !== null || (type.startsWith('enum:') && type.length > 5)

const isFieldDef = (value) =>
  typeof value?.type === 'string' && (isFieldType(value.type) || isCollectionType(value.type))

function isHost(s) {
  const name = s.endsWith('.') ? s.slice(0, -1) : s
  return name.length > 0 && name.length <= 253 && name.split('.').every((label) => HOST_LABEL.test(label))
}

function isCidr(s) {
  const [ip = '', prefix, ...rest] = s.split('/')
  const family = isIP(ip)
  if (family === 0 || rest.length) return false
  if (prefix === undefined) return true
  if (!/^\d{1,3}$/.test(prefix)) return false
  return Number(prefix) <= (family === 4 ? 32 : 128)
}

function scaleNumber(n, unit) {
  const value = n * unit
  return Number.isInteger(value) ? ok(value) : fail('must be a whole number of units')
}

function coerceNumeric(type, raw) {
  if (type === 'int') {
    const n = typeof raw === 'string' && /^-?\d+$/.test(raw.trim()) ? Number(raw) : raw
    return Number.isInteger(n) ? ok(n) : fail('expected an integer')
  }
  if (type === 'number') {
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
    return Number.isFinite(n) ? ok(n) : fail('expected a number')
  }
  if (type === 'duration') {
    if (typeof raw === 'number') return raw >= 0 ? scaleNumber(raw, 1000) : fail('expected a non-negative duration')
    const m = typeof raw === 'string' ? DURATION.exec(raw.trim()) : null
    return m
      ? scaleNumber(Number(m[1]), DURATION_MS[m[2] ?? 's'])
      : fail('expected a duration such as 30s, 5m or 250ms')
  }
  if (typeof raw === 'number') return raw >= 0 ? scaleNumber(raw, 1) : fail('expected a non-negative size')
  const m = typeof raw === 'string' ? BYTES.exec(raw.trim()) : null
  if (!m) return fail('expected a size such as 512, 64KB or 25MB')
  return scaleNumber(Number(m[1]), 1024 ** ' kmgt'.indexOf((m[2] || ' ').toLowerCase()))
}

function coerceBool(raw) {
  if (typeof raw === 'boolean') return ok(raw)
  const s = String(raw).trim().toLowerCase()
  if (TRUE.has(s)) return ok(true)
  if (FALSE.has(s)) return ok(false)
  return fail('expected true/false, yes/no, on/off or 1/0')
}

function coerceString(type, raw) {
  if (typeof raw !== 'string') return fail('expected a string')
  switch (type) {
    case 'ip':
      return isIP(raw) ? ok(raw) : fail('expected an IP address')
    case 'cidr':
      return isCidr(raw) ? ok(raw) : fail('expected an address or CIDR prefix')
    case 'host':
      return isHost(raw) ? ok(raw.toLowerCase()) : fail('expected a host name')
    case 'email':
      return isMailbox(raw) ? ok(raw) : fail('expected an email address')
    case 'url':
      return URL.canParse(raw) ? ok(raw) : fail('expected a URL')
    case 'path':
      return raw === '' ? fail('expected a path') : ok(raw)
    default:
      return ok(raw)
  }
}

function coerceScalar(type, raw) {
  if (['int', 'number', 'duration', 'bytes'].includes(type)) return coerceNumeric(type, raw)
  if (type === 'bool') return coerceBool(raw)
  return coerceString(type, raw)
}

function coerce(type, raw) {
  if (type.startsWith('enum:')) {
    const values = type.slice(5).split('|')
    return typeof raw === 'string' && values.includes(raw) ? ok(raw) : fail(`expected one of ${values.join(', ')}`)
  }
  const item = listItemType(type)
  if (item === null) return coerceScalar(type, raw)
  const parts = typeof raw === 'string' ? raw.split(/[\s,]+/).filter(Boolean) : raw
  if (!Array.isArray(parts)) return fail('expected a list')
  const out = []
  for (const [i, part] of parts.entries()) {
    const r = coerceScalar(item, part)
    if (!r.ok) return fail(`item ${i}: ${r.message}`)
    out.push(r.value)
  }
  return ok(Object.freeze(out))
}

function checkBounds(value, def) {
  if (typeof value !== 'number' || def === null) return null
  if (def.min !== undefined && value < def.min) return `must be at least ${def.min}`
  if (def.max !== undefined && value > def.max) return `must be at most ${def.max}`
  return null
}

// a field string is `type`, `type=default` or `type?`
function fieldSpec(field) {
  if (typeof field !== 'string') {
    return {
      type: field.type,
      optional: field.optional === true,
      hasDefault: field.default !== undefined,
      rawDefault: field.default,
      def: field,
    }
  }
  const eq = field.indexOf('=')
  if (eq >= 0)
    return { type: field.slice(0, eq), optional: false, hasDefault: true, rawDefault: field.slice(eq + 1), def: null }
  if (field.endsWith('?')) return { type: field.slice(0, -1), optional: true, hasDefault: false, def: null }
  return { type: field, optional: false, hasDefault: false, def: null }
}

function compileField(field, path) {
  const spec = fieldSpec(field)
  if (!isFieldType(spec.type)) {
    throw new ConfigError('CONFIG_SCHEMA', `${path.join('.')}: unknown field type '${spec.type}'`, [])
  }
  let value = null
  if (spec.hasDefault) {
    const r = coerce(spec.type, spec.rawDefault)
    const problem = r.ok ? checkBounds(r.value, spec.def) : r.message
    if (problem !== null) throw new ConfigError('CONFIG_SCHEMA', `${path.join('.')}: bad default: ${problem}`, [])
    value = r.value
  }
  return { ...spec, value }
}

const schemaError = (path, message) => new ConfigError('CONFIG_SCHEMA', `${path.join('.')}: ${message}`, [])

// A map or keys section is always present (empty when absent), so it has no default, `?`, env name or restart.
function compileCollection(value, type, path) {
  const allowed = type === 'keys' ? ['type', 'description'] : ['type', 'description', 'min', 'max']
  const extra = typeof value === 'string' ? value !== type : Object.keys(value).some((k) => !allowed.includes(k))
  if (extra) throw schemaError(path, `a ${type.split('<')[0]} section takes only ${allowed.join(', ')}`)
  const def = typeof value === 'string' ? null : value
  if (type === 'keys') return { kind: 'keys', def }
  return { kind: 'map', item: mapItemType(type), def }
}

// `inWildcard`: no env name or restart can address a key under `*`
function compileEntry(value, path, inWildcard) {
  if (typeof value !== 'string' && !isFieldDef(value)) return compileShape(value, path, inWildcard)
  const { type } = fieldSpec(value)
  if (isCollectionType(type)) return compileCollection(value, type, path)
  if (inWildcard && (value.env !== undefined || value.restart !== undefined)) {
    throw schemaError(path, 'env and restart do not apply under a wildcard section')
  }
  return { kind: 'field', field: compileField(value, path) }
}

function compileShape(shape, path, inWildcard = false) {
  const entries = []
  let wildcard = null
  for (const [key, value] of Object.entries(shape)) {
    const at = [...path, key]
    const node = compileEntry(value, at, inWildcard || key === '*')
    if (key !== '*') entries.push([key, node])
    else if (node.kind === 'field') throw schemaError(at, 'a wildcard must be a section, map or keys')
    else wildcard = node
  }
  return { kind: 'section', entries, wildcard }
}

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

function validateField(field, input, path, issues) {
  if (input === undefined || input === null) {
    if (field.hasDefault || field.optional) return field.value
    issues.push({ message: 'required', path })
    return undefined
  }
  const r = coerce(field.type, input)
  const problem = r.ok ? checkBounds(r.value, field.def) : r.message
  if (problem !== null) {
    issues.push({ message: problem, path })
    return undefined
  }
  return r.value
}

const unsafe = (key, path, issues) => {
  if (!UNSAFE_KEYS.has(key)) return false
  issues.push({ message: 'unsafe key', path: [...path, key] })
  return true
}

function validateMap(node, input, path, issues) {
  const source = input ?? {}
  if (!isRecord(source)) {
    issues.push({ message: 'expected a section', path })
    return undefined
  }
  const field = { type: node.item, optional: false, hasDefault: false, def: node.def }
  const out = Object.create(null)
  for (const [key, raw] of Object.entries(source)) {
    if (unsafe(key, path, issues)) continue
    out[key] = validateField(field, raw, [...path, key], issues)
  }
  return Object.freeze(out)
}

// an array of strings, or the keys of a section (a bare ini key has no value)
function validateKeys(input, path, issues) {
  const source = input ?? []
  if (!Array.isArray(source) && !isRecord(source)) {
    issues.push({ message: 'expected a list of keys', path })
    return undefined
  }
  const keys = []
  for (const [i, key] of (Array.isArray(source) ? source : Object.keys(source)).entries()) {
    if (typeof key !== 'string') issues.push({ message: 'expected a string', path: [...path, String(i)] })
    else if (UNSAFE_KEYS.has(key)) issues.push({ message: 'unsafe key', path: [...path, String(i)] })
    else keys.push(key)
  }
  return Object.freeze([...new Set(keys)])
}

// Keys not in the shape are ignored: v3 tolerated them, and plugin bindings may carry extra args.
function validateNode(node, input, path, issues) {
  if (node.kind === 'field') return validateField(node.field, input, path, issues)
  if (node.kind === 'map') return validateMap(node, input, path, issues)
  if (node.kind === 'keys') return validateKeys(input, path, issues)
  const source = input ?? {}
  if (!isRecord(source)) {
    issues.push({ message: 'expected a section', path })
    return undefined
  }
  const out = node.wildcard ? Object.create(null) : {}
  for (const [key, child] of node.entries) {
    out[key] = validateNode(child, Object.hasOwn(source, key) ? source[key] : undefined, [...path, key], issues)
  }
  if (node.wildcard) validateWildcard(node, source, path, out, issues)
  return Object.freeze(out)
}

// The ini parser always makes an empty `main`; it is no domain's section.
function validateWildcard(node, source, path, out, issues) {
  const declared = new Set(node.entries.map(([key]) => key))
  for (const [key, raw] of Object.entries(source)) {
    if (declared.has(key) || unsafe(key, path, issues)) continue
    if (path.length === 0 && key === 'main' && isRecord(raw) && Object.keys(raw).length === 0) continue
    out[key] = validateNode(node.wildcard, raw, [...path, key], issues)
  }
}

// a `*` segment stands for any section name
function collectSecrets(node, path, out) {
  if (node.kind === 'field') {
    if (node.field.type === 'secret' || node.field.type === 'list<secret>') out.push(path)
    return
  }
  if (node.kind === 'map') {
    if (node.item === 'secret') out.push(path)
    return
  }
  if (node.kind === 'keys') return
  for (const [key, child] of node.entries) collectSecrets(child, [...path, key], out)
  if (node.wildcard) collectSecrets(node.wildcard, [...path, '*'], out)
}

const FORMATS = { host: 'hostname', email: 'email', url: 'uri' }

function scalarJson(type) {
  if (type === 'int') return { type: 'integer' }
  if (type === 'number') return { type: 'number' }
  if (type === 'bool') return { type: 'boolean' }
  if (type === 'duration') return { type: ['number', 'string'], pattern: DURATION.source }
  if (type === 'bytes') return { type: ['integer', 'string'], pattern: BYTES.source }
  const format = FORMATS[type]
  return format === undefined ? { type: 'string' } : { type: 'string', format }
}

function fieldTypeJson(field) {
  const { type } = field
  const item = listItemType(type)
  let schema
  if (type.startsWith('enum:')) schema = { type: 'string', enum: type.slice(5).split('|') }
  else if (item === null) schema = scalarJson(type)
  else schema = { type: 'array', items: scalarJson(item) }
  if (field.optional) {
    schema.type = [schema.type, 'null'].flat()
    schema.enum?.push(null)
  }
  return schema
}

function fieldJson(field) {
  const { type, def } = field
  const raw = type === 'duration' || type === 'bytes'
  return {
    ...fieldTypeJson(field),
    ...(field.hasDefault ? { default: raw ? field.rawDefault : field.value } : {}),
    ...(type === 'secret' || type === 'list<secret>' ? { writeOnly: true } : {}),
    ...(def?.description === undefined ? {} : { description: def.description }),
    ...(def?.min === undefined ? {} : { minimum: def.min }),
    ...(def?.max === undefined ? {} : { maximum: def.max }),
    ...(def?.env === undefined ? {} : { 'x-haraka-env': def.env }),
    ...(def?.restart === true ? { 'x-haraka-restart': true } : {}),
  }
}

function collectionJson(node) {
  const { def } = node
  const describe = def?.description === undefined ? {} : { description: def.description }
  // an object is accepted too, and its keys are taken
  if (node.kind === 'keys') return { type: ['array', 'object'], items: { type: 'string' }, ...describe }
  return {
    type: 'object',
    additionalProperties: {
      ...scalarJson(node.item),
      ...(def?.min === undefined ? {} : { minimum: def.min }),
      ...(def?.max === undefined ? {} : { maximum: def.max }),
    },
    ...(node.item === 'secret' ? { writeOnly: true } : {}),
    ...describe,
  }
}

function nodeJson(node) {
  if (node.kind === 'field') return fieldJson(node.field)
  if (node.kind !== 'section') return collectionJson(node)
  const properties = {}
  const required = []
  for (const [key, child] of node.entries) {
    properties[key] = nodeJson(child)
    const needed =
      child.kind === 'field' ? !child.field.optional && !child.field.hasDefault : properties[key].required !== undefined
    if (needed) required.push(key)
  }
  return {
    type: 'object',
    properties,
    additionalProperties: node.wildcard ? nodeJson(node.wildcard) : true,
    ...(required.length ? { required } : {}),
  }
}

/**
 * Compile a shape into a Standard Schema. Validation coerces ini strings to the
 * declared types, fills defaults and returns frozen values.
 * @template {Shape} const S
 * @param {S} shape
 * @returns {ConfigSchema<Infer<S>>}
 * @throws {ConfigError} CONFIG_SCHEMA for a malformed shape, at definition time
 */
export function schema(shape) {
  const root = compileShape(shape, [])
  const secrets = []
  collectSecrets(root, [], secrets)
  return {
    shape,
    secrets,
    '~standard': {
      version: 1,
      vendor: 'haraka',
      validate(value) {
        const issues = []
        const out = validateNode(root, value, [], issues)
        return issues.length ? { issues } : { value: out }
      },
    },
    toJSONSchema(opts = {}) {
      return {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        ...(opts.id === undefined ? {} : { $id: opts.id }),
        ...(opts.title === undefined ? {} : { title: opts.title }),
        ...nodeJson(root),
      }
    },
  }
}

/**
 * `base`, validating `map(input)`: renames or fills keys (a v3 key under its
 * v4 name) before coercion. The input is the file after env overrides.
 * @template T
 * @param {ConfigSchema<T>} base
 * @param {(input: unknown) => unknown} map
 * @returns {ConfigSchema<T>}
 */
export function preprocess(base, map) {
  const std = base['~standard']
  return { ...base, '~standard': { ...std, validate: (input) => std.validate(map(input)) } }
}

/**
 * The v3 truth test for an ini boolean: these words are true, anything else is false.
 * @param {unknown} value
 * @returns {boolean}
 */
export const v3True = (value) => regex.is_truth.test(String(value))
