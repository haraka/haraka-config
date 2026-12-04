import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)

// Resolve to an absolute module id. Callers may pass a path relative to
// cwd; bare require() would otherwise resolve it relative to this file.
function module_id(name) {
  return require.resolve(path.resolve(name))
}

// require() caches modules, so without busting the cache an edited .js
// config (or a changed process.env it reads) would never be picked up by
// the file watcher. Bust it so .js hot-reloads like every other format.
function fresh_require(name) {
  const id = module_id(name)
  delete require.cache[id]
  return require(id)
}

export const load = (name) => {
  const mod = fresh_require(name)
  // require() of an ES module returns its namespace: the wrong shape, and
  // cached where the reload above can't clear it
  if (Object.prototype.toString.call(mod) === '[object Module]') {
    throw new Error(`${name} is an ES module; a .js config must be CommonJS (module.exports), or named .cjs`)
  }
  return mod
}

export const empty = () => {
  return {}
}
