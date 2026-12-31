import assert from 'node:assert/strict'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { createConfigLoader, schema } from '@haraka/config/schema'
import { recordingLog, tmpDir, writeTree } from './support/helpers.js'

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

const shape = {
  routes: 'map<ip>',
  limits: { type: 'map<int>', min: 1, max: 1000, description: 'per domain' },
  ignored_ods: 'keys',
  '*': { max: 'int=10', relay: 'bool=false' },
}

const validate = (s, input) => schema(s)['~standard'].validate(input)
const value = (s, input) => {
  const r = validate(s, input)
  if (r.issues) assert.fail(JSON.stringify(r.issues))
  return r.value
}
const issues = (s, input) => {
  const r = validate(s, input)
  assert.ok(r.issues, 'expected issues')
  return r.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
}
const plain = (v) => ({ ...v })
const loaderFor = (dir, env = {}) =>
  createConfigLoader({ kind: 'directory', dir, watch: false }, recordingLog(), { env })

const expected = {
  routes: { 'a@b.test': '10.0.0.1', 'c@d.test': '10.0.0.2', 'long@b.test': '10.0.0.3' },
  limits: { 'example.com': 100, 'example.net': 7 },
  ignored_ods: ['alpha', 'beta', 'gamma'],
  'example.com': { max: 5, relay: true },
  'example.net': { max: 10, relay: false },
}

