import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import * as binary_reader from '../../lib/readers/binary.js'

beforeEach(function () {
  this.bin = binary_reader
})

describe('binary', function () {
  it('module is required', function () {
    assert.ok(this.bin)
  })

  it('has a load function', function () {
    assert.ok(typeof this.bin.load === 'function')
  })

  it('loads the test binary file', function () {
    const testBin = path.join('test', 'config', 'test.binary')
    const result = this.bin.load(testBin)
    assert.ok(Buffer.isBuffer(result))
    assert.equal(result.length, 120)
    assert.deepEqual(result, fs.readFileSync(testBin))
  })
})
