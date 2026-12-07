// The config singleton and @haraka/config/schema read every format through
// one parser. These fixtures cover the haraka-config dialect and assert both
// APIs see the same document. The singleton then converts number-like values
// (and declared booleans); the schema API leaves that to the schema.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'

import { createConfigLoader, v3True } from '../schema.js'

for (const v of ['HARAKA', 'HARAKA_TEST_DIR', 'WITHOUT_CONFIG_CACHE']) delete process.env[v]
const { default: reader } = await import('../lib/reader.js')
reader.watch_files = false
const { Config } = await import('../index.js')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-config-parity-'))
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const v3 = new Config(dir, true)
const quiet = { child: () => quiet, info() {}, warn() {}, error() {} }
const v4 = createConfigLoader({ kind: 'directory', dir, watch: false }, quiet, { env: {} })

const LINE_BREAKS = { lf: '\n', crlf: '\r\n', cr: '\r' }

let n = 0
// one fixture per line-break style, plus LF behind a UTF-8 BOM
function variants(ext, lines, breaks = Object.keys(LINE_BREAKS)) {
  const out = breaks.map((name) => [name, lines.join(LINE_BREAKS[name]) + LINE_BREAKS[name]])
  out.push(['bom', `\uFEFF${lines.join('\n')}\n`])
  return out.map(([name, text]) => {
    const file = `f${++n}-${name}${ext}`
    fs.writeFileSync(path.join(dir, file), text)
    return [name, file]
  })
}

// the singleton's scalar conversion: integers, then decimals
const number = (v) => {
  if (/^-?\d+$/.test(v)) return parseInt(v, 10)
  if (/^-?\d+\.\d+$/.test(v)) return parseFloat(v)
  return v
}

function asSingleton(ini, booleans = []) {
  const out = {}
  for (const [section, keys] of Object.entries(ini)) {
    out[section] = {}
    for (const [key, v] of Object.entries(keys)) {
      const declared = booleans.includes(`${section}.${key}`) || booleans.includes(`*.${key}`)
      out[section][key] = Array.isArray(v) ? v.map(number) : declared ? v3True(v) : number(v)
    }
  }
  return out
}

// both APIs hand out null-prototype ini sections
const plain = (v) => structuredClone(v)

async function capture(fn) {
  const logged = []
  const log = console.log
  console.log = (msg) => logged.push(msg)
  try {
    return { value: await fn(), logged }
  } finally {
    console.log = log
  }
}

const INI = [
  '; a comment',
  '# another',
  'top=1',
  '[main]',
  'port = 25',
  'ratio=10.5',
  'neg=-3',
  'version=1.2.3',
  'flag=yes',
  'off=off',
  'quoted = "a b"',
  "single = 'c d'",
  'empty=',
  'bare',
  'hosts[] = a.example',
  'hosts[] = b.example',
  'ports[]=25',
  'ports[]=587',
  'long=one \\',
  ' two \\',
  '  three',
  'spaced   =   padded value   ',
  '\ttabbed\t=\tt\t',
  '[main]',
  'again=1',
  '[sect.with.dots]',
  'key@x:y/z+=v',
  '2605:ae00:329::2',
  '[policy]',
  'mfrom=fail = reject 550 5.7.23',
  'helo=none=tempfail',
  '[s]',
  'a=b = c',
  '[toString]',
  'k=v',
  '[ws]   ',
  'on=enabled',
]
const BOOLEANS = ['main.flag', 'main.off', '*.on']

