import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { describe, it } from 'node:test'

const root = new URL('../../', import.meta.url).href
const loaded = []
registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith(root)) loaded.push(url.slice(root.length))
    return nextLoad(url, context)
  },
})

describe('@haraka/config/schema entry', () => {
  it('loads without the config singleton or its watcher', async () => {
    const api = await import('@haraka/config/schema')
    assert.equal(typeof api.schema, 'function')
    assert.equal(typeof api.createConfigLoader, 'function')
    assert.ok(loaded.includes('schema.js'), loaded.join())
    for (const file of ['index.js', 'lib/reader.js', 'lib/watch.js']) assert.ok(!loaded.includes(file), file)
  })
})
