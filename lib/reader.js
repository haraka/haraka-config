import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

import * as types from './types.js'
import watch from './watch.js'

// The project that installed this package: the directory holding the
// node_modules it sits in, under any name (an npm alias too). null when this
// isn't an installed copy.
export function installing_project(dir = import.meta.dirname) {
  const parts = dir.split(path.sep)
  let nm = parts.lastIndexOf('node_modules')
  if (nm === -1) return null
  // pnpm keeps packages at node_modules/.pnpm/<name>@<version>/node_modules
  if (parts[nm - 2] === '.pnpm') nm -= 3
  // walking up, not joining parts, keeps a filesystem root (/ or C:\) absolute
  return path.resolve(dir, ...Array(parts.length - nm).fill('..'))
}

function is_loadable(type, entryPath, opts) {
  if (type !== 'js' || opts.type === 'js' || process.env.HARAKA_JS_CONFIG) return true
  console.error(`Skipping ${entryPath}: loading a .js config executes it, set HARAKA_JS_CONFIG=1 to allow`)
  return false
}

// `owner` is the Config instance, one per plugin. Callers that omit it are
// indistinguishable, so they share one slot, as they did before registrations
// existed.
function same_reader(a, b) {
  if (a.owner !== b.owner) return false
  if (a.owner === undefined) return true
  return a.type === b.type && a.options_key === b.options_key
}

// Callbacks re-read and pass a fresh closure, so a reader that reads again
// replaces its entry instead of adding one.
function register(readers, entry) {
  for (const existing of readers) {
    if (!same_reader(existing, entry)) continue
    Object.assign(existing, entry)
    return
  }
  readers.push(entry)
}

class Reader {
  constructor() {
    this.watch_files = true
    this._config_cache = {}
    this._read_args = {}
    this._overrides = {}
    this._load_errors = {}

    this.get_path_to_config_dir()
  }

  get_path_to_config_dir() {
    if (process.env.HARAKA) {
      this.config_path = path.join(process.env.HARAKA, 'config')
      return
    }

    const project = installing_project()

    // this package's own tests; an installed copy doesn't ship test/
    if (!project && process.env.NODE_ENV === 'test') {
      this.config_path = path.join(import.meta.dirname, '..', 'test', 'config')
      return
    }

    const base = project ?? path.join(import.meta.dirname, '..')
    // Haraka keeps its config in config/; a packaged plugin at its root
    for (const candidate of [path.join(base, 'config'), base]) {
      try {
        if (fs.statSync(candidate).isDirectory()) {
          this.config_path = candidate
          return
        }
      } catch {
        // try the next candidate
      }
    }
  }

  get_cache_key(name, type, options) {
    // An injected `!file` override is stored under the bare path, with no type
    // or options to key on, so an overridden file keeps the untyped slot.
    if (this._overrides[name]) return name

    // The parsed shape depends on the type, so two types can't share a slot:
    // reloading one reader of a file would hand the other the wrong shape.
    // No options means the no-options slot. Inheriting the options of whoever
    // read this file last would hand a bare reader another reader's slot.
    // ordering of objects isn't guaranteed to be consistent, but typically is.
    const key = [type ?? types.type_of(name)]
    if (options) key.push(options)
    return name + JSON.stringify(key)
  }

  read_config(name, type, cb, options, owner) {
    // Store arguments used so we can:
    // 1. re-use them by filename later
    // 2. to know which files we've read, so we can ignore
    //    other files written to the same directory.
    // 3. reload every caller watching this file

    const previous = this._read_args[name]
    const previous_key = previous && this.get_cache_key(name, previous.type, previous.options)
    const readers = previous?.readers ?? []
    this._read_args[name] = { type, cb, options, readers, fallbacks: previous?.fallbacks }
    const cache_key = this.get_cache_key(name, type, options)
    // get_cache_key() collapses an overridden file to bare `name`, so identity
    // tracks the requested options separately.
    const options_key = options ? JSON.stringify(options) : ''
    register(readers, { type, cb, options, owner, options_key })

    if (previous && previous.type !== type && !this._overrides[name]) {
      // a parse failure under the new type must not fall back to the old shape,
      // and the old parse's `!file` injections go with it
      for (const key of new Set([previous_key, cache_key])) {
        this.drop_file_overrides(this._config_cache[key])
        delete this._config_cache[key]
      }
    } else if (!process.env.WITHOUT_CONFIG_CACHE) {
      const cached = this._config_cache[cache_key]
      if (cached !== undefined) return cached
      // its watcher reloads it when the file or a fallback appears
      if (this.watch_files && !options?.no_watch && watch.missing(name)) {
        type ||= types.type_of(name)
        return types.reader_for(type).empty(options, type)
      }
    }

    const result = this.load_config(name, type, options)
    if (this.watch_files) watch.file(this, name)
    return result
  }

  stop_watching(target, owner) {
    watch.close(this, target, owner)
  }

