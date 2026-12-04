import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import regex from '../regex.js'

const LINE_BREAK = /\r\n|\r|\n/

export const load = (name, type, options) => parseValue(name, type, options, fs.readFileSync(name, 'UTF-8'))

export const empty = (options, type) => (type === 'value' ? null : [])

export const parseValue = (name, type, options, data) => {
  if (type === 'data') return parseDataLines(data)

  const lines = parseLines(data)
  if (!lines.length && path.basename(name) === 'me') return [os.hostname()]
  if (type === 'list') return lines
  return lines.length ? coerceScalar(lines[0], options) : null
}

function parseDataLines(data) {
  const lines = data.split(LINE_BREAK)
  if (lines.at(-1) === '') lines.pop()
  return lines
}

function parseLines(data) {
  return data
    .split(LINE_BREAK)
    .filter((line) => !regex.blank.test(line) && !regex.comment.test(line))
    .map((line) => line.trim())
}

function coerceScalar(value, options) {
  if (Array.isArray(options?.booleans) && options.booleans.includes(value)) return regex.is_truth.test(value)
  if (regex.is_integer.test(value)) return parseInt(value, 10)
  if (regex.is_float.test(value)) return parseFloat(value)
  return value
}
