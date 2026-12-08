import fs from 'node:fs'

import regex from '../regex.js'
import { MISSING } from '../missing.js'
import { parseIni as parseRaw } from '../parse.js'
import { UNSAFE_KEYS } from '../unsafe-keys.js'

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

const newSection = () => Object.create(null)

/** @type {string[]} */
let bool_matches = []

export const load = (name, options) => parseIni(name, options, fs.readFileSync(name, 'UTF-8'))

export const parseIni = (name, options = {}, data) => {
  bool_matches = []
  if (options?.booleans) {
    bool_matches = options.booleans.slice()
  }

  const result = newSection()
  result.main = newSection()
  init_booleans(options, result)

  const parsed = parseRaw(name, data)
  for (const issue of parsed.issues) {
    console.log(
      issue.text === undefined
        ? `${issue.message} in config file '${name}'`
        : `Invalid line in config file '${name}': ${issue.text}`,
    )
  }

  for (const [sect_name, sect] of Object.entries(parsed.value)) {
    if (!hasOwn(result, sect_name)) result[sect_name] = newSection()
    for (const [key, value] of Object.entries(sect)) {
      result[sect_name][key] = coerce(sect_name, key, value)
    }
  }

  return result
}

function coerce(sect_name, key, value) {
  if (Array.isArray(value)) return value.map(coerceNumber)
  if (isDeclaredBoolean(`${sect_name}.${key}`) || isDeclaredBoolean(`*.${key}`)) return regex.is_truth.test(value)
  return coerceNumber(value)
}

function coerceNumber(value) {
  if (regex.is_integer.test(value)) return parseInt(value, 10)
  if (regex.is_float.test(value)) return parseFloat(value)
  return value
}

export const empty = (options) => {
  bool_matches = []
  const result = newSection()
  result.main = newSection()
  Object.defineProperty(result, MISSING, { value: true })
  return init_booleans(options, result)
}

const isDeclaredBoolean = (entry) => {
  if (bool_matches.includes(entry)) return true
  return false
}

const init_booleans = (options, result) => {
  if (!options || !Array.isArray(options.booleans)) return result

  for (const decl of options.booleans) {
    const parsed = parseBooleanDecl(decl)
    if (!parsed) continue

    const { section, key, bool_default } = parsed
    if (UNSAFE_KEYS.has(section) || UNSAFE_KEYS.has(key)) continue

    const entry = `${section}.${key}`
    if (!bool_matches.includes(entry)) bool_matches.push(entry)

    if (section === '*') continue

    if (!hasOwn(result, section)) result[section] = newSection()
    result[section][key] = bool_default
  }

  return result
}

function parseBooleanDecl(decl) {
  const m = /^(?:([^. ]+)\.)?(.+)/.exec(decl)
  if (!m) return null

  let section = m[1] || 'main'
  let key = m[2]
  const bool_default = section[0] === '+' || key[0] === '+'

  if (/^[-+]/.test(section)) section = section.slice(1)
  if (/^[-+]/.test(key)) key = key.slice(1)

  return { section, key, bool_default }
}
