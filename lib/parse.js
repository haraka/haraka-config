import { createRequire } from 'node:module'
import yaml from 'yaml'

import regex from './regex.js'
import { UNSAFE_KEYS } from './unsafe-keys.js'

// The one reader of every text format, shared by the config singleton and
// @haraka/config/schema. Values stay as written: each API coerces its own way.

const require = createRequire(import.meta.url)

const LINE_BREAK = /\r\n|\r|\n/
// `[policy]` keys are `finding=value`: `mfrom=fail = reject 550 5.7.23`
const POLICY_RULE = /^([\w@:._+\-/]+=[^\s=]+)\s+=(.*)$/

/**
 * `path` is the section/key path, empty for a file-level problem. `text` is an
 * invalid ini line as written.
 * @typedef {{ readonly file: string, readonly path: readonly string[], readonly message: string, readonly line?: number, readonly text?: string }} ConfigIssue
 */

/** @typedef {{ readonly value: unknown, readonly issues: ConfigIssue[] }} ParseResult */

const stripBom = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)

const newSection = () => Object.create(null)

/**
 * haraka-config's ini dialect: `[section]`, `key = value`, `key[] = v` appends,
 * `\` continues a line, keys before the first section go to `main`. Values stay
 * strings; a bare `key` is undefined. Sections have a null prototype.
 * @param {string} file
 * @param {string} text
 * @returns {ParseResult}
 */
export function parseIni(file, text) {
  const result = newSection()
  result.main = newSection()
  /** @type {ConfigIssue[]} */
  const issues = []
  let section = result.main
  let sectionName = 'main'
  let pre = ''
  let lastContinued = 0

  const assign = (text, i) => {
    const line = text.trim()
    const m = (sectionName === 'policy' && POLICY_RULE.exec(line)) || regex.param.exec(line)
    if (!m) {
      issues.push({ file, path: [sectionName], line: i + 1, text, message: `Invalid line '${line}'` })
      return
    }
    const [, key, raw_value] = m
    const value = raw_value?.trimStart()
    const base = regex.is_array.exec(key)?.[1]
    if (UNSAFE_KEYS.has(base ?? key)) {
      issues.push({ file, path: [sectionName, base ?? key], line: i + 1, message: `Ignoring unsafe key '${key}'` })
      return
    }
    if (base === undefined) {
      section[key] = value
      return
    }
    if (!Array.isArray(section[base])) section[base] = []
    section[base].push(value)
  }
  const flush = (i) => {
    if (!pre) return
    const text = pre
    pre = ''
    assign(text, i)
  }

  for (const [i, raw] of stripBom(text).split(LINE_BREAK).entries()) {
    if (regex.comment.test(raw) || regex.blank.test(raw)) continue

    const head = regex.section.exec(raw)
    if (head) {
      flush(lastContinued)
      sectionName = head[1].trim()
      if (UNSAFE_KEYS.has(sectionName)) {
        issues.push({
          file,
          path: [sectionName],
          line: i + 1,
          message: `Ignoring unsafe section name '[${sectionName}]'`,
        })
        section = newSection()
        continue
      }
      if (!Object.hasOwn(result, sectionName)) result[sectionName] = newSection()
      section = result[sectionName]
      continue
    }

    if (regex.continuation.test(raw)) {
      pre += raw.replace(regex.continuation, '')
      lastContinued = i
      continue
    }
    const text = `${pre}${raw}`
    pre = ''
    assign(text, i)
  }
  flush(lastContinued)
  return { value: result, issues }
}

/**
 * One entry per line, trimmed; blank, `#` and `;` lines are skipped.
 * @param {string} text
 * @returns {string[]}
 */
export const parseList = (text) =>
  stripBom(text)
    .split(LINE_BREAK)
    .filter((line) => !regex.blank.test(line) && !regex.comment.test(line))
    .map((line) => line.trim())

/**
 * Every line as written; a final line break ends the last line.
 * @param {string} text
 * @returns {string[]}
 */
export function parseData(text) {
  const lines = stripBom(text).split(LINE_BREAK)
  if (lines.at(-1) === '') lines.pop()
  return lines
}

const parseHjson = (text) => {
  try {
    return require('hjson').parse(text)
  } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND' && /'hjson'/.test(err.message)) {
      throw new Error('HJSON support requires the optional dependency "hjson". Install it with `npm install hjson`.', {
        cause: err,
      })
    }
    throw err
  }
}

const PARSERS = { json: JSON.parse, hjson: parseHjson, yaml: yaml.parse }

function sanitize(node, file, path, issues, seen) {
  if (node === null || typeof node !== 'object' || seen.has(node)) return // yaml anchors can make the graph cyclic
  seen.add(node)

  if (Array.isArray(node)) {
    for (const [i, item] of node.entries()) sanitize(item, file, [...path, String(i)], issues, seen)
    return
  }

  const proto = Object.getPrototypeOf(node)
  if (proto !== null && proto !== Object.prototype) {
    issues.push({ file, path: [...path, '__proto__'], message: "Ignoring unsafe key '__proto__'" })
    Object.setPrototypeOf(node, Object.prototype)
  }

  for (const key of Object.keys(node)) {
    if (UNSAFE_KEYS.has(key)) {
      issues.push({ file, path: [...path, key], message: `Ignoring unsafe key '${key}'` })
      delete node[key]
      continue
    }
    sanitize(node[key], file, [...path, key], issues, seen)
  }
}

/**
 * json, hjson or yaml. Unsafe keys (`__proto__`, `constructor`, `prototype`)
 * are removed and reported; an empty or `null` document is `null`.
 * @param {string} file
 * @param {'json' | 'hjson' | 'yaml'} type
 * @param {string} text
 * @returns {ParseResult}
 * @throws {Error} on a syntax error
 */
export function parseStructured(file, type, text) {
  const parser = PARSERS[type]
  if (!parser) throw new Error(`Unsupported structured config type: ${type}`)
  const value = parser(stripBom(text))
  /** @type {ConfigIssue[]} */
  const issues = []
  sanitize(value, file, [], issues, new WeakSet())
  return { value, issues }
}
