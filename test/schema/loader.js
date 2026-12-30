import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { after, describe, it } from 'node:test'

import { createConfigLoader, envName, parseIni, parseList, schema } from '@haraka/config/schema'
import { merge, resolveRefs, setPath } from '../../lib/schema/resolve.js'
import { recordingLog, tmpDir, writeTree } from './support/helpers.js'

const logger = () => {
  const records = []
  return { records, log: recordingLog(records) }
}

const smtp = schema({
  main: {
    port: 'int=25',
    listen: 'list?',
    secret: 'secret?',
    nodes: { type: 'int', default: 1, restart: true },
    host: { type: 'string', default: 'mx', env: 'MY_HOST' },
  },
  tls: { enabled: 'bool=false' },
})

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function until(cond, ms = 2000) {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) assert.fail('timed out waiting')
    await wait(10)
  }
}

describe('ini', () => {
  it('parses haraka-config ini: sections, main, arrays, continuations, bare keys, unsafe names', () => {
    const r = parseIni(
      'x.ini',
      [
        'top=1',
        '; c',
        '# c',
        '',
        '[s]',
        'a = b c ',
        'list[]=1',
        'list[]=2',
        'long=one \\',
        ' two',
        'bare',
        '[s]',
        'more=1',
        '[__proto__]',
        'x=1',
        '[t]',
        '__proto__=1',
        '!!!',
      ].join('\n'),
    )
    assert.equal(Object.getPrototypeOf(r.value.s), null)
    assert.deepEqual(structuredClone(r.value), {
      main: { top: '1' },
      s: { a: 'b c', list: ['1', '2'], long: 'one  two', bare: undefined, more: '1' },
      t: {},
    })
    assert.deepEqual(
      r.issues.map((i) => [i.line, i.message]),
      [
        [14, "Ignoring unsafe section name '[__proto__]'"],
        [17, "Ignoring unsafe key '__proto__'"],
        [18, "Invalid line '!!!'"],
      ],
    )
  })

  it('lists skip blanks and comments', () => {
    assert.deepEqual(parseList('a\n\n# no\n b \r\n;x'), ['a', 'b'])
    assert.deepEqual(
      structuredClone(
        parseIni('p.ini', '[policy]\nmfrom=fail = reject 550 5.7.23\nhelo=none=tempfail\n[main]\na=b = c\n').value,
      ),
      {
        main: { a: 'b = c' },
        policy: { 'mfrom=fail': 'reject 550 5.7.23', helo: 'none=tempfail' },
      },
    )
  })

  it('a value with 20k inner spaces parses in linear time', { timeout: 2000 }, () => {
    const pad = ' '.repeat(20000)
    const r = parseIni('p.ini', `k=! =${pad}!\n[policy]\n+=! =${pad}!\nk=v${pad}\n`)
    assert.deepEqual(structuredClone(r.value), { main: { k: `! =${pad}!` }, policy: { '+=!': '!', k: 'v' } })
    assert.equal(parseIni('s.ini', `k=${pad}\u2028x`).issues.length, 1)
  })

  it('env names', () => {
    assert.equal(envName('smtp.ini', ['main', 'max_bytes']), 'HARAKA_SMTP__MAIN__MAX_BYTES')
    assert.equal(envName('rcpt-allow.yaml', ['a.b']), 'HARAKA_RCPT_ALLOW__A_B')
  })
})

