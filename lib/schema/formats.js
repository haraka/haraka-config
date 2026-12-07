import { parseData, parseIni, parseList, parseStructured } from '../parse.js'
import { type_of } from '../types.js'

/**
 * @import { ParseResult } from '../parse.js'
 * @import { ConfigFormat } from './types.js'
 */

const FORMATS = new Set(['ini', 'json', 'yaml', 'list', 'value', 'data', 'binary'])

/**
 * The format a file name implies, as the config singleton guesses it.
 * @param {string} file
 * @returns {ConfigFormat}
 */
export function formatOf(file) {
  const type = type_of(file)
  return FORMATS.has(type) ? type : 'value'
}

/**
 * @param {string} file
 * @param {ConfigFormat} format
 * @param {Buffer} bytes
 * @returns {ParseResult}
 */
export function parse(file, format, bytes) {
  if (format === 'binary') return { value: bytes, issues: [] }
  const text = bytes.toString('utf8')
  switch (format) {
    case 'ini':
      return parseIni(file, text)
    case 'list':
      return { value: parseList(text), issues: [] }
    case 'data':
      return { value: parseData(text), issues: [] }
    case 'value':
      return { value: parseList(text)[0] ?? null, issues: [] }
  }
  try {
    const { value, issues } = parseStructured(file, format, text)
    return { value: value ?? {}, issues }
  } catch (err) {
    return { value: undefined, issues: [{ file, path: [], message: err.message }] }
  }
}