describe('parity: ini', () => {
  const files = variants('.ini', INI)
  const reads = {}

  for (const [variant, file] of files) {
    it(`${variant}: the singleton reads what the schema API reads`, async () => {
      const raw = await v4.raw(file, 'ini')
      const { value, logged } = await capture(() => v3.get(file, { booleans: BOOLEANS }))
      assert.deepEqual(logged, [])
      assert.deepEqual(plain(value), asSingleton(raw, BOOLEANS))
      reads[variant] = plain(raw)
    })
  }

  it('line breaks and a BOM do not change the document', () => {
    assert.deepEqual(reads.crlf, reads.lf)
    assert.deepEqual(reads.cr, reads.lf)
    assert.deepEqual(reads.bom, reads.lf)
  })

  it('reads the dialect as documented', () => {
    const { main, policy, s } = reads.lf
    assert.deepEqual(main.hosts, ['a.example', 'b.example'])
    assert.equal(main.long, 'one  two   three')
    assert.equal(main.quoted, '"a b"')
    assert.equal(main.empty, '')
    assert.equal(main.bare, undefined)
    assert.ok(Object.hasOwn(main, 'bare'))
    assert.equal(main.spaced, 'padded value')
    assert.equal(main.tabbed, 't')
    assert.equal(main.again, '1')
    assert.equal(reads.lf['sect.with.dots']['2605:ae00:329::2'], undefined)
    assert.deepEqual(policy, { 'mfrom=fail': 'reject 550 5.7.23', helo: 'none=tempfail' })
    assert.deepEqual(s, { a: 'b = c' })
  })

  it('reports the same problems: the singleton logs what the schema API rejects', async () => {
    const [[, file]] = variants('.ini', [
      '[__proto__]',
      'x=1',
      '[t]',
      'constructor=1',
      'prototype[]=2',
      ' !!! ',
      'ok=1',
    ])
    const err = await v4.raw(file, 'ini').then(assert.fail, (e) => e)
    assert.equal(err.code, 'CONFIG_PARSE')
    assert.deepEqual(
      err.issues.map((i) => [i.line, i.message]),
      [
        [1, "Ignoring unsafe section name '[__proto__]'"],
        [4, "Ignoring unsafe key 'constructor'"],
        [5, "Ignoring unsafe key 'prototype[]'"],
        [6, "Invalid line '!!!'"],
      ],
    )
    const { value, logged } = await capture(() => v3.get(file))
    const full = path.join(dir, file)
    assert.deepEqual(logged, [
      ...err.issues.slice(0, 3).map((i) => `${i.message} in config file '${full}'`),
      `Invalid line in config file '${full}':  !!! `,
    ])
    assert.deepEqual(plain(value), { main: {}, t: { ok: 1 } })
  })
})

describe('parity: ini [policy]', () => {
  it('config.get splits a policy key at the spaced =', () => {
    fs.writeFileSync(
      path.join(dir, 'policy.ini'),
      '[policy]\nmfrom=fail = reject 550 5.7.23\nmfrom=fail=reject\nmfrom=fail  =  reject\n',
    )
    assert.deepEqual(plain(v3.get('policy.ini').policy), { 'mfrom=fail': 'reject', mfrom: 'fail=reject' })
  })
})

describe('parity: flat files', () => {
  const LIST = ['# comment', '  a.example  ', '', '; not this', 'b.example', '\t', '25']

  for (const [variant, file] of variants('', LIST)) {
    it(`${variant}: list`, async () => {
      assert.deepEqual(v3.get(file, 'list'), await v4.raw(file, 'list'))
      assert.deepEqual(await v4.raw(file, 'list'), ['a.example', 'b.example', '25'])
    })

    it(`${variant}: value is the first entry`, async () => {
      assert.equal(await v4.raw(file, 'value'), 'a.example')
      assert.equal(v3.get(file, 'value'), 'a.example')
    })
  }

  for (const [variant, file] of variants('', ['# lead', '', '  25  '])) {
    it(`${variant}: a number-like value`, async () => {
      const raw = await v4.raw(file, 'value')
      assert.equal(raw, '25')
      assert.equal(v3.get(file, 'value'), number(raw))
    })
  }

  for (const [variant, file] of variants('', ['a', '', '# kept', ' b '])) {
    it(`${variant}: data keeps every line as written`, async () => {
      assert.deepEqual(await v4.raw(file, 'data'), ['a', '', '# kept', ' b '])
      assert.deepEqual(v3.get(file, 'data'), await v4.raw(file, 'data'))
    })
  }

  it('an empty file', async () => {
    fs.writeFileSync(path.join(dir, 'empty'), '')
    assert.deepEqual(v3.get('empty', 'list'), await v4.raw('empty', 'list'))
    assert.deepEqual(v3.get('empty', 'data'), await v4.raw('empty', 'data'))
    assert.equal(v3.get('empty', 'value'), await v4.raw('empty', 'value'))
  })

  it('config.get strips a UTF-8 BOM from data', () => {
    fs.writeFileSync(path.join(dir, 'bom.data'), '\uFEFFReceived: x\n')
    assert.deepEqual(v3.get('bom.data', 'data'), ['Received: x'])
  })

  it('binary is the bytes as stored', async () => {
    const bytes = Buffer.from('\uFEFFa\r\nb\0', 'utf8')
    fs.writeFileSync(path.join(dir, 'key.bin'), bytes)
    assert.deepEqual(v3.get('key.bin'), bytes)
    assert.deepEqual(await v4.raw('key.bin', 'binary'), bytes)
  })
})

