import fs from 'node:fs'

import regex from '../regex.js'
import { MISSING } from '../missing.js'
import { UNSAFE_KEYS } from '../unsafe-keys.js'

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

const newSection = () => Object.create(null)

/** @type {string[]} */
let bool_matches = []

export const load = (name, options) => parseIni(name, options, fs.readFileSync(name, 'UTF-8'))

export const parseIni = (name, options = {}, data) => {
  let result = newSection()
  result.main = newSection()
  let current_sect = result.main
  let current_sect_name = 'main'
  bool_matches = []
  if (options?.booleans) {
    bool_matches = options.booleans.slice()
  }

  result = init_booleans(options, result)

  let pre = ''

  for (let line of data.split(/\r\n|\r|\n/)) {
    if (regex.comment.test(line)) continue
    if (regex.blank.test(line)) continue

    const match = regex.section.exec(line)
    if (match) {
      current_sect_name = match[1].trim()
      current_sect = resolveSection(result, current_sect_name, name)
      continue
    }

    if (regex.continuation.test(line)) {
      pre += line.replace(regex.continuation, '')
      continue
    }

    line = `${pre}${line}`
    pre = ''

    applyParamLine(line, current_sect, current_sect_name, name)
  }

  return result
}

function resolveSection(result, sect, name) {
  if (UNSAFE_KEYS.has(sect)) {
    console.log(`Ignoring unsafe section name '[${sect}]' in config file '${name}'`)
    return newSection()
  }
  if (!hasOwn(result, sect)) result[sect] = newSection()
  return result[sect]
}

function applyParamLine(line, current_sect, current_sect_name, name) {
  const match = regex.param.exec(line)
  if (!match) {
    console.log(`Invalid line in config file '${name}': ${line}`)
    return
  }

  const keyName = match[1]
  const keyVal = match[2]

  const isArray = regex.is_array.test(keyName)
  const baseKey = isArray ? keyName.replace('[]', '') : keyName
  if (UNSAFE_KEYS.has(baseKey)) {
    console.log(`Ignoring unsafe key '${keyName}' in config file '${name}'`)
    return
  }

  const setter = getSetter(current_sect, isArray)
  assignValue(current_sect, current_sect_name, keyName, keyVal, setter)
}

function assignValue(current_sect, current_sect_name, keyName, keyVal, setter) {
  if (isDeclaredBoolean(`${current_sect_name}.${keyName}`) || isDeclaredBoolean(`*.${keyName}`)) {
    current_sect[keyName] = regex.is_truth.test(keyVal)
  } else if (regex.is_integer.test(keyVal)) {
    setter(keyName, parseInt(keyVal, 10))
  } else if (regex.is_float.test(keyVal)) {
    setter(keyName, parseFloat(keyVal))
  } else {
    setter(keyName, keyVal)
  }
}

export const empty = (options) => {
  bool_matches = []
  const result = newSection()
  result.main = newSection()
  Object.defineProperty(result, MISSING, { value: true })
  return init_booleans(options, result)
}

const getSetter = (current_sect, isArray) => {
  if (isArray) {
    return (key, value) => {
      key = key.replace('[]', '')
      if (!hasOwn(current_sect, key) || !Array.isArray(current_sect[key])) {
        current_sect[key] = []
      }
      current_sect[key].push(value)
    }
  } else {
    return (key, value) => {
      current_sect[key] = value
    }
  }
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
