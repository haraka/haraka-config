import fs from 'node:fs'
import path from 'node:path'

import { ConfigError } from './error.js'
import { formatOf, parse } from './formats.js'
import {
  changedPaths,
  cloneTree,
  cycleAt,
  deepFreeze,
  fieldsOf,
  getPath,
  leavesOf,
  merge,
  resolveRefs,
  setPath,
  sourcesOf,
} from './resolve.js'

/**
 * @import { ConfigLoader, ConfigLogger, ConfigSourceSpec, LoaderSeams, WatchDir } from './types.js'
 */

/**
 * The default WatchDir. Only "something in this directory changed" is used:
 * fs.watch event names are unreliable (macOS FSEvents may give none, coalesce
 * several, or name an editor's temp file; a k8s ConfigMap update renames
 * `..data`), so the loader re-reads every file it holds from that directory.
 * @type {WatchDir}
 */
export const fsWatchDir = (dir, onEvent, onError) => {
  const watcher = fs.watch(dir, onEvent)
  watcher.on('error', onError)
  return watcher
}

const ARM_SETTLE_MS = 1000

class Handle {
  constructor(snapshot) {
    this.snapshot = snapshot
    this.subscribers = new Set()
  }

  current() {
    return this.snapshot
  }

  subscribe(onSwap) {
    this.subscribers.add(onSwap)
    return () => this.subscribers.delete(onSwap)
  }
}

const issuePath = (issue) => (issue.path ?? []).map((p) => String(typeof p === 'object' ? p.key : p))

// A load reads the file (the install's config dir over the plugin's own
// defaults), resolves refs, applies HARAKA_* env overrides, validates and
// freezes the result into a snapshot. Only reload touches the disk.
class Loader {
  #source
  #log
  #env
  #now
  #loaded = new Map() // file -> [{ file, schema, opts, handle, queue }]
  #raw = new Map()
  #watchDir
  #watchers = new Map()
  #timers = new Map() // one pending reload per watched directory
  #refDirs = new Map() // dir of a ${file:} target -> config files that read it
  #refPaths = new Map() // dir -> ${file:} targets in it, for the poll
  #stats = new Map() // held path -> `mtime:size:inode` at the last poll, or `missing`
  #poll
  #closed = false

  constructor(source, log, seams) {
    this.#source = source
    this.#log = log.child({ scope: 'config', origin: 'config' })
    this.#env = seams.env ?? process.env
    this.#now = seams.now ?? Date.now
    this.#watchDir = seams.watch ?? fsWatchDir
    if (source.kind === 'directory' && source.watch) {
      this.#watch(path.resolve(source.dir))
      const pollMs = source.pollMs ?? 10_000
      if (pollMs > 0) this.#schedulePoll(pollMs)
    }
  }

