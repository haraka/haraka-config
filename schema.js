// Haraka v4's schema-based config API. It never loads the config singleton
// (index.js), so importing it has no config-directory side effects.

export { parseIni, parseList } from './lib/parse.js'
export { preprocess, schema, v3True } from './lib/schema/compile.js'
export { ConfigError } from './lib/schema/error.js'
export { createConfigLoader, fsWatchDir } from './lib/schema/loader.js'
export { envName } from './lib/schema/resolve.js'

export * from './lib/schema/types.js'

/** @typedef {import('./lib/parse.js').ConfigIssue} ConfigIssue */
/** @typedef {import('./lib/parse.js').ParseResult} ParseResult */
