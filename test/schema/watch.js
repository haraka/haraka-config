import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, it, mock } from 'node:test'

import { createConfigLoader, schema } from '@haraka/config/schema'
import { recordingLog, tmpDir, writeTree } from './support/helpers.js'

const smtp = schema({ main: { port: 'int=25', secret: 'secret?' } })

// a watcher the test fires by hand; the debounce runs on node:test's mocked setTimeout
function fakeWatch(onArm) {
  const dirs = new Map()
  const watch = (dir, onEvent, onError) => {
    if (dir.endsWith('missing')) throw new Error('ENOENT')
    const w = { onEvent, onError, closed: false }
    dirs.set(dir, w)
    onArm?.(dir)
    return {
      close() {
        w.closed = true
      },
    }
  }
  const fire = (dir) => dirs.get(path.resolve(dir))?.onEvent()
  return { watch, dirs, fire }
}

// a reload is promise-chained over sync reads; one macrotask turn settles it
const settle = () => new Promise((r) => setImmediate(r))

function setup(files, opts = {}) {
  const dir = tmpDir('watch')
  writeTree(dir, files)
  const records = []
  const log = recordingLog(records)
  const w = fakeWatch(opts.onArm)
  const loader = createConfigLoader(
    {
      kind: 'directory',
      dir,
      watch: true,
      ...(opts.debounceMs === undefined ? {} : { debounceMs: opts.debounceMs }),
      ...(opts.pollMs === undefined ? {} : { pollMs: opts.pollMs }),
    },
    log,
    { env: {}, watch: w.watch },
  )
  return { dir, loader, records, ...w }
}