  #read(file, format, opts) {
    const source = this.#source
    if (source.kind === 'objects') {
      const value = source.objects[file.replace(/\.[^.]+$/, '')]
      return { value, issues: [], found: value !== undefined }
    }
    const issues = []
    let value
    let found = false
    for (const dir of [opts.defaultsDir, source.dir]) {
      if (dir === undefined) continue
      let bytes
      try {
        bytes = fs.readFileSync(path.join(dir, file))
      } catch (err) {
        if (err.code === 'ENOENT') continue
        found = true
        issues.push({ file, path: [], message: `cannot read ${path.join(dir, file)}: ${err.message}` })
        continue
      }
      found = true
      const parsed = parse(file, format, bytes)
      issues.push(...parsed.issues)
      // config.get() keeps a cycle; every walk of a schema load would overflow on one
      const cycle = cycleAt(parsed.value)
      if (cycle) issues.push({ file, path: cycle, message: 'a yaml alias contains itself' })
      else value = merge(value, parsed.value)
    }
    return { value, issues, found }
  }

  async #build(file, schema, opts) {
    const read = this.#read(file, opts.format ?? formatOf(file), opts)
    if (!read.found && opts.optional === false) {
      return { ok: false, code: 'CONFIG_NOT_FOUND', issues: [{ file, path: [], message: 'file not found' }] }
    }
    if (read.issues.length) return { ok: false, code: 'CONFIG_PARSE', issues: read.issues }
    const overrides = this.#envOverrides(file, schema, read.value)
    const envPaths = new Set(overrides.map((o) => o.path.join('.')))
    const refs = []
    const refIssues = []
    const given = resolveRefs(read.value, {
      file,
      env: this.#env,
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      refs,
      issues: refIssues,
      skip: new Set(overrides.map((o) => JSON.stringify(o.path))),
    })
    if (refIssues.length) return { ok: false, code: 'CONFIG_REF_UNRESOLVED', issues: refIssues }
    const withEnv = overrides.length ? merge({}, given) : given
    for (const o of overrides) setPath(withEnv, o.path, o.value)
    let result
    try {
      result = await schema['~standard'].validate(withEnv)
    } catch (err) {
      return { ok: false, code: 'CONFIG_INVALID', issues: [{ file, path: [], message: err.message }] }
    }
    if (result.issues) {
      return {
        ok: false,
        code: 'CONFIG_INVALID',
        issues: result.issues.map((i) => ({ file, path: issuePath(i), message: i.message })),
      }
    }
    const value = deepFreeze(result.value)
    const origin = this.#source.kind === 'objects' ? 'object' : 'file'
    return { ok: true, value, sources: sourcesOf(value, given, envPaths, origin), refs }
  }

  #envOverrides(file, schema, value) {
    if (this.#source.kind === 'objects' && !this.#source.env) return []
    const fields = schema.shape === undefined ? leavesOf(file, value) : fieldsOf(file, schema.shape)
    return fields.filter((f) => this.#env[f.env] !== undefined).map((f) => ({ path: f.path, value: this.#env[f.env] }))
  }

  #snapshot(file, built, version) {
    return Object.freeze({
      name: file,
      value: built.value,
      version,
      loadedAt: this.#now(),
      sources: built.sources,
      refs: deepFreeze(built.refs),
    })
  }

  async load(file, schema, opts = {}) {
    const built = await this.#build(file, schema, opts)
    if (!built.ok)
      throw new ConfigError(built.code, `${file}: ${built.issues.map((i) => i.message).join('; ')}`, built.issues)
    const handle = new Handle(this.#snapshot(file, built, 1))
    const list = this.#loaded.get(file) ?? []
    list.push({ file, schema, opts, handle, queue: Promise.resolve(), refs: built.refs })
    this.#loaded.set(file, list)
    this.#syncRefs()
    return handle
  }

  async raw(file, format) {
    const key = `${format}:${file}`
    if (this.#raw.has(key)) return this.#raw.get(key)
    const read = this.#read(file, format, {})
    if (read.issues.length) {
      throw new ConfigError('CONFIG_PARSE', `${file}: ${read.issues.map((i) => i.message).join('; ')}`, read.issues)
    }
    this.#raw.set(key, read.value)
    return read.value
  }

  async reload(file) {
    for (const key of [...this.#raw.keys()]) if (file === undefined || key.endsWith(`:${file}`)) this.#raw.delete(key)
    const targets = file === undefined ? [...this.#loaded.values()].flat() : (this.#loaded.get(file) ?? [])
    const out = []
    for (const loaded of targets) out.push(await this.#reloadOne(loaded))
    return out
  }

  // Reloads of one handle run one after another, so an older read never swaps in after a newer one.
  #reloadOne(loaded) {
    const run = loaded.queue.then(() => this.#rebuild(loaded))
    loaded.queue = run
    return run
  }

  async #rebuild(loaded) {
    const { file, schema, opts, handle } = loaded
    const prev = handle.snapshot
    const built = await this.#build(file, schema, opts)
    if (!built.ok) {
      for (const issue of built.issues) {
        this.#log.error(
          `${file}: ${[issue.path.join('.'), issue.message].filter(Boolean).join(': ')}; keeping the old config`,
        )
      }
      return { status: 'kept-old', snapshot: prev, issues: built.issues }
    }
    loaded.refs = built.refs
    this.#syncRefs()
    const changed = changedPaths(prev.value, built.value)
    if (changed.length === 0) return { status: 'unchanged', snapshot: prev }
    const restart = new Set(
      schema.shape === undefined
        ? []
        : fieldsOf(file, schema.shape)
            .filter((f) => f.restart)
            .map((f) => JSON.stringify(f.path)),
    )
    const dotted = (paths) => paths.map((p) => p.join('.'))
    const needRestart = changed.filter((p) => restart.has(JSON.stringify(p)))
    if (needRestart.length) this.#log.warn(`${file}: ${dotted(needRestart).join(', ')} change on restart`)
    if (needRestart.length === changed.length)
      return { status: 'restart-required', snapshot: prev, fields: dotted(needRestart) }
    let value = built.value
    if (needRestart.length) {
      value = cloneTree(value)
      for (const p of needRestart) setPath(value, p, getPath(prev.value, p))
      deepFreeze(value)
    }
    const next = this.#snapshot(file, { ...built, value }, prev.version + 1)
    handle.snapshot = next
    for (const fn of handle.subscribers) {
      try {
        fn(next, prev)
      } catch (err) {
        this.#log.error(`${file}: subscriber failed: ${err.message}`)
      }
    }
    const applied = dotted(changed.filter((p) => !needRestart.includes(p)))
    this.#log.info(`${file}: reloaded (${applied.join(', ')})`)
    return { status: 'swapped', snapshot: next, changed: applied }
  }

  #watch(dir) {
    if (this.#closed || this.#watchers.has(dir)) return false
    // FSEvents starts delivering a moment after fs.watch returns, and drops
    // what happens in between: look again once the stream is surely live.
    this.#later(() => {
      this.#signatures(dir)
      this.#changed(dir)
    }, ARM_SETTLE_MS)
    try {
      const onError = (err) => {
        this.#log.warn(`watch on ${dir} failed: ${err.message}; changes there need a reload`)
        this.#watchers.get(dir)?.close()
        this.#watchers.delete(dir)
      }
      this.#watchers.set(
        dir,
        this.#watchDir(dir, () => this.#changed(dir), onError),
      )
      return true
    } catch (err) {
      this.#log.warn(`cannot watch ${dir}: ${err.message}`)
      return false
    }
  }

  // Watches the directory of each ${file:} target read by the last good build of a held config; closes the rest.
  #syncRefs() {
    if (this.#source.kind !== 'directory' || !this.#source.watch) return
    const owners = new Map()
    const targets = new Map()
    for (const { file, refs } of [...this.#loaded.values()].flat()) {
      for (const ref of refs) {
        if (!ref.watched) continue
        const target = path.resolve(ref.target)
        const dir = path.dirname(target)
        owners.set(dir, (owners.get(dir) ?? new Set()).add(file))
        targets.set(dir, (targets.get(dir) ?? new Set()).add(target))
      }
    }
    const sourceDir = path.resolve(this.#source.dir)
    for (const [dir, watcher] of this.#watchers) {
      if (dir === sourceDir || owners.has(dir)) continue
      watcher.close()
      this.#watchers.delete(dir)
      for (const p of this.#refPaths.get(dir)) this.#stats.delete(p)
    }
    this.#refDirs = owners
    this.#refPaths = targets
    // a target was read before its watch existed; check once for a change in between
    for (const dir of owners.keys()) if (this.#watch(dir)) this.#changed(dir)
  }

  // config files of the source dir, and config files with a ${file:} target in dir
  #filesIn(dir) {
    const files = new Set(this.#refDirs.get(dir))
    if (dir === path.resolve(this.#source.dir)) {
      for (const file of this.#loaded.keys()) files.add(file)
      for (const key of this.#raw.keys()) files.add(key.slice(key.indexOf(':') + 1))
    }
    return files
  }

  // One re-read per directory per debounce window: editors and FSEvents deliver a change as several events.
  #changed(dir) {
    if (this.#closed) return
    clearTimeout(this.#timers.get(dir))
    this.#timers.set(
      dir,
      setTimeout(() => {
        this.#timers.delete(dir)
        for (const file of this.#filesIn(dir)) void this.reload(file)
      }, this.#source.debounceMs ?? 50),
    )
  }

  // a timer that never keeps the process alive and dies with the loader
  #later(fn, ms) {
    const timer = setTimeout(() => {
      if (!this.#closed) fn()
    }, ms)
    timer.unref()
    return timer
  }

  #schedulePoll(ms) {
    this.#poll = this.#later(() => {
      for (const dir of this.#watchers.keys()) if (this.#signatures(dir)) this.#changed(dir)
      this.#schedulePoll(ms)
    }, ms)
  }

  // Stats every path held from dir; true when any differs from the last look or is new.
  #signatures(dir) {
    const paths = new Set(this.#refPaths.get(dir))
    if (dir === path.resolve(this.#source.dir)) for (const file of this.#filesIn(dir)) paths.add(path.join(dir, file))
    let changed = false
    for (const p of paths) {
      let sig = 'missing'
      try {
        const st = fs.statSync(p)
        sig = `${st.mtimeMs}:${st.size}:${st.ino}`
      } catch {
        // stays 'missing'
      }
      if (this.#stats.get(p) !== sig) changed = true
      this.#stats.set(p, sig)
    }
    return changed
  }

  async close() {
    this.#closed = true
    clearTimeout(this.#poll)
    for (const w of this.#watchers.values()) w.close()
    this.#watchers.clear()
    for (const t of this.#timers.values()) clearTimeout(t)
    this.#timers.clear()
  }
}

/**
 * A loader over a config directory (optionally watched) or, in library mode,
 * plain objects. Precedence for every key: env > file > schema default.
 * @param {ConfigSourceSpec} source
 * @param {ConfigLogger} log
 * @param {LoaderSeams} [seams]
 * @returns {ConfigLoader}
 */
export function createConfigLoader(source, log, seams = {}) {
  return new Loader(source, log, seams)
}
