import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { parseData, parseList } from '../parse.js'
import regex from '../regex.js'

export const load = (name, type, options) => parseValue(name, type, options, fs.readFileSync(name, 'UTF-8'))

export const empty = (options, type) => (type === 'value' ? null : [])

export const parseValue = (name, type, options, data) => {
  if (type === 'data') return parseData(data)

  const lines = parseList(data)
  if (!lines.length && path.basename(name) === 'me') return [os.hostname()]
  if (type === 'list') return lines
  return lines.length ? coerceScalar(lines[0], options) : null
}

function coerceScalar(value, options) {
  if (Array.isArray(options?.booleans) && options.booleans.includes(value)) return regex.is_truth.test(value)
  if (regex.is_integer.test(value)) return parseInt(value, 10)
  if (regex.is_float.test(value)) return parseFloat(value)
  return value
}
