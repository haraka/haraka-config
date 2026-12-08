import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { ConfigError, preprocess, schema, v3True } from '@haraka/config/schema'

const validate = (shape, input) => schema(shape)['~standard'].validate(input)
const value = (shape, input) => {
  const r = validate(shape, input)
  assert.equal(r instanceof Promise, false)
  if ('issues' in r && r.issues) assert.fail(JSON.stringify(r.issues))
  return r.value
}
const issues = (shape, input) => {
  const r = validate(shape, input)
  assert.ok(r.issues, 'expected issues')
  return r.issues.map((i) => `${(i.path ?? []).join('.')}: ${i.message}`)
}
const one = (type, raw) => value({ v: type }, { v: raw }).v
const bad = (type, raw) => issues({ v: type }, { v: raw })[0]

describe('schema() validation', () => {
  it('is a Standard Schema from vendor haraka', () => {
    const s = schema({ a: 'string' })
    assert.equal(s['~standard'].version, 1)
    assert.equal(s['~standard'].vendor, 'haraka')
  })

  it('coerces ini strings and keeps native json values', () => {
    assert.equal(one('string', 'x'), 'x')
    assert.equal(one('secret', 's3cret'), 's3cret')
    assert.equal(one('int', '42'), 42)
    assert.equal(one('int', -7), -7)
    assert.equal(one('number', '1.5'), 1.5)
    assert.equal(one('number', 2), 2)
    for (const t of ['true', 'YES', 'on', '1']) assert.equal(one('bool', t), true)
    for (const f of ['false', 'no', 'Off', '0']) assert.equal(one('bool', f), false)
    assert.equal(one('bool', false), false)
  })

  it('reads durations as milliseconds and bare numbers as seconds', () => {
    assert.equal(one('duration', '250ms'), 250)
    assert.equal(one('duration', '30s'), 30_000)
    assert.equal(one('duration', '5m'), 300_000)
    assert.equal(one('duration', '2h'), 7_200_000)
    assert.equal(one('duration', '90d'), 7_776_000_000)
    assert.equal(one('duration', '10'), 10_000)
    assert.equal(one('duration', 1.5), 1500)
  })

  it('reads sizes with binary multiples', () => {
    assert.equal(one('bytes', '512'), 512)
    assert.equal(one('bytes', '64KB'), 65_536)
    assert.equal(one('bytes', '512k'), 524_288)
    assert.equal(one('bytes', '25MB'), 26_214_400)
    assert.equal(one('bytes', '1GiB'), 1_073_741_824)
    assert.equal(one('bytes', '1.5KB'), 1536)
    assert.equal(one('bytes', 2048), 2048)
  })

  it('checks network and text formats', () => {
    assert.equal(one('ip', '192.0.2.1'), '192.0.2.1')
    assert.equal(one('ip', '2001:db8::1'), '2001:db8::1')
    assert.equal(one('cidr', '192.0.2.0/24'), '192.0.2.0/24')
    assert.equal(one('cidr', '2001:db8::/32'), '2001:db8::/32')
    assert.equal(one('cidr', '192.0.2.7'), '192.0.2.7')
    assert.equal(one('host', 'MX.Example.com.'), 'mx.example.com.')
    assert.equal(one('email', 'a@example.com'), 'a@example.com')
    assert.equal(one('email', '"a b"@example.com'), '"a b"@example.com')
    assert.equal(one('url', 'https://example.com/x'), 'https://example.com/x')
    assert.equal(one('path', '/var/spool'), '/var/spool')
    assert.equal(one('enum:a|b', 'b'), 'b')
  })

  it('splits lists and coerces each item', () => {
    assert.deepEqual(one('list', 'a, b c,,d'), ['a', 'b', 'c', 'd'])
    assert.deepEqual(one('list', ['x', 'y']), ['x', 'y'])
    assert.deepEqual(one('list<int>', '1,2'), [1, 2])
    assert.deepEqual(one('list', ''), [])
  })

  it('reports every bad value with its path', () => {
    assert.equal(bad('int', '1.5'), 'v: expected an integer')
    assert.equal(bad('number', ''), 'v: expected a number')
    assert.equal(bad('number', 'x'), 'v: expected a number')
    assert.equal(bad('bool', 'maybe'), 'v: expected true/false, yes/no, on/off or 1/0')
    assert.equal(bad('duration', '5 weeks'), 'v: expected a duration such as 30s, 5m or 250ms')
    assert.equal(bad('duration', -1), 'v: expected a non-negative duration')
    assert.equal(bad('duration', true), 'v: expected a duration such as 30s, 5m or 250ms')
    assert.equal(bad('duration', '0.0005s'), 'v: must be a whole number of units')
    assert.equal(bad('bytes', 'lots'), 'v: expected a size such as 512, 64KB or 25MB')
    assert.equal(bad('bytes', -1), 'v: expected a non-negative size')
    assert.equal(bad('bytes', true), 'v: expected a size such as 512, 64KB or 25MB')
    assert.equal(bad('bytes', '1.3'), 'v: must be a whole number of units')
    assert.equal(bad('string', 5), 'v: expected a string')
    assert.equal(bad('ip', '300.1.1.1'), 'v: expected an IP address')
    assert.equal(bad('cidr', 'nope/8'), 'v: expected an address or CIDR prefix')
    assert.equal(bad('cidr', '192.0.2.0/33'), 'v: expected an address or CIDR prefix')
    assert.equal(bad('cidr', '2001:db8::/129'), 'v: expected an address or CIDR prefix')
    assert.equal(bad('cidr', '192.0.2.0/x'), 'v: expected an address or CIDR prefix')
    assert.equal(bad('cidr', '192.0.2.0/8/8'), 'v: expected an address or CIDR prefix')
    assert.equal(bad('host', '-bad-.example'), 'v: expected a host name')
    assert.equal(bad('host', '.'), 'v: expected a host name')
    assert.equal(bad('email', 'nobody'), 'v: expected an email address')
    for (const v of [
      '',
      'a@b..example',
      'a.@example.com',
      '<a@example.com>',
      'a@-b.example',
      'a@b@c.example',
      'postmaster',
    ])
      assert.equal(bad('email', v), 'v: expected an email address', v)
    assert.equal(bad('url', 'not a url'), 'v: expected a URL')
    assert.equal(bad('path', ''), 'v: expected a path')
    assert.equal(bad('enum:a|b', 'c'), 'v: expected one of a, b')
    assert.equal(bad('list', 5), 'v: expected a list')
    assert.equal(bad('list<int>', '1,x'), 'v: item 1: expected an integer')
  })

  it('fills defaults, nulls optional fields, and requires the rest', () => {
    const shape = {
      main: { port: 'int=25', name: 'string?', must: 'string', d: { type: 'duration', default: 5 } },
    }
    assert.deepEqual(value(shape, { main: { must: 'x' } }), { main: { port: 25, name: null, must: 'x', d: 5000 } })
    assert.deepEqual(issues(shape, {}), ['main.must: required'])
    assert.deepEqual(issues(shape, undefined), ['main.must: required'])
    assert.deepEqual(issues(shape, { main: { must: null } }), ['main.must: required'])
  })

  it('applies bounds of the object form', () => {
    const shape = { n: { type: 'int', min: 1, max: 10 } }
    assert.deepEqual(value(shape, { n: '5' }), { n: 5 })
    assert.deepEqual(issues(shape, { n: 0 }), ['n: must be at least 1'])
    assert.deepEqual(issues(shape, { n: 11 }), ['n: must be at most 10'])
    assert.deepEqual(value({ s: { type: 'string', min: 1 } }, { s: 'x' }), { s: 'x' })
    assert.deepEqual(value({ o: { type: 'int', optional: true } }, {}), { o: null })
  })

  it('rejects a non-object where a section belongs, and ignores unknown keys', () => {
    assert.deepEqual(issues({ main: { a: 'string=x' } }, { main: 'flat' }), ['main: expected a section'])
    assert.deepEqual(issues({ a: 'string=x' }, [1]), [': expected a section'])
    assert.deepEqual(value({ a: 'string=x' }, { a: 'y', extra: 1 }), { a: 'y' })
  })

  it('returns frozen values', () => {
    const v = value({ main: { l: 'list=a' } }, {})
    assert.ok(Object.isFrozen(v) && Object.isFrozen(v.main) && Object.isFrozen(v.main.l))
  })

  it('treats an object whose type is a field type as a field, not a section', () => {
    assert.deepEqual(value({ s: { type: { type: 'string' } } }, { s: { type: 'x' } }), { s: { type: 'x' } })
  })
})