describe('config watch (fake watcher)', () => {
  beforeEach(() => {
    mock.timers.reset()
    mock.timers.enable({ apis: ['setTimeout'] })
  })

  it('coalesces a burst of events into one re-read after the default debounce', async () => {
    const { dir, loader, fire } = setup({ 'smtp.ini': '[main]\nport=25\n' })
    const h = await loader.load('smtp.ini', smtp)
    let swaps = 0
    h.subscribe(() => swaps++)
    writeTree(dir, { 'smtp.ini': '[main]\nport=26\n' })
    fire(dir)
    mock.timers.tick(30)
    fire(dir)
    fire(dir)
    mock.timers.tick(49)
    await settle()
    assert.equal(swaps, 0)
    mock.timers.tick(1)
    await settle()
    assert.deepEqual([swaps, h.current().version, h.current().value.main.port], [1, 2, 26])
    await loader.close()
  })

  it('any event re-reads every file held from the directory; unchanged files stay as they are', async () => {
    const { dir, loader, fire } = setup(
      { 'smtp.ini': '[main]\nport=25\n', hosts: 'a\n', 'other.ini': '[main]\n' },
      { debounceMs: 5 },
    )
    const h = await loader.load('smtp.ini', smtp)
    const other = await loader.load('other.ini', smtp)
    assert.deepEqual(await loader.raw('hosts', 'list'), ['a'])
    // A ConfigMap-style swap: the event names neither file, the content of both changed.
    writeTree(dir, { 'smtp.ini': '[main]\nport=27\n', hosts: 'b\n' })
    fire(dir)
    mock.timers.tick(5)
    await settle()
    assert.equal(h.current().value.main.port, 27)
    assert.deepEqual(await loader.raw('hosts', 'list'), ['b'])
    assert.equal(other.current().version, 1)
    await loader.close()
  })

  it('a ${file:} target changed between its read and its watch is still picked up', async () => {
    const secrets = tmpDir('watch-secret')
    writeTree(secrets, { pw: 'one' })
    const { loader } = setup(
      { 'smtp.ini': `[main]\nsecret=\${file:${path.join(secrets, 'pw')}}\n` },
      { debounceMs: 5, onArm: (d) => d === path.resolve(secrets) && writeTree(secrets, { pw: 'two' }) },
    )
    const h = await loader.load('smtp.ini', smtp)
    assert.equal(h.current().value.main.secret, 'one')
    mock.timers.tick(5)
    await settle()
    assert.equal(h.current().value.main.secret, 'two')
    await loader.close()
  })

  it('a ${file:} target event reloads only the files that read it; env refs arm nothing', async () => {
    const secrets = tmpDir('watch-secret')
    writeTree(secrets, { pw: 'one' })
    const { loader, fire, dirs } = setup(
      { 'a.ini': `[main]\nsecret=\${file:${path.join(secrets, 'pw')}}\n`, 'b.ini': '[main]\nsecret=${env:NOPE:-x}\n' },
      { debounceMs: 5 },
    )
    const a = await loader.load('a.ini', smtp)
    const b = await loader.load('b.ini', smtp)
    assert.deepEqual([...dirs.keys()].length, 2)
    mock.timers.tick(5)
    await settle()
    writeTree(secrets, { pw: 'two' })
    fire(secrets)
    mock.timers.tick(5)
    await settle()
    assert.deepEqual([a.current().value.main.secret, a.current().version, b.current().version], ['two', 2, 1])
    await loader.close()
  })

  it('a ${file:} ref moved to another directory with the same content is watched there', async () => {
    const one = tmpDir('watch-secret')
    const two = tmpDir('watch-secret')
    writeTree(one, { pw: 'same' })
    writeTree(two, { pw: 'same' })
    const { dir, loader, fire } = setup(
      { 'smtp.ini': `[main]\nsecret=\${file:${path.join(one, 'pw')}}\n` },
      { debounceMs: 5 },
    )
    const h = await loader.load('smtp.ini', smtp)
    writeTree(dir, { 'smtp.ini': `[main]\nsecret=\${file:${path.join(two, 'pw')}}\n` })
    assert.equal((await loader.reload('smtp.ini'))[0]?.status, 'unchanged')
    mock.timers.tick(5)
    await settle()
    writeTree(two, { pw: 'rotated' })
    fire(two)
    mock.timers.tick(5)
    await settle()
    assert.equal(h.current().value.main.secret, 'rotated')
    await loader.close()
  })

  it('a throwing subscriber is logged; other subscribers and later reloads still run', async () => {
    const { dir, loader, fire, records } = setup({ 'smtp.ini': '[main]\nport=25\n' }, { debounceMs: 5 })
    const h = await loader.load('smtp.ini', smtp)
    const seen = []
    h.subscribe(() => {
      throw new Error('boom')
    })
    h.subscribe((next) => seen.push(next.value.main.port))
    writeTree(dir, { 'smtp.ini': '[main]\nport=26\n' })
    fire(dir)
    mock.timers.tick(5)
    await settle()
    writeTree(dir, { 'smtp.ini': '[main]\nport=27\n' })
    assert.equal((await loader.reload('smtp.ini'))[0]?.status, 'swapped')
    assert.deepEqual(seen, [26, 27])
    assert.ok(records.some((r) => r.level === 'error' && /smtp\.ini: subscriber failed: boom/.test(r.msg)))
    await loader.close()
  })

  it('a load that finishes after close arms no watch', async () => {
    const secrets = tmpDir('watch-secret')
    writeTree(secrets, { pw: 'one' })
    const { loader, dirs } = setup({ 'smtp.ini': `[main]\nsecret=\${file:${path.join(secrets, 'pw')}}\n` })
    let release
    const gate = new Promise((r) => (release = r))
    const slow = {
      ...smtp,
      '~standard': { ...smtp['~standard'], validate: async (v) => (await gate, smtp['~standard'].validate(v)) },
    }
    const loading = loader.load('smtp.ini', slow)
    await loader.close()
    release()
    await loading
    assert.ok([...dirs.values()].every((w) => w.closed))
  })

  it('a ${file:} directory no config file reads any more is unwatched', async () => {
    const one = tmpDir('watch-secret')
    const two = tmpDir('watch-secret')
    writeTree(one, { pw: 'one' })
    writeTree(two, { pw: 'two' })
    const ref = (d) => `[main]\nsecret=\${file:${path.join(d, 'pw')}}\n`
    const { dir, loader, dirs } = setup({ 'a.ini': ref(one), 'b.ini': ref(one) })
    await loader.load('a.ini', smtp)
    await loader.load('b.ini', smtp)
    writeTree(dir, { 'a.ini': ref(two) })
    await loader.reload('a.ini')
    assert.equal(dirs.get(path.resolve(one))?.closed, false)
    writeTree(dir, { 'b.ini': '[main]\n' })
    await loader.reload('b.ini')
    assert.equal(dirs.get(path.resolve(one))?.closed, true)
    assert.equal(dirs.get(path.resolve(two))?.closed, false)
    await loader.close()
  })

  it('close drops a pending reload and ignores later events', async () => {
    const { dir, loader, fire, dirs } = setup({ 'smtp.ini': '[main]\nport=25\n' })
    const h = await loader.load('smtp.ini', smtp)
    writeTree(dir, { 'smtp.ini': '[main]\nport=26\n' })
    fire(dir)
    await loader.close()
    fire(dir)
    mock.timers.tick(100)
    await settle()
    assert.equal(h.current().value.main.port, 25)
    assert.ok([...dirs.values()].every((w) => w.closed))
  })

  it('a failed watch is logged and closed; a directory that cannot be watched is logged', async () => {
    const { dir, loader, dirs, records } = setup({ 'smtp.ini': '[main]\n' })
    dirs.get(path.resolve(dir))?.onError(new Error('EPERM'))
    assert.equal(dirs.get(path.resolve(dir))?.closed, true)
    assert.ok(records.some((r) => r.level === 'warn' && /watch on .* failed: EPERM/.test(r.msg)))
    await loader.close()
    const missing = path.join(tmpDir('watch'), 'missing')
    const r2 = []
    const log = recordingLog(r2)
    createConfigLoader({ kind: 'directory', dir: missing, watch: true }, log, { watch: fakeWatch().watch })
    assert.ok(r2.some((r) => /cannot watch .*missing: ENOENT/.test(r.msg)))
  })

  it('reloads of one file run in order, so a slow older read never swaps in after a newer one', async () => {
    const dir = tmpDir('watch')
    writeTree(dir, { 'v.json': '{"n":1}' })
    let calls = 0
    const slowFirst = {
      '~standard': {
        version: 1,
        vendor: 't',
        validate: async (value) => {
          if (calls++ === 1) for (let i = 0; i < 5; i++) await settle()
          return { value }
        },
      },
    }
    const loader = createConfigLoader({ kind: 'directory', dir, watch: false }, recordingLog(), {})
    const h = await loader.load('v.json', slowFirst)
    writeTree(dir, { 'v.json': '{"n":2}' })
    const first = loader.reload('v.json')
    await settle()
    writeTree(dir, { 'v.json': '{"n":3}' })
    const second = loader.reload('v.json')
    await Promise.all([first, second])
    assert.equal(h.current().value.n, 3)
    assert.deepEqual((await first)[0]?.status, 'swapped')
  })

  it('an event lost right after the watch started is caught by the re-check a second later', async () => {
    const { dir, loader } = setup({ 'smtp.ini': '[main]\nport=25\n' }, { debounceMs: 5, pollMs: 0 })
    const h = await loader.load('smtp.ini', smtp)
    writeTree(dir, { 'smtp.ini': '[main]\nport=26\n' })
    mock.timers.tick(1000)
    mock.timers.tick(5)
    await settle()
    assert.equal(h.current().value.main.port, 26)
    await loader.close()
  })

  it('the poll re-reads a directory only when a held file changed by stat; pollMs 0 turns it off', async () => {
    const { dir, loader } = setup({ 'smtp.ini': '[main]\nport=25\n' }, { debounceMs: 5 })
    const h = await loader.load('smtp.ini', smtp)
    let swaps = 0
    h.subscribe(() => swaps++)
    mock.timers.tick(10_000)
    mock.timers.tick(5)
    await settle()
    assert.equal(h.current().version, 1)
    // a new size: Linux stamps mtime from a coarse clock, so a same-size rewrite this soon can keep the old stat
    writeTree(dir, { 'smtp.ini': '[main]\nport=2627\n' })
    mock.timers.tick(10_000)
    mock.timers.tick(5)
    await settle()
    assert.deepEqual([swaps, h.current().value.main.port], [1, 2627])
    fs.rmSync(path.join(dir, 'smtp.ini'))
    mock.timers.tick(10_000)
    mock.timers.tick(5)
    await settle()
    assert.equal(h.current().value.main.port, 25)
    await loader.close()
    mock.timers.tick(20_000)

    const off = setup({ 'smtp.ini': '[main]\nport=25\n' }, { debounceMs: 5, pollMs: 0 })
    const h2 = await off.loader.load('smtp.ini', smtp)
    mock.timers.tick(1000)
    mock.timers.tick(5)
    await settle()
    writeTree(off.dir, { 'smtp.ini': '[main]\nport=28\n' })
    mock.timers.tick(60_000)
    await settle()
    assert.equal(h2.current().value.main.port, 25)
    await off.loader.close()
  })
})