describe('loader: directory', () => {
  it('loads ini over plugin defaults, with refs, env > file > defaults, sources and frozen values', async () => {
    const dir = tmpDir('cfg')
    const defaults = tmpDir('cfg-def')
    writeTree(dir, {
      'smtp.ini': `[main]\nport=2525\nsecret=\${file:${path.join(dir, 'pw')}}\nlisten=\${env:LISTEN:-[::]:25}\n`,
      pw: 's3cret\n',
    })
    writeTree(defaults, { 'smtp.ini': '[main]\nport=25\nnodes=4\n[tls]\nenabled=true\n' })
    const { log } = logger()
    const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, log, {
      env: { HARAKA_SMTP__TLS__ENABLED: 'false', MY_HOST: 'mx.env' },
      now: () => 7,
    })
    const h = await loader.load('smtp.ini', smtp, { defaultsDir: defaults })
    const snap = h.current()
    assert.deepEqual(snap.value, {
      main: { port: 2525, listen: ['[::]:25'], secret: 's3cret', nodes: 4, host: 'mx.env' },
      tls: { enabled: false },
    })
    assert.equal(snap.loadedAt, 7)
    assert.equal(snap.version, 1)
    assert.ok(Object.isFrozen(snap.value.main))
    assert.equal(snap.sources.get('main.port'), 'file')
    assert.equal(snap.sources.get('main.host'), 'env')
    assert.equal(snap.sources.get('tls.enabled'), 'env')
    assert.deepEqual(
      snap.refs.map((r) => [r.kind, r.watched]),
      [
        ['file', true],
        ['env', false],
      ],
    )
    const empty = await loader.load('none.ini', schema({ main: { a: 'int=3' } }))
    assert.equal(empty.current().value.main.a, 3)
    assert.equal(empty.current().sources.get('main.a'), 'default')
    await loader.close()
  })

  it('json, yaml and Standard Schema configs; env overrides by leaf for a schema without a shape', async () => {
    const dir = tmpDir('cfg')
    writeTree(dir, { 'a.json': '{"x":{"y":1}}', 'b.yaml': 'x:\n  y: 2\n', 'c.yml': '', 'd.ini': '[main]\nk=v\n' })
    const passthrough = {
      '~standard': { version: 1, vendor: 't', validate: async (value) => ({ value }) },
    }
    const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, logger().log, {
      env: { HARAKA_A__X__Y: '9' },
    })
    assert.deepEqual((await loader.load('a.json', passthrough)).current().value, { x: { y: '9' } })
    assert.deepEqual((await loader.load('b.yaml', passthrough)).current().value, { x: { y: 2 } })
    assert.deepEqual((await loader.load('c.yml', passthrough)).current().value, {})
    writeTree(dir, { me: 'mx.test\n', 'arr.json': '["${env:A}", 2]', 'top.json': '[1]' })
    assert.equal((await loader.load('me', passthrough)).current().value, 'mx.test')
    const envLoader = createConfigLoader({ kind: 'directory', dir, watch: false }, logger().log, { env: { A: 'x' } })
    assert.deepEqual((await envLoader.load('arr.json', passthrough)).current().value, ['x', 2])
    assert.deepEqual((await envLoader.load('top.json', passthrough)).current().value, [1])
    writeTree(dir, { 'arr.json': '[3]' })
    assert.equal((await envLoader.reload('arr.json'))[0]?.status, 'swapped')
    const keyed = {
      '~standard': {
        version: 1,
        vendor: 't',
        validate: () => ({ issues: [{ message: 'no', path: [{ key: 'a' }, 0] }] }),
      },
    }
    await assert.rejects(envLoader.load('top.json', keyed), (e) => e.issues[0]?.path.join() === 'a,0')
    assert.deepEqual(structuredClone(await loader.raw('d.ini', 'ini')), { main: { k: 'v' } })
    assert.equal(await loader.raw('d.ini', 'ini'), await loader.raw('d.ini', 'ini'))
    assert.equal(await loader.raw('missing', 'value'), undefined)
    await loader.close()
  })

  it('raw formats: list, value, binary', async () => {
    const dir = tmpDir('cfg')
    writeTree(dir, { hosts: 'a\nb\n', me: 'mx.test\n', empty: '', key: 'BIN' })
    const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, logger().log, {})
    assert.deepEqual(await loader.raw('hosts', 'list'), ['a', 'b'])
    assert.equal(await loader.raw('me', 'value'), 'mx.test')
    assert.equal(await loader.raw('empty', 'value'), null)
    assert.deepEqual(await loader.raw('key', 'binary'), Buffer.from('BIN'))
  })

  it('fails a boot load with the right code', async () => {
    const dir = tmpDir('cfg')
    writeTree(dir, {
      'bad.json': '{',
      'bad.ini': '[main]\n!!\n',
      'inv.ini': '[main]\nport=x\n',
      'ref.ini': '[main]\nsecret=${env:NOPE}\nlisten=${file:/nonexistent/x}\n',
    })
    const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, logger().log, { env: {} })
    const s = schema({ main: { port: 'int=1', secret: 'secret?', listen: 'list?' } })
    await assert.rejects(loader.load('bad.json', s), { code: 'CONFIG_PARSE' })
    await assert.rejects(loader.raw('bad.ini', 'ini'), { code: 'CONFIG_PARSE' })
    await assert.rejects(loader.load('inv.ini', s), (e) => {
      assert.equal(e.code, 'CONFIG_INVALID')
      assert.deepEqual(e.issues[0]?.path, ['main', 'port'])
      return true
    })
    await assert.rejects(loader.load('ref.ini', s), (e) => e.code === 'CONFIG_REF_UNRESOLVED' && e.issues.length === 2)
    await assert.rejects(loader.load('gone.ini', s, { optional: false }), { code: 'CONFIG_NOT_FOUND' })
    const pathless = {
      '~standard': { version: 1, vendor: 't', validate: () => ({ issues: [{ message: 'no' }] }) },
    }
    await assert.rejects(loader.load('inv.ini', pathless), (e) => e.issues[0]?.path.length === 0)
  })

  it('reload: unchanged, swapped, kept-old, restart-required and mixed', async () => {
    const dir = tmpDir('cfg')
    writeTree(dir, { 'smtp.ini': '[main]\nport=25\n' })
    const { log, records } = logger()
    const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, log, { env: {} })
    const h = await loader.load('smtp.ini', smtp)
    const swaps = []
    const off = h.subscribe((next, prev) => swaps.push([next, prev]))
    assert.equal((await loader.reload('smtp.ini'))[0]?.status, 'unchanged')
    writeTree(dir, { 'smtp.ini': '[main]\nport=26\n' })
    const [swapped] = await loader.reload()
    assert.equal(swapped?.status, 'swapped')
    assert.deepEqual(swapped.changed, ['main.port'])
    assert.equal(h.current().version, 2)
    assert.equal(swaps.length, 1)
    writeTree(dir, { 'smtp.ini': '[main]\nport=nope\n' })
    const [kept] = await loader.reload('smtp.ini')
    assert.equal(kept?.status, 'kept-old')
    assert.equal(h.current().value.main.port, 26)
    assert.ok(
      records.some(
        (r) =>
          r.level === 'error' &&
          /main\.port: expected an integer; keeping the old config/.test(r.msg) &&
          r.scope === 'config',
      ),
    )
    writeTree(dir, { 'smtp.ini': '[main]\nport=26\nnodes=8\n' })
    const [restart] = await loader.reload('smtp.ini')
    assert.deepEqual([restart?.status, restart.fields], ['restart-required', ['main.nodes']])
    assert.equal(h.current().value.main.nodes, 1)
    writeTree(dir, { 'smtp.ini': '[main]\nport=27\nnodes=8\n' })
    const [mixed] = await loader.reload('smtp.ini')
    assert.equal(mixed?.status, 'swapped')
    assert.deepEqual(h.current().value.main, { port: 27, listen: null, secret: null, nodes: 1, host: 'mx' })
    assert.ok(Object.isFrozen(h.current().value.main))
    off()
    writeTree(dir, { 'smtp.ini': '[main]\nport=28\n' })
    await loader.reload('smtp.ini')
    assert.equal(swaps.length, 2)
    assert.deepEqual(await loader.reload('other.ini'), [])
    writeTree(dir, { 'file.ini': '[main]\nport=${env:P}\n' })
    const fileLog = createConfigLoader({ kind: 'directory', dir, watch: false }, log, { env: { P: '1' } })
    const fh = await fileLog.load('file.ini', smtp)
    assert.equal(fh.current().value.main.port, 1)
    writeTree(dir, { 'file.ini': '[main]\n' })
    const [r] = await fileLog.reload('file.ini')
    assert.equal(r?.status, 'swapped')
  })

  it('a reload keeps the old config when the file exists but cannot be read', async () => {
    const dir = tmpDir('cfg')
    writeTree(dir, { 'smtp.ini': '[main]\nport=26\n' })
    const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, logger().log, { env: {} })
    const h = await loader.load('smtp.ini', smtp)
    fs.rmSync(path.join(dir, 'smtp.ini'))
    fs.mkdirSync(path.join(dir, 'smtp.ini'))
    const [r] = await loader.reload('smtp.ini')
    assert.equal(r?.status, 'kept-old')
    assert.match(r.issues[0]?.message, /EISDIR/)
    assert.equal(h.current().value.main.port, 26)
  })

  it('a validator that throws fails the load, keeps the old config on reload, and later reloads still run', async () => {
    const dir = tmpDir('cfg')
    writeTree(dir, { 'a.json': '{"n":1}', 'bad.json': '{"n":2}' })
    const strict = {
      '~standard': {
        version: 1,
        vendor: 't',
        validate: (value) => {
          if (value.n === 2) throw new Error('boom')
          return { value }
        },
      },
    }
    const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, logger().log, { env: {} })
    await assert.rejects(loader.load('bad.json', strict), { code: 'CONFIG_INVALID' })
    const h = await loader.load('a.json', strict)
    writeTree(dir, { 'a.json': '{"n":2}' })
    const [r] = await loader.reload('a.json')
    assert.equal(r?.status, 'kept-old')
    assert.match(r.issues[0]?.message, /boom/)
    writeTree(dir, { 'a.json': '{"n":3}' })
    await loader.reload('a.json')
    assert.equal(h.current().value.n, 3)
  })

  it('an env override replaces a file value whose ref cannot resolve; env values are not refs', async () => {
    const dir = tmpDir('cfg')
    writeTree(dir, { 'smtp.ini': '[main]\nsecret=${env:MISSING}\nlisten=${file:/nonexistent/x}\n' })
    const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, logger().log, {
      env: { HARAKA_SMTP__MAIN__SECRET: 's3cret', HARAKA_SMTP__MAIN__LISTEN: '${env:A}', A: 'no' },
    })
    const snap = (await loader.load('smtp.ini', smtp)).current()
    assert.deepEqual([snap.value.main.secret, snap.value.main.listen], ['s3cret', ['${env:A}']])
    assert.equal(snap.sources.get('main.secret'), 'env')
    assert.deepEqual(snap.refs, [])
  })

  it('a snapshot cannot be modified through current()', async () => {
    const loader = createConfigLoader({ kind: 'objects', objects: { smtp: {} }, env: false }, logger().log, {})
    const h = await loader.load('smtp.ini', smtp)
    const snap = h.current()
    assert.throws(() => {
      snap.version = 9
    }, TypeError)
    assert.throws(() => snap.refs.push({}), TypeError)
    assert.equal(h.current().version, 1)
  })

  it('a yaml alias cycle fails as CONFIG_PARSE; a shared alias loads', async () => {
    const dir = tmpDir('cfg')
    writeTree(dir, { 'c.yaml': 'a: &x\n  self: *x\n', 'd.yaml': 'a: &x\n  k: 1\nb: *x\n' })
    const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, logger().log, { env: {} })
    const passthrough = { '~standard': { version: 1, vendor: 't', validate: (value) => ({ value }) } }
    await assert.rejects(loader.load('c.yaml', passthrough), (e) => {
      assert.equal(e.code, 'CONFIG_PARSE')
      assert.deepEqual(e.issues[0]?.path, ['a', 'self'])
      return true
    })
    const h = await loader.load('d.yaml', passthrough)
    assert.deepEqual(h.current().value, { a: { k: 1 }, b: { k: 1 } })
    writeTree(dir, { 'd.yaml': 'a: &x\n  self: *x\n' })
    assert.equal((await loader.reload('d.yaml'))[0]?.status, 'kept-old')
  })

  it('a restart field under a dotted section keeps its old value in that section', async () => {
    const dir = tmpDir('cfg')
    writeTree(dir, { 'd.ini': '[foo.com]\nport=25\n' })
    const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, logger().log, { env: {} })
    const s = schema({ 'foo.com': { port: 'int=25', nodes: { type: 'int', default: 1, restart: true } } })
    const h = await loader.load('d.ini', s)
    writeTree(dir, { 'd.ini': '[foo.com]\nport=26\nnodes=8\n' })
    assert.equal((await loader.reload('d.ini'))[0]?.status, 'swapped')
    assert.deepEqual(h.current().value, { 'foo.com': { port: 26, nodes: 1 } })
  })

  // Real fs.watch, so timing belongs to the OS: generous timeouts, behaviour only. Branches are covered in watch.test.ts.
  it('fs.watch: an editor-style atomic rename-replace of the file is picked up', async () => {
    const dir = tmpDir('cfg')
    writeTree(dir, { 'smtp.ini': '[main]\nport=25\n' })
    const loader = createConfigLoader({ kind: 'directory', dir, watch: true, debounceMs: 20 }, logger().log, {
      env: {},
    })
    after(() => loader.close())
    const h = await loader.load('smtp.ini', smtp)
    writeTree(dir, { 'smtp.ini.swp': '[main]\nport=26\n' })
    fs.renameSync(path.join(dir, 'smtp.ini.swp'), path.join(dir, 'smtp.ini'))
    await until(() => h.current().value.main.port === 26, 15_000)
  })

  it('fs.watch: a change to a ${file:} target in another directory is picked up', async () => {
    const dir = tmpDir('cfg')
    const secrets = tmpDir('cfg-secret')
    writeTree(dir, { 'smtp.ini': `[main]\nsecret=\${file:${path.join(secrets, 'pw')}}\n` })
    writeTree(secrets, { pw: 'one' })
    const loader = createConfigLoader({ kind: 'directory', dir, watch: true, debounceMs: 20 }, logger().log, {
      env: {},
    })
    after(() => loader.close())
    const h = await loader.load('smtp.ini', smtp)
    // a new size, so the stat poll also sees it where Linux's coarse mtime clock stamps both writes alike
    writeTree(secrets, { pw: 'second' })
    await until(() => h.current().value.main.secret === 'second', 15_000)
  })

  it('a watched dir that does not exist logs a warning', async () => {
    const { log, records } = logger()
    const loader = createConfigLoader({ kind: 'directory', dir: '/nonexistent/haraka', watch: true }, log, {})
    assert.ok(records.some((r) => r.level === 'warn' && /cannot watch/.test(r.msg)))
    await loader.close()
  })
})