describe('parity: json and yaml', () => {
  const docs = {
    '.json': ['{', '  "a": { "b": [1, "x", null, 2.5] },', '  "t": true,', '  "s": "yes"', '}'],
    '.yaml': ['a:', '  b: [1, x, null, 2.5]', 't: true', 's: yes', 'list:', '  - one', '  - two'],
  }
  for (const [ext, lines] of Object.entries(docs)) {
    const format = ext.slice(1)
    // YAML 1.2 has no lone-CR line break
    for (const [variant, file] of variants(ext, lines, ['lf', 'crlf'])) {
      it(`${variant}: ${format}`, async () => {
        const raw = await v4.raw(file, format)
        assert.deepEqual(v3.get(file), raw)
        assert.deepEqual(raw.a, { b: [1, 'x', null, 2.5] })
      })
    }
  }

  for (const [file, text] of [
    ['bom.json', '\uFEFF{"a":1}'],
    ['bom.hjson', '\uFEFF{a:1}'],
  ]) {
    it(`config.get parses ${file} behind a UTF-8 BOM`, () => {
      fs.writeFileSync(path.join(dir, file), text)
      assert.deepEqual(v3.get(file), { a: 1 })
    })
  }

  it('unsafe keys: the singleton logs what the schema API rejects', async () => {
    fs.writeFileSync(path.join(dir, 'unsafe.json'), '{"__proto__":{"x":1},"a":{"constructor":1},"k":1}')
    const err = await v4.raw('unsafe.json', 'json').then(assert.fail, (e) => e)
    assert.equal(err.code, 'CONFIG_PARSE')
    assert.deepEqual(
      err.issues.map((i) => i.path),
      [['__proto__'], ['a', 'constructor']],
    )
    const { value, logged } = await capture(() => v3.get('unsafe.json'))
    assert.deepEqual(
      logged,
      err.issues.map((i) => `${i.message} in config file '${path.join(dir, 'unsafe.json')}'`),
    )
    assert.deepEqual(value, { a: {}, k: 1 })
  })
})

describe('parity: differences by design', () => {
  const passthrough = { '~standard': { version: 1, vendor: 't', validate: async (value) => ({ value }) } }

  for (const [file, text] of [
    ['blank.yaml', ''],
    ['comment.yaml', '# nothing here\n'],
    ['tilde.yaml', '~\n'],
    ['cr-only.yaml', '# one\r# two\r'],
    ['null.json', 'null'],
  ]) {
    it(`${file} is null via config.get and {} via the schema API`, async () => {
      fs.writeFileSync(path.join(dir, file), text)
      assert.equal(v3.get(file), null)
      assert.deepEqual(await v4.raw(file, file.endsWith('.json') ? 'json' : 'yaml'), {})
      assert.deepEqual((await v4.load(file, passthrough)).current().value, {})
    })
  }

  it('null.hjson is null via config.get', () => {
    fs.writeFileSync(path.join(dir, 'null.hjson'), 'null')
    assert.equal(v3.get('null.hjson'), null)
  })

  it('only the singleton fills an empty "me" with the hostname', async () => {
    fs.writeFileSync(path.join(dir, 'me'), '\n')
    assert.deepEqual(v3.get('me'), [os.hostname()])
    assert.equal(await v4.raw('me', 'value'), null)
  })
})