describe('map, keys and wildcard sections', () => {
  for (const file of ['v3.ini', 'v3.json', 'v3.yaml']) {
    it(`read a v3-style ${file}`, async () => {
      const v = (await loaderFor(fixtures).load(file, schema(shape))).current().value
      assert.deepEqual(plain(v.routes), expected.routes)
      assert.deepEqual(plain(v.limits), expected.limits)
      assert.deepEqual(v.ignored_ods, expected.ignored_ods)
      assert.deepEqual(plain(v['example.com']), expected['example.com'])
      assert.deepEqual(plain(v['example.net']), expected['example.net'])
      assert.deepEqual(Object.keys(v).sort(), ['example.com', 'example.net', 'ignored_ods', 'limits', 'routes'])
      for (const frozen of [v, v.routes, v.limits, v.ignored_ods, v['example.com']]) assert.ok(Object.isFrozen(frozen))
      for (const bare of [v, v.routes, v.limits]) assert.equal(Object.getPrototypeOf(bare), null)
    })
  }

  it('a map takes a missing or empty section as an empty object', () => {
    for (const input of [{}, { routes: {}, limits: null, ignored_ods: [] }, undefined]) {
      const v = value(shape, input)
      assert.deepEqual([plain(v.routes), plain(v.limits), v.ignored_ods], [{}, {}, []])
      assert.equal(Object.getPrototypeOf(v.routes), null)
    }
  })

  it('a map reports a bad value at <section>.<key>', () => {
    const input = { routes: { a: '10.0.0.1', b: 'nope' }, limits: { 'example.com': 'x', other: 2000, low: 0 } }
    assert.deepEqual(issues(shape, input), [
      'routes.b: expected an IP address',
      'limits.example.com: expected an integer',
      'limits.other: must be at most 1000',
      'limits.low: must be at least 1',
    ])
  })

  it('a map value that is missing is required, and a section must be an object', () => {
    assert.deepEqual(issues({ r: 'map<string>' }, { r: { a: null, b: '', c: 'x' } }), ['r.a: required'])
    assert.deepEqual(issues({ r: 'map<string>' }, { r: 'x' }), ['r: expected a section'])
    assert.deepEqual(issues({ r: 'map<string>' }, { r: ['x'] }), ['r: expected a section'])
  })

  it('a map takes any scalar item type', () => {
    const v = value(
      { a: 'map<bool>', b: 'map<duration>', c: 'map<bytes>', d: 'map<email>', e: 'map<host>' },
      { a: { x: 'yes' }, b: { x: '5m' }, c: { x: '1KB' }, d: { x: 'a@b.test' }, e: { x: 'Mx.Test' } },
    )
    assert.deepEqual([v.a.x, v.b.x, v.c.x, v.d.x, v.e.x], [true, 300_000, 1024, 'a@b.test', 'mx.test'])
  })

  it('keys take an array of strings or the keys of an object, in order, once each', () => {
    const s = { k: 'keys' }
    assert.deepEqual(value(s, { k: ['b', 'a', 'b'] }).k, ['b', 'a'])
    assert.deepEqual(value(s, { k: { b: 1, a: undefined, c: null } }).k, ['b', 'a', 'c'])
    assert.deepEqual(issues(s, { k: ['a', 2] }), ['k.1: expected a string'])
    assert.deepEqual(issues(s, { k: 'a' }), ['k: expected a list of keys'])
  })

  it('unsafe keys and section names are rejected', () => {
    const unsafe = JSON.parse(
      '{"routes":{"__proto__":"10.0.0.1"},"limits":{"constructor":1},"ignored_ods":["prototype"],"__proto__":{"max":1}}',
    )
    assert.deepEqual(issues(shape, unsafe), [
      'routes.__proto__: unsafe key',
      'limits.constructor: unsafe key',
      'ignored_ods.0: unsafe key',
      '__proto__: unsafe key',
    ])
  })

  it('the ini parser rejects an unsafe key before a map sees it', async () => {
    const dir = tmpDir('map')
    writeTree(dir, { 'u.ini': '[routes]\n__proto__ = 10.0.0.1\n', 's.ini': '[constructor]\nmax = 1\n' })
    for (const file of ['u.ini', 's.ini']) {
      await assert.rejects(loaderFor(dir).load(file, schema(shape)), { code: 'CONFIG_PARSE' })
    }
  })

  it('a wildcard section reports at <section>.<field>', () => {
    assert.deepEqual(issues(shape, { 'a.test': { max: 'x' }, 'b.test': 'y', 'c.test': { relay: 'maybe' } }), [
      'a.test.max: expected an integer',
      'b.test: expected a section',
      'c.test.relay: expected true/false, yes/no, on/off or 1/0',
    ])
  })

  it('a declared section wins over the wildcard; an empty main is not a wildcard section', () => {
    const s = { main: { port: 'int=25' }, '*': { max: 'int' } }
    const v = value(s, { main: { port: '26' }, 'a.test': { max: '1' } })
    assert.deepEqual([v.main.port, plain(v['a.test'])], [26, { max: 1 }])
    assert.deepEqual(Object.keys(value(s, { main: {} })), ['main'])
    assert.deepEqual(Object.keys(value({ '*': { max: 'int' } }, { main: {} })), [])
    assert.deepEqual(issues({ '*': { max: 'int' } }, { main: { other: 1 } }), ['main.max: required'])
  })

  it('a wildcard can nest, and its sections can be maps or keys', () => {
    const v = value(
      { domains: { '*': 'keys' }, users: { '*': 'map<int>' } },
      { domains: { 'a.test': ['x'], 'b.test': { y: null } }, users: { 'a.test': { bob: '3' } } },
    )
    assert.deepEqual(plain(v.domains), { 'a.test': ['x'], 'b.test': ['y'] })
    assert.equal(v.users['a.test'].bob, 3)
  })

  it('malformed declarations throw CONFIG_SCHEMA', () => {
    const rejected = {
      'map<nope>': { r: 'map<nope>' },
      'a map of lists': { r: 'map<list>' },
      'a map default': { r: 'map<int>=1' },
      'an optional map': { r: 'map<int>?' },
      'keys default': { r: 'keys=a' },
      'object form default': { r: { type: 'map<int>', default: {} } },
      'map env': { r: { type: 'map<int>', env: 'X' } },
      'keys env': { r: { type: 'keys', env: 'X' } },
      'keys restart': { r: { type: 'keys', restart: true } },
      'a wildcard field': { '*': 'int' },
      'a wildcard field object': { '*': { type: 'int' } },
      'env in a wildcard': { '*': { a: { type: 'int', env: 'X' } } },
      'restart in a wildcard': { s: { '*': { a: { type: 'int', restart: true } } } },
    }
    for (const [name, s] of Object.entries(rejected)) {
      assert.throws(() => schema(s), { code: 'CONFIG_SCHEMA' }, name)
    }
    assert.throws(() => schema({ s: { r: 'map<nope>' } }), /s\.r: /)
  })

  it('secrets lists a map of secrets by section', () => {
    assert.deepEqual(schema({ keys: 'map<secret>', n: 'map<int>' }).secrets, [['keys']])
  })

  it('toJSONSchema describes the three forms', () => {
    const js = schema({ main: { port: 'int=25' }, ...shape }).toJSONSchema()
    assert.deepEqual(js.properties?.routes, { type: 'object', additionalProperties: { type: 'string' } })
    assert.deepEqual(js.properties?.limits, {
      type: 'object',
      additionalProperties: { type: 'integer', minimum: 1, maximum: 1000 },
      description: 'per domain',
    })
    assert.deepEqual(js.properties?.ignored_ods, { type: ['array', 'object'], items: { type: 'string' } })
    assert.deepEqual(js.additionalProperties, {
      type: 'object',
      properties: { max: { type: 'integer', default: 10 }, relay: { type: 'boolean', default: false } },
      additionalProperties: true,
    })
    assert.equal(js.required, undefined)
    assert.deepEqual(schema({ a: 'map<secret>' }).toJSONSchema().properties?.a, {
      type: 'object',
      additionalProperties: { type: 'string' },
      writeOnly: true,
    })
    assert.equal(schema({ a: 'keys' }).toJSONSchema().additionalProperties, true)
    assert.deepEqual(schema({ '*': { n: 'int' } }).toJSONSchema().additionalProperties?.required, ['n'])
  })

  it('env overrides skip the three forms and still reach declared fields', async () => {
    const dir = tmpDir('map')
    writeTree(dir, { 'v3.ini': '[routes]\na@b.test = 10.0.0.1\n[main]\nport = 25\n[a.test]\nmax = 3\n' })
    const s = schema({ main: { port: 'int=25' }, routes: 'map<ip>', ignored_ods: 'keys', '*': { max: 'int=10' } })
    const env = {
      HARAKA_V3__MAIN__PORT: '26',
      HARAKA_V3__ROUTES: 'x',
      HARAKA_V3__IGNORED_ODS: 'x',
      HARAKA_V3__A_TEST__MAX: '9',
    }
    const v = (await loaderFor(dir, env).load('v3.ini', s)).current().value
    assert.deepEqual([v.main.port, plain(v.routes), v['a.test'].max], [26, { 'a@b.test': '10.0.0.1' }, 3])
  })

  it('resolves refs in a wildcard section named like an overridden field', async () => {
    const dir = tmpDir('map')
    writeTree(dir, { 'r.ini': '[main]\nport=${env:MISSING}\n[main.port]\nmax=${env:LIMIT}\n' })
    const s = schema({ main: { port: 'int=25' }, '*': { max: 'int=10' } })
    const loader = loaderFor(dir, { HARAKA_R__MAIN__PORT: '26', LIMIT: '9' })
    const snap = (await loader.load('r.ini', s)).current()
    assert.equal(snap.value.main.port, 26)
    assert.equal(snap.value['main.port'].max, 9)
    assert.equal(snap.sources.get('main.port'), 'env')
    assert.equal(snap.sources.get('main.port.max'), 'file')
    assert.deepEqual(
      snap.refs.map((ref) => ref.target),
      ['LIMIT'],
    )
    await loader.close()
  })

  it('a reload that adds a key to a map swaps and reports the key', async () => {
    const dir = tmpDir('map')
    writeTree(dir, { 'r.ini': '[routes]\na@b.test = 10.0.0.1\n[ignored_ods]\nx\n' })
    const loader = loaderFor(dir)
    const h = await loader.load('r.ini', schema({ routes: 'map<ip>', ignored_ods: 'keys', '*': { max: 'int=1' } }))
    const first = h.current()
    writeTree(dir, {
      'r.ini': '[routes]\na@b.test = 10.0.0.1\nc@d.test = 10.0.0.2\n[ignored_ods]\nx\ny\n[z.test]\nmax=2\n',
    })
    const [r] = await loader.reload('r.ini')
    assert.equal(r?.status, 'swapped')
    assert.deepEqual(r.changed, ['routes.c@d.test', 'ignored_ods', 'z.test'])
    assert.deepEqual(plain(h.current().value.routes), { 'a@b.test': '10.0.0.1', 'c@d.test': '10.0.0.2' })
    assert.deepEqual(plain(first.value.routes), { 'a@b.test': '10.0.0.1' })
    assert.deepEqual(first.value.ignored_ods, ['x'])
    assert.equal((await loader.reload('r.ini'))[0]?.status, 'unchanged')
    writeTree(dir, { 'r.ini': '[routes]\na@b.test = nope\n' })
    assert.equal((await loader.reload('r.ini'))[0]?.status, 'kept-old')
  })

  it('a section named like a restart field is not that field', async () => {
    const dir = tmpDir('map')
    writeTree(dir, { 'r.ini': '[main]\nport = 25\n' })
    const loader = loaderFor(dir)
    const s = schema({ main: { port: { type: 'int', default: 25, restart: true } }, '*': { max: 'int=10' } })
    const h = await loader.load('r.ini', s)
    writeTree(dir, { 'r.ini': '[main]\nport = 25\n[main.port]\nmax = 1\n' })
    const [r] = await loader.reload('r.ini')
    assert.equal(r?.status, 'swapped')
    assert.deepEqual(plain(h.current().value['main.port']), { max: 1 })
    writeTree(dir, { 'r.ini': '[main]\nport = 26\n[main.port]\nmax = 1\n' })
    assert.equal((await loader.reload('r.ini'))[0]?.status, 'restart-required')
  })

  it('a reload that holds back a restart field keeps maps bare of a prototype', async () => {
    const dir = tmpDir('map')
    writeTree(dir, { 'r.ini': '[main]\nnodes = 1\n[routes]\na = 1\n' })
    const loader = loaderFor(dir)
    const s = schema({ main: { nodes: { type: 'int', default: 1, restart: true } }, routes: 'map<int>' })
    const h = await loader.load('r.ini', s)
    writeTree(dir, { 'r.ini': '[main]\nnodes = 8\n[routes]\na = 1\nb = 2\n' })
    assert.equal((await loader.reload('r.ini'))[0]?.status, 'swapped')
    const v = h.current().value
    assert.deepEqual([v.main.nodes, plain(v.routes)], [1, { a: 1, b: 2 }])
    assert.equal(Object.getPrototypeOf(v.routes), null)
    assert.ok(Object.isFrozen(v.routes))
  })
})
