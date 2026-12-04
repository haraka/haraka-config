import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { describe, it } from 'node:test'

const require = createRequire(import.meta.url)

describe('package entry', () => {
  it('import() exposes the singleton and the class', async () => {
    const { default: config, Config } = await import('@haraka/config')
    assert.ok(config instanceof Config)
    assert.equal(typeof config.get, 'function')
  })

  it('require() returns the same singleton', async () => {
    const { default: config } = await import('@haraka/config')
    assert.equal(require('@haraka/config'), config)
  })

  it('rejects deep imports', async () => {
    await assert.rejects(import('@haraka/config/lib/reader.js'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
    assert.throws(() => require('@haraka/config/lib/reader.js'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
  })
})