  async read_dir(name, opts = {}) {
    const top = await fsp.stat(name)
    this._read_args[name] = { opts }

    const contents = []
    const dirs = top.isDirectory() ? [name] : []
    const seen = new Set(dirs.length ? [await fsp.realpath(name)] : [])

    for (const dir of dirs) {
      let entries
      try {
        entries = await fsp.readdir(dir)
      } catch (e) {
        if (!['ENOENT', 'ENOTDIR', 'ELOOP'].includes(e.code)) throw e
        continue
      }
      for (const entry of entries) {
        const entryPath = path.join(dir, entry)
        let stat
        let real
        try {
          stat = await fsp.stat(entryPath)
          if (stat.isDirectory()) real = await fsp.realpath(entryPath)
        } catch (e) {
          if (e.code !== 'ENOENT' && e.code !== 'ELOOP') throw e
          continue
        }
        if (stat.isDirectory()) {
          if (seen.has(real)) continue
          seen.add(real)
          dirs.push(entryPath) // recursion
          continue
        }
        if (!stat.isFile()) continue

        const type = opts.type ?? types.type_of(entry)
        if (!is_loadable(type, entryPath, opts)) continue

        contents.push({
          path: entryPath,
          data: this.load_config(entryPath, type, opts),
        })
      }
    }

    if (opts.watchCb) watch.dir(this, name, { recursive: true })
    return contents
  }

  // the files a missing `name` is read from instead, in order of preference:
  //   *.h?json -> *.yaml    (yaml is friendlier to hand-write)
  //   <name>   -> <name>.js (lets a .js module supply config, e.g. from
  //                          process.env -- issue #39; needs HARAKA_JS_CONFIG=1)
  fallbacks(name) {
    if (/\.h?json$/.test(name)) return [name.replace(/\.h?json$/, '.yaml')]
    if (!/\.js$/.test(name) && process.env.HARAKA_JS_CONFIG) return [`${name}.js`]
    return []
  }

  // Returns { name, type }; `missing` is true when nothing exists. Used by
  // both load_config() and last_load_error() so their cache keys never drift
  _resolve_missing(name, type) {
    if (fs.existsSync(name)) return { name, type, missing: false }
    for (const alt of this.fallbacks(name)) {
      if (fs.existsSync(alt)) return { name: alt, type: types.type_of(alt), missing: false }
    }
    return { name, type, missing: true }
  }

  load_config(name, type, options) {
    let result

    if (!type) type = types.type_of(name)

    // Key the cache/errors by the *requested* name+options, not the
    // post-fallback file. read_config(), last_load_error(), and the file
    // watcher all use the requested name, so they must agree on the slot.
    const cache_key = this.get_cache_key(name, type, options)

    const resolved = this._resolve_missing(name, type)
    // recorded even while absent, so the watcher notices a fallback appearing
    const slot = this._read_args[name]
    if (slot) slot.fallbacks = this.fallbacks(name)
    const cfrType = types.reader_for(resolved.type)
    if (resolved.missing) return cfrType.empty(options, resolved.type)
    name = resolved.name
    type = resolved.type

    try {
      switch (type) {
        case 'ini':
          result = cfrType.load(name, options)
          break
        case 'hjson':
        case 'json':
        case 'yaml':
          result = cfrType.load(name, type)
          this.process_file_overrides(name, type, options, result, cache_key)
          break
        default:
          result = cfrType.load(name, type, options)
      }
      this._config_cache[cache_key] = result
      delete this._load_errors[cache_key]
    } catch (err) {
      // Record the failure so reload paths can tell a successful reload
      // apart from a fall-back to the previously cached value, instead of
      // silently pretending the new config was applied.
      console.error(err.message)
      this._load_errors[cache_key] = err
      if (this._config_cache[cache_key]) {
        return this._config_cache[cache_key]
      }
      return cfrType.empty(options, type)
    }
    return result
  }

  // The error from the most recent failed load of this config, or
  // undefined if the last load succeeded.
  last_load_error(name, type, options) {
    // Same slot as load_config: keyed by the requested name+options.
    return this._load_errors[this.get_cache_key(name, type, options)]
  }

  drop_file_overrides(previous) {
    if (typeof previous !== 'object' || previous === null) return
    for (const key of Object.keys(previous)) {
      if (!key.startsWith('!')) continue
      const target = path.join(this.config_path, key.slice(1))
      delete this._config_cache[target]
      delete this._overrides[target]
    }
  }

  process_file_overrides(name, type, options, result, cache_key) {
    // We might be re-loading this file:
    //     * build a list of cached overrides
    //     * remove them and add them back
    const cp = this.config_path
    if (!cache_key) cache_key = this.get_cache_key(name, type, options)

    this.drop_file_overrides(this._config_cache[cache_key])

    // Allow JSON files to create or overwrite other config file data
    // by prefixing the outer variable name with ! e.g. !smtp.ini
    for (const key in result) {
      if (key.substr(0, 1) !== '!') continue
      const fn = key.substr(1)
      // Overwrite the config cache for this filename
      console.log(`Overriding file ${fn} with config from ${name}`)
      const cache_key = path.join(cp, fn)
      this._overrides[cache_key] = true
      this._config_cache[cache_key] = result[key]
    }
  }
}

export default new Reader()
