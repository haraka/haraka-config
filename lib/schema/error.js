/**
 * @import { ConfigIssue } from '../parse.js'
 * @import { ConfigErrorCode } from './types.js'
 */

/**
 * Carries the fields Haraka core's `HarakaError` is recognised by (`code`,
 * `temporary`); this package imports nothing from Haraka.
 */
export class ConfigError extends Error {
  /**
   * @param {ConfigErrorCode} code
   * @param {string} message
   * @param {readonly ConfigIssue[]} issues
   */
  constructor(code, message, issues) {
    super(message)
    this.name = new.target.name
    /** @readonly */
    this.code = code
    /** @readonly @type {boolean} */
    this.temporary = false
    /** @readonly */
    this.issues = issues
  }
}