describe('loader: library mode', () => {
  it('reads one object per file; env applies only when enabled', async () => {
    const objects = { smtp: { main: { port: '2525' } } }
    const off = createConfigLoader({ kind: 'objects', objects, env: false }, logger().log, {
      env: { HARAKA_SMTP__MAIN__PORT: '1' },
    })
    const h = await off.load('smtp.ini', smtp)
    assert.equal(h.current().value.main.port, 2525)
    assert.equal(h.current().sources.get('main.port'), 'object')
    assert.equal((await off.reload())[0]?.status, 'unchanged')
    assert.deepEqual(await off.raw('smtp.ini', 'ini'), objects.smtp)
    const on = createConfigLoader({ kind: 'objects', objects, env: true }, logger().log, {
      env: { HARAKA_SMTP__MAIN__PORT: '1', HARAKA_SMTP__TLS__ENABLED: 'yes' },
    })
    const v = (await on.load('smtp.ini', smtp)).current().value
    assert.deepEqual([v.main.port, v.tls.enabled], [1, true])
    await assert.rejects(on.load('missing.ini', smtp, { optional: false }), { code: 'CONFIG_NOT_FOUND' })
    const json = schema({ a: 'int=1' }).toJSONSchema()
    assert.equal(json.type, 'object')
  })

  it('reload: compares what a Map, Set, RegExp, Date and BlockList hold', async () => {
    const objects = {
      x: { map: 'a', set: 'a', regexp: 'a', date: '1', subnet: '10.0.0.0', nested: 'a', order: ['a', 'b'], port: '25' },
    }
    const loader = createConfigLoader({ kind: 'objects', objects }, logger().log)
    const h = await loader.load('x.ini', {
      '~standard': {
        version: 1,
        vendor: 't',
        validate(input) {
          const subnet = new net.BlockList()
          subnet.addSubnet(input.subnet, 8)
          return {
            value: {
              map: new Map([[input.map, 1n]]),
              order: new Map(input.order.map((k) => [k, 1])),
              set: new Set([input.set]),
              regexp: new RegExp(input.regexp),
              date: new Date(Number(input.date)),
              subnet,
              nested: new Map([['k', new Set([input.nested])]]),
              port: Number(input.port),
              matcher: () => input.map,
            },
          }
        },
      },
    })
    assert.equal((await loader.reload())[0].status, 'unchanged')
    for (const edit of [
      { map: 'b' },
      { set: 'b' },
      { regexp: 'b' },
      { date: '2' },
      { subnet: '11.0.0.0' },
      { nested: 'b' },
      { order: ['b', 'a'] },
      { map: 'c', port: '26' },
    ]) {
      Object.assign(objects.x, edit)
      const [swapped] = await loader.reload()
      assert.deepEqual([swapped.status, swapped.changed], ['swapped', Object.keys(edit)])
    }
    assert.ok(h.current().value.subnet.check('11.0.0.1'))
    objects.x.port = '026'
    assert.equal((await loader.reload())[0].status, 'unchanged')
  })

  it('an absent field named like an Object.prototype member is sourced from the default', async () => {
    const loader = createConfigLoader({ kind: 'objects', objects: { t: {} }, env: false }, logger().log, {})
    const h = await loader.load('t.ini', schema({ toString: 'string=fallback' }))
    assert.equal(h.current().sources.get('toString'), 'default')
  })

  it('ignores prototype-polluting keys in merge, resolveRefs and setPath', () => {
    try {
      const target = {}
      setPath(target, ['__proto__', 'cfgPolluted'], 1)
      setPath(target, ['a', 'constructor', 'prototype'], 1)
      assert.equal({}.cfgPolluted, undefined)
      const merged = merge({ a: 1 }, JSON.parse('{"__proto__":{"cfgMerged":1},"b":2}'))
      assert.equal(merged.cfgMerged, undefined)
      assert.equal(merged.b, 2)
      const resolved = resolveRefs(JSON.parse('{"__proto__":{"x":1},"k":"v"}'), {
        file: 't.json',
        env: {},
        readFile: () => '',
        refs: [],
        issues: [],
      })
      assert.equal(resolved.x, undefined)
      assert.equal(resolved.k, 'v')
    } finally {
      delete Object.prototype.cfgPolluted
    }
  })
})