describe('schema() definition errors', () => {
  it('throws CONFIG_SCHEMA for an unknown type or a bad default', () => {
    const unknown = () => schema({ main: { a: 'weird' } })
    assert.throws(
      unknown,
      (err) =>
        err instanceof ConfigError &&
        err.code === 'CONFIG_SCHEMA' &&
        /main\.a: unknown field type 'weird'/.test(err.message),
    )
    assert.throws(() => schema({ a: 'list<weird>' }), /unknown field type/)
    assert.throws(() => schema({ a: 'enum:' }), /unknown field type/)
    assert.throws(() => schema({ a: 'int=abc' }), /a: bad default: expected an integer/)
    assert.throws(() => schema({ a: { type: 'int', default: 0, min: 1 } }), /a: bad default: must be at least 1/)
  })
})

describe('schema() metadata', () => {
  it('lists secret paths and keeps the shape', () => {
    const shape = { main: { token: 'secret?', keys: 'list<secret>=', user: 'string=u' }, top: 'secret=x' }
    const s = schema(shape)
    assert.deepEqual(s.secrets, [['main', 'token'], ['main', 'keys'], ['top']])
    assert.equal(s.shape, shape)
  })

  it('exports JSON Schema for editors', () => {
    const s = schema({
      main: {
        port: 'int=25',
        rate: 'number',
        on: 'bool=true',
        wait: 'duration=30s',
        size: 'bytes?',
        host: 'host',
        mail: 'email=a@example.com',
        site: 'url',
        ip: 'ip',
        mode: 'enum:a|b',
        list: 'list<int>',
        token: 'secret',
        tuned: { type: 'int', default: 5, min: 1, max: 9, description: 'd', env: 'X_TUNED', restart: true },
      },
    })
    const js = s.toJSONSchema({ id: 'https://harakamail.com/schema/x.json', title: 'x.ini' })
    assert.equal(js.$schema, 'https://json-schema.org/draft/2020-12/schema')
    assert.equal(js.$id, 'https://harakamail.com/schema/x.json')
    assert.equal(js.title, 'x.ini')
    const main = js.properties?.main
    assert.ok(main)
    assert.equal(main.type, 'object')
    assert.equal(main.additionalProperties, true)
    assert.deepEqual(main.required, ['rate', 'host', 'site', 'ip', 'mode', 'list', 'token'])
    const p = main.properties ?? {}
    assert.deepEqual(p.port, { type: 'integer', default: 25 })
    assert.deepEqual(p.rate, { type: 'number' })
    assert.deepEqual(p.on, { type: 'boolean', default: true })
    assert.equal(p.wait?.default, '30s')
    assert.deepEqual(p.wait?.type, ['number', 'string'])
    assert.deepEqual(p.size?.type, ['integer', 'string', 'null'])
    assert.deepEqual(p.host, { type: 'string', format: 'hostname' })
    assert.deepEqual(p.mail, { type: 'string', format: 'email', default: 'a@example.com' })
    assert.deepEqual(p.site, { type: 'string', format: 'uri' })
    assert.deepEqual(p.ip, { type: 'string' })
    assert.deepEqual(p.mode, { type: 'string', enum: ['a', 'b'] })
    assert.deepEqual(p.list, { type: 'array', items: { type: 'integer' } })
    assert.deepEqual(p.token, { type: 'string', writeOnly: true })
    assert.deepEqual(p.tuned, {
      type: 'integer',
      default: 5,
      description: 'd',
      minimum: 1,
      maximum: 9,
      'x-haraka-env': 'X_TUNED',
      'x-haraka-restart': true,
    })
    assert.deepEqual(schema({ o: 'string?' }).toJSONSchema(), {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { o: { type: ['string', 'null'] } },
      additionalProperties: true,
    })
  })

  it('an absent field named like an Object.prototype member gets its default', () => {
    assert.deepEqual(value({ toString: 'string=fallback', main: { valueOf: 'int?' } }, {}), {
      toString: 'fallback',
      main: { valueOf: null },
    })
  })

  it('an optional enum exports null among its values', () => {
    assert.deepEqual(schema({ mode: 'enum:a|b?' }).toJSONSchema().properties?.mode, {
      type: ['string', 'null'],
      enum: ['a', 'b', null],
    })
    assert.equal(value({ mode: 'enum:a|b?' }, {}).mode, null)
  })

  it('a section with a required field is required in its parent', () => {
    const shape = { main: { port: 'int' }, outer: { inner: { host: 'host' } }, opt: { a: 'int=1' } }
    const js = schema(shape).toJSONSchema()
    assert.deepEqual(js.required, ['main', 'outer'])
    assert.deepEqual(js.properties?.outer?.required, ['inner'])
    assert.deepEqual(issues(shape, {}), ['main.port: required', 'outer.inner.host: required'])
  })

  it('the exported bytes pattern accepts what validation accepts', () => {
    const shape = { size: 'bytes' }
    const pattern = new RegExp(schema(shape).toJSONSchema().properties?.size?.pattern ?? '', 'u')
    for (const size of ['512', '64KB', '25mb', '1GiB', '512k']) {
      assert.ok(pattern.test(size), size)
      value(shape, { size })
    }
  })
})

