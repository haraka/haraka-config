import path from 'node:path'

import * as binary from './readers/binary.js'
import * as flat from './readers/flat.js'
import * as ini from './readers/ini.js'
import * as js from './readers/js.js'
import * as structured from './readers/structured.js'

const READERS = new Map([
  ['value', flat],
  ['list', flat],
  ['data', flat],
  ['ini', ini],
  ['json', structured],
  ['hjson', structured],
  ['yaml', structured],
  ['js', js],
  ['binary', binary],
])

const EXTENSION_ALIASES = new Map([
  ['yml', 'yaml'],
  ['pem', 'binary'],
  ['bin', 'binary'],
  ['cjs', 'js'],
])

const MERGEABLE = new Set(['ini', 'json', 'hjson', 'yaml', 'js'])

export const is_type = (name) => READERS.has(name)

export const reader_for = (type) => {
  const reader = READERS.get(type)
  if (!reader) throw new Error(`unknown config type: ${type}`)
  return reader
}

export const type_of = (fileName) => {
  const ext = path.extname(fileName).slice(1).toLowerCase()
  if (READERS.has(ext)) return ext
  return EXTENSION_ALIASES.get(ext) ?? 'value'
}

export const is_mergeable = (type) => MERGEABLE.has(type)
