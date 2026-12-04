import fs from 'node:fs'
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

// Node loads a .js file as ESM when the nearest package.json says so; the
// search stops at node_modules, as Node's does
function in_esm_scope(file) {
  if (path.extname(file) !== '.js') return false
  for (let dir = path.dirname(file); path.basename(dir) !== 'node_modules'; dir = path.dirname(dir)) {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).type === 'module'
    } catch (err) {
      if (err.code !== 'ENOENT') return false
    }
    if (path.dirname(dir) === dir) return false
  }
  return false
}

// require() caches an ES module where the reload above can't clear it, and
// returns its namespace unless it exports 'module.exports'
const esm_error = (name) =>
  new Error(`${name} is an ES module; a .js config must be CommonJS (module.exports), or named .cjs`)

export const load = (name) => {
  if (in_esm_scope(module_id(name))) throw esm_error(name)
  const mod = fresh_require(name)
  // a typeless .js file with ESM syntax
  if (Object.prototype.toString.call(mod) === '[object Module]') throw esm_error(name)
  return mod
}

export const empty = () => {
  return {}
}