describe('preprocess()', () => {
  it('validates the mapped input and keeps the shape', () => {
    const base = schema({ main: { idle: 'duration=5m' } })
    const v3 = preprocess(base, (input) => {
      const main = input?.main ?? {}
      return { main: { idle: main.inactivity, ...main } }
    })
    assert.deepEqual(v3['~standard'].validate({ main: { inactivity: '90' } }), { value: { main: { idle: 90_000 } } })
    assert.deepEqual(v3['~standard'].validate({ main: { inactivity: '90', idle: '1m' } }), {
      value: { main: { idle: 60_000 } },
    })
    assert.equal(v3.shape, base.shape)
  })

  it('v3True: true, yes, ok, enabled, on and 1 in any case; anything else is false', () => {
    assert.deepEqual(['TRUE', 'yes', 'ok', 'Enabled', 'on', '1', 1].map(v3True), Array(7).fill(true))
    assert.deepEqual(['false', 'no', '0', 'maybe', '', undefined].map(v3True), Array(6).fill(false))
  })
})

describe('ConfigError', () => {
  it('carries its code, the temporary flag and its issues', () => {
    const issues = [{ file: 'smtp.ini', path: ['main', 'port'], message: 'not an int', line: 3 }]
    const err = new ConfigError('CONFIG_INVALID', 'smtp.ini is invalid', issues)
    assert.ok(err instanceof Error)
    assert.equal(err.name, 'ConfigError')
    assert.equal(err.message, 'smtp.ini is invalid')
    assert.equal(err.code, 'CONFIG_INVALID')
    assert.equal(err.temporary, false)
    assert.deepEqual(err.issues, issues)
  })
})
