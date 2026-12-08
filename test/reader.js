import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { after, afterEach, beforeEach, describe, it } from 'node:test'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import reader, { installing_project } from '../lib/reader.js'
import Watch from '../lib/watch.js'

// Windows: workers don't exit on .unref() alone.
after(() => {
  Watch.closeAll()
})

describe('reader', function () {
  beforeEach(function () {
    this.cfreader = reader
    this.opts = { booleans: ['main.bool_true', 'main.bool_false'] }
  })

  describe('readers', function () {
    // The reader is a module singleton, so each test needs its own slot.
    beforeEach(function () {
      this.shared = path.join('test', 'config', 'test.ini')
      delete this.cfreader._read_args[this.shared]
    })

    it('keeps a registration per owner', function () {
      this.cfreader.read_config(this.shared, 'ini', () => {}, undefined, {})
      this.cfreader.read_config(this.shared, 'ini', () => {}, undefined, {})

      assert.equal(this.cfreader._read_args[this.shared].readers.length, 2)
    })

    it('replaces an owner re-reading the same file', function () {
      const owner = {}
      for (let i = 0; i < 5; i++) {
        this.cfreader.read_config(this.shared, 'ini', () => {}, undefined, owner)
      }

      assert.equal(this.cfreader._read_args[this.shared].readers.length, 1)
    })

    it('separates registrations by type and options', function () {
      const owner = {}
      this.cfreader.read_config(this.shared, 'ini', () => {}, undefined, owner)
      this.cfreader.read_config(this.shared, 'list', () => {}, undefined, owner)
      this.cfreader.read_config(this.shared, 'ini', () => {}, this.opts, owner)

      assert.equal(this.cfreader._read_args[this.shared].readers.length, 3)
    })

    it('keeps options in the identity of an overridden file', function () {
      const owner = {}
      this.cfreader._overrides[this.shared] = true
      try {
        this.cfreader.read_config(this.shared, 'ini', () => {}, undefined, owner)
        this.cfreader.read_config(this.shared, 'ini', () => {}, this.opts, owner)
      } finally {
        delete this.cfreader._overrides[this.shared]
      }

      assert.equal(this.cfreader._read_args[this.shared].readers.length, 2)
    })

    it('keeps one registration for a caller that omits owner', function () {
      this.cfreader.read_config(this.shared, 'ini', () => {}, undefined)
      this.cfreader.read_config(this.shared, 'ini', () => {}, this.opts)

      assert.equal(this.cfreader._read_args[this.shared].readers.length, 1)
    })

    it('reloading every reader leaves each type its own parsed shape', function () {
      const ini_owner = {}
      const list_owner = {}
      this.cfreader.read_config(this.shared, 'ini', () => {}, undefined, ini_owner)
      this.cfreader.read_config(this.shared, 'list', () => {}, undefined, list_owner)
      // the ini reader read last, so its type is the one a shared slot keeps
      this.cfreader.read_config(this.shared, 'ini', () => {}, undefined, ini_owner)

      const log = console.log
      console.log = () => {}
      try {
        Watch.reload(this.cfreader, this.shared, this.cfreader._read_args[this.shared])
      } finally {
        console.log = log
      }

      const as_ini = this.cfreader.read_config(this.shared, 'ini', () => {}, undefined, ini_owner)
      assert.equal(Array.isArray(as_ini), false)
      assert.equal(Array.isArray(this.cfreader.read_config(this.shared, 'list', () => {}, undefined, list_owner)), true)
    })

    it('a no_watch reader registered here is left out of a reload', function () {
      const watching = []
      const opted_out = []
      this.cfreader.read_config(this.shared, 'ini', () => watching.push(1), undefined, {})
      this.cfreader.read_config(this.shared, 'ini', () => opted_out.push(1), { no_watch: true }, {})

      const slot = this.cfreader.get_cache_key(this.shared, 'ini', { no_watch: true })
      const before = this.cfreader._config_cache[slot]

      const log = console.log
      console.log = () => {}
      try {
        Watch.reload(this.cfreader, this.shared, this.cfreader._read_args[this.shared])
      } finally {
        console.log = log
      }

      assert.equal(watching.length, 1)
      assert.equal(opted_out.length, 0)
      assert.equal(this.cfreader._config_cache[slot], before, 'an opted-out reader keeps its parsed value')
    })

    it("a departing owner leaves another owner's !file overrides alone", function () {
      const main = path.join('test', 'config', 'main.json')
      const injected = path.join(this.cfreader.config_path, 'smtpgreeting')
      delete this.cfreader._read_args[main]
      const listing = {}
      const injecting = {}

      const log = console.log
      console.log = () => {}
      try {
        this.cfreader.read_config(main, 'list', () => {}, undefined, listing)
        this.cfreader.read_config(main, 'json', () => {}, undefined, injecting)
        assert.equal(this.cfreader._overrides[injected], true, 'the json parse injected them')

        this.cfreader.stop_watching(main, injecting)
        this.cfreader.read_config(main, 'list', () => {}, undefined, listing)
      } finally {
        console.log = log
      }

      // a retype would drop them, and a list parse never re-injects
      assert.equal(this.cfreader._overrides[injected], true)
    })

    it('stop_watching drops only the calling owner', function () {
      const mine = {}
      const theirs = {}
      this.cfreader.read_config(this.shared, 'ini', () => {}, undefined, mine)
      this.cfreader.read_config(this.shared, 'ini', () => {}, undefined, theirs)

      this.cfreader.stop_watching(this.shared, mine)

      const left = this.cfreader._read_args[this.shared].readers
      assert.equal(left.length, 1)
      assert.equal(left[0].owner, theirs)

      this.cfreader.stop_watching(this.shared, theirs)
      assert.equal(this.cfreader._read_args[this.shared], undefined)
    })

    it('a bare reader keeps its own cache slot when another passes options', function () {
      this.cfreader.read_config(this.shared, 'ini', () => {}, undefined, {})
      this.cfreader.read_config(this.shared, 'ini', () => {}, this.opts, {})

      const bare = this.cfreader.get_cache_key(this.shared, 'ini')
      assert.equal(bare, this.cfreader.get_cache_key(this.shared, 'ini', undefined))
      assert.notEqual(this.cfreader._config_cache[bare], undefined)
    })
  })

  describe('load_config', function () {
    describe('non-exist.ini', function () {
      it('empty', function () {
        assert.deepEqual(this.cfreader.load_config('non-exist.ini', 'ini'), {
          main: {},
        })
      })

      it('boolean', function () {
        assert.deepEqual(
          this.cfreader.load_config('non-exist.ini', 'ini', {
            booleans: ['reject'],
          }),
          { main: { reject: false } },
        )
      })

      it('boolean true default', function () {
        assert.deepEqual(
          this.cfreader.load_config('non-exist.ini', 'ini', {
            booleans: ['+reject'],
          }),
          { main: { reject: true } },
        )
        assert.deepEqual(
          this.cfreader.load_config('non-exist.ini', 'ini', {
            booleans: ['+main.reject'],
          }),
          { main: { reject: true } },
        )
        assert.deepEqual(
          this.cfreader.load_config('non-exist.ini', 'ini', {
            booleans: ['main.+reject'],
          }),
          { main: { reject: true } },
        )
      })

      it('boolean false default', function () {
        assert.deepEqual(
          this.cfreader.load_config('non-exist.ini', 'ini', {
            booleans: ['-reject'],
          }),
          { main: { reject: false } },
        )
        assert.deepEqual(
          this.cfreader.load_config('non-exist.ini', 'ini', {
            booleans: ['-main.reject'],
          }),
          { main: { reject: false } },
        )
        assert.deepEqual(
          this.cfreader.load_config('non-exist.ini', 'ini', {
            booleans: ['main.-reject'],
          }),
          { main: { reject: false } },
        )
      })

      it('boolean false default, section', function () {
        assert.deepEqual(
          this.cfreader.load_config('non-exist.ini', 'ini', {
            booleans: ['-reject.boolf'],
          }),
          { main: {}, reject: { boolf: false } },
        )
        assert.deepEqual(
          this.cfreader.load_config('non-exist.ini', 'ini', {
            booleans: ['+reject.boolt'],
          }),
          { main: {}, reject: { boolt: true } },
        )
      })
    })

    describe('test.ini', function () {
      it('no opts', function () {
        const r = this.cfreader.load_config('test/config/test.ini', 'ini')
        assert.strictEqual(r.main.bool_true, 'true')
        assert.strictEqual(r.main.bool_false, 'false')
        assert.strictEqual(r.main.str_true, 'true')
        assert.strictEqual(r.main.str_false, 'false')
      })

      it('opts', function () {
        const r = this.cfreader.load_config('test/config/test.ini', 'ini', this.opts)
        assert.strictEqual(r.main.bool_true, true)
        assert.strictEqual(r.main.bool_false, false)
        assert.strictEqual(r.main.str_true, 'true')
        assert.strictEqual(r.main.str_false, 'false')
      })

      it('sect1, opts', function () {
        const r = this.cfreader.load_config('test/config/test.ini', 'ini', {
          booleans: ['sect1.bool_true', 'sect1.bool_false'],
        })
        assert.strictEqual(r.sect1.bool_true, true)
        assert.strictEqual(r.sect1.bool_false, false)
        assert.strictEqual(r.sect1.str_true, 'true')
        assert.strictEqual(r.sect1.str_false, 'false')
      })

      it('sect1, opts, w/defaults', function () {
        const r = this.cfreader.load_config('test/config/test.ini', 'ini', {
          booleans: ['+sect1.bool_true', '-sect1.bool_false', '+sect1.bool_true_default', 'sect1.-bool_false_default'],
        })
        assert.strictEqual(r.sect1.bool_true, true)
        assert.strictEqual(r.sect1.bool_false, false)
        assert.strictEqual(r.sect1.str_true, 'true')
        assert.strictEqual(r.sect1.str_false, 'false')
        assert.strictEqual(r.sect1.bool_true_default, true)
        assert.strictEqual(r.sect1.bool_false_default, false)
      })

      it('funnychars, /', function () {
        const r = this.cfreader.load_config('test/config/test.ini')
        assert.strictEqual(r.funnychars['results.auth/auth_base.fail'], 'fun')
      })

      it('funnychars, _', function () {
        const r = this.cfreader.load_config('test/config/test.ini')
        assert.strictEqual(r.funnychars['results.auth/auth_base.fail'], 'fun')
      })

      it('ipv6 addr, :', function () {
        const r = this.cfreader.load_config('test/config/test.ini')
        assert.ok('2605:ae00:329::2' in r.has_ipv6)
      })

      it('empty value', function () {
        const r = this.cfreader.load_config('test/config/test.ini')
        assert.deepEqual({ first: undefined, second: undefined }, r.empty_values)
      })

      it('array', function () {
        const r = this.cfreader.load_config('test/config/test.ini')
        assert.deepEqual(['first_host', 'second_host', 'third_host'], r.array_test.hostlist)
        assert.deepEqual([123, 456, 789], r.array_test.intlist)
      })
    })
  })

  describe('read_dir', function () {
    it('returns dir contents', async function () {
      const dir = path.resolve('test/config/dir')
      assert.deepEqual(await this.cfreader.read_dir(dir), [
        { data: 'contents1', path: path.join(dir, '1.ext') },
        { data: 'contents2', path: path.join(dir, '2.ext') },
        { data: 'contents3', path: path.join(dir, '3.ext') },
        { data: 'contents4', path: path.join(dir, 'subdir', '4.flat') },
      ])
    })

    it('returns dir with mixed types', async function () {
      const dir = path.join('test', 'config', 'mixed')
      assert.deepEqual(await this.cfreader.read_dir(dir), [
        {
          data: { main: {}, sect: { one: 'true' } },
          path: path.join(dir, '1.ini'),
        },
        { data: { main: { two: false } }, path: path.join(dir, '2.yml') },
      ])
    })

    describe('js entries', function () {
      beforeEach(function () {
        this.jsEnv = process.env.HARAKA_JS_CONFIG
        delete process.env.HARAKA_JS_CONFIG
        this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-config-js-'))
        fs.writeFileSync(path.join(this.dir, 'ran.js'), 'module.exports = { ran: true }\n')
        fs.writeFileSync(path.join(this.dir, 'plain.list'), 'a\nb\n')
      })

      afterEach(function () {
        if (this.jsEnv === undefined) {
          delete process.env.HARAKA_JS_CONFIG
        } else {
          process.env.HARAKA_JS_CONFIG = this.jsEnv
        }
        fs.rmSync(this.dir, { recursive: true, force: true })
      })

      it('does not execute .js without HARAKA_JS_CONFIG', async function () {
        const contents = await this.cfreader.read_dir(this.dir)
        assert.deepEqual(
          contents.map((c) => path.basename(c.path)),
          ['plain.list'],
        )
      })

      it('executes .js when HARAKA_JS_CONFIG is set', async function () {
        process.env.HARAKA_JS_CONFIG = '1'
        const contents = await this.cfreader.read_dir(this.dir)
        const ran = contents.find((c) => path.basename(c.path) === 'ran.js')
        assert.deepEqual(ran.data, { ran: true })
      })

      it('executes .js when the caller asks for type js explicitly', async function () {
        fs.unlinkSync(path.join(this.dir, 'plain.list')) // type: 'js' would execute it too
        const contents = await this.cfreader.read_dir(this.dir, { type: 'js' })
        const ran = contents.find((c) => path.basename(c.path) === 'ran.js')
        assert.deepEqual(ran.data, { ran: true })
      })
    })

    describe('symlinks', function () {
      beforeEach(function () {
        this.root = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-config-link-'))
        this.outside = fs.mkdtempSync(path.join(os.tmpdir(), 'haraka-config-out-'))
        fs.writeFileSync(path.join(this.outside, 'secret.list'), 'secret\n')
        fs.writeFileSync(path.join(this.root, 'own.list'), 'own\n')
      })

      afterEach(function () {
        fs.rmSync(this.root, { recursive: true, force: true })
        fs.rmSync(this.outside, { recursive: true, force: true })
      })

      it('follows a symlink to a directory outside', async function () {
        fs.symlinkSync(this.outside, path.join(this.root, 'escape'))
        const contents = await this.cfreader.read_dir(this.root)
        assert.deepEqual(contents.map((c) => path.basename(c.path)).sort(), ['own.list', 'secret.list'])
        assert.equal(
          contents.find((c) => c.path.endsWith('secret.list')).path,
          path.join(this.root, 'escape', 'secret.list'),
        )
      })

      it('follows a symlink to a file outside (certs in /etc/letsencrypt)', async function () {
        fs.symlinkSync(path.join(this.outside, 'secret.list'), path.join(this.root, 'linked.list'))
        const contents = await this.cfreader.read_dir(this.root)
        assert.deepEqual(contents.map((c) => path.basename(c.path)).sort(), ['linked.list', 'own.list'])
        assert.deepEqual(contents.find((c) => c.path.endsWith('linked.list')).data, ['secret'])
      })

      it('skips a symlink that points at itself', async function () {
        fs.symlinkSync('self.list', path.join(this.root, 'self.list'))
        const contents = await this.cfreader.read_dir(this.root)
        assert.deepEqual(
          contents.map((c) => path.basename(c.path)),
          ['own.list'],
        )
      })

      it('a directory that vanishes between stat and realpath is skipped', async function () {
        const sub = path.join(this.root, 'sub')
        fs.mkdirSync(sub)
        const realpath = fsp.realpath
        fsp.realpath = async (p) => {
          if (p === sub) throw Object.assign(new Error('gone'), { code: 'ENOENT' })
          return realpath(p)
        }
        try {
          const contents = await this.cfreader.read_dir(this.root)
          assert.deepEqual(
            contents.map((c) => path.basename(c.path)),
            ['own.list'],
          )
        } finally {
          fsp.realpath = realpath
        }
      })

      it('a subdirectory that vanishes before it is listed is skipped', async function () {
        const sub = path.join(this.root, 'sub')
        fs.mkdirSync(sub)
        const readdir = fsp.readdir
        fsp.readdir = async (p, ...rest) => {
          if (p === sub) throw Object.assign(new Error('gone'), { code: 'ENOENT' })
          return readdir(p, ...rest)
        }
        try {
          const contents = await this.cfreader.read_dir(this.root)
          assert.deepEqual(
            contents.map((c) => path.basename(c.path)),
            ['own.list'],
          )
        } finally {
          fsp.readdir = readdir
        }
      })

      it('a missing directory rejects and leaves no slot behind', async function () {
        const missing = path.join(this.root, 'nope')
        await assert.rejects(() => this.cfreader.read_dir(missing, { watchCb() {} }), { code: 'ENOENT' })
        assert.equal(this.cfreader._read_args[missing], undefined)
      })

      it('breaks a symlink cycle instead of recursing until ELOOP', async function () {
        const sub = path.join(this.root, 'sub')
        fs.mkdirSync(sub)
        fs.writeFileSync(path.join(sub, 'deep.list'), 'deep\n')
        fs.symlinkSync(this.root, path.join(sub, 'loop'))
        const contents = await this.cfreader.read_dir(this.root)
        assert.deepEqual(contents.map((c) => path.basename(c.path)).sort(), ['deep.list', 'own.list'])
      })

      it('skips a dangling symlink', async function () {
        fs.symlinkSync(path.join(this.root, 'gone.list'), path.join(this.root, 'dangling.list'))
        const contents = await this.cfreader.read_dir(this.root)
        assert.deepEqual(
          contents.map((c) => path.basename(c.path)),
          ['own.list'],
        )
      })
    })
  })

  describe('empty', function () {
    it('empty object for HJSON files', function () {
      const result = this.cfreader.load_config('test/config/non-existent.hjson')
      assert.deepEqual(result, {})
    })

    it('empty object for JSON files', function () {
      const result = this.cfreader.load_config('test/config/non-existent.json')
      assert.deepEqual(result, {})
    })

    it('empty object for YAML files', function () {
      const result = this.cfreader.load_config('test/config/non-existent.yaml')
      assert.deepEqual(result, {})
    })

    it('null for binary file', function () {
      const result = this.cfreader.load_config('test/config/non-existent.bin', 'binary')
      assert.equal(result, null)
    })

    it('null for flat file', function () {
      const result = this.cfreader.load_config('test/config/non-existent.flat')
      assert.deepEqual(result, null)
    })

    it('null for value file', function () {
      const result = this.cfreader.load_config('test/config/non-existent.value')
      assert.deepEqual(result, null)
    })

    it('empty array for list file', function () {
      const result = this.cfreader.load_config('test/config/non-existent.list')
      assert.deepEqual(result, [])
    })

    it('template ini for INI file', function () {
      const result = this.cfreader.load_config('test/config/non-existent.ini')
      assert.deepEqual(result, { main: {} })
    })
  })

  describe('get_cache_key', function () {
    it('no options is the name + type', function () {
      assert.equal(this.cfreader.get_cache_key('test', 'ini'), 'test["ini"]')
    })

    it('one option is name + type + serialized opts', function () {
      assert.equal(this.cfreader.get_cache_key('test', 'ini', { foo: 'bar' }), 'test["ini",{"foo":"bar"}]')
    })

    it('two options are returned predictably', function () {
      assert.equal(
        this.cfreader.get_cache_key('test', 'ini', { opt1: 'foo', opt2: 'bar' }),
        'test["ini",{"opt1":"foo","opt2":"bar"}]',
      )
    })

    it('two types of one file get separate slots', function () {
      assert.notEqual(this.cfreader.get_cache_key('test', 'list'), this.cfreader.get_cache_key('test', 'value'))
    })
  })

  describe('bad_config', function () {
    it('bad.yaml returns empty', function () {
      assert.deepEqual(this.cfreader.load_config('test/config/bad.yaml'), {})
    })
  })

  describe('overrides', function () {
    it('missing hjson loads yaml instead', function () {
      assert.deepEqual(this.cfreader.load_config('test/config/override2.hjson'), { hasDifferent: { value: false } })
    })

    it('missing json loads yaml instead', function () {
      assert.deepEqual(this.cfreader.load_config('test/config/override.json'), {
        has: { value: true },
      })
    })
  })

  describe('js configs in an ESM package', function () {
    beforeEach(function () {
      this.dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hc-esm-')))
      fs.writeFileSync(path.join(this.dir, 'package.json'), '{"type":"module"}')
      this.errors = []
      this.origError = console.error
      console.error = (m) => this.errors.push(m)
    })
    afterEach(function () {
      console.error = this.origError
      fs.rmSync(this.dir, { recursive: true, force: true })
    })

    it('an ES module .js config is refused with a clear error', function () {
      const name = path.join(this.dir, 'esm.js')
      fs.writeFileSync(name, 'export default { a: 1 }\n')
      assert.deepEqual(this.cfreader.load_config(name, 'js'), {})
      assert.match(this.errors[0], /is an ES module; a \.js config must be CommonJS/)
      assert.match(this.cfreader.last_load_error(name, 'js').message, /ES module/)
    })

    it("an ES module exporting 'module.exports' is refused too", function () {
      const name = path.join(this.dir, 'interop.js')
      fs.writeFileSync(name, "const c = { a: 1 }\nexport { c as 'module.exports' }\n")
      assert.deepEqual(this.cfreader.load_config(name, 'js'), {})
      assert.match(this.errors[0], /is an ES module/)
    })

    it('the ESM scope stops at node_modules', function () {
      const dir = path.join(this.dir, 'node_modules', 'config-files')
      fs.mkdirSync(dir, { recursive: true })
      const name = path.join(dir, 'smtp.js')
      fs.writeFileSync(name, 'module.exports = { a: 1 }\n')
      assert.deepEqual(this.cfreader.load_config(name, 'js'), { a: 1 })
    })

    it('a typeless .js file with ESM syntax is refused', function () {
      fs.rmSync(path.join(this.dir, 'package.json'))
      const name = path.join(this.dir, 'detected.js')
      fs.writeFileSync(name, 'export default { a: 1 }\n')
      assert.deepEqual(this.cfreader.load_config(name, 'js'), {})
      assert.match(this.errors[0], /is an ES module/)
    })

    it('a .cjs config loads as js', function () {
      const name = path.join(this.dir, 'cjs.cjs')
      fs.writeFileSync(name, 'module.exports = { a: 1 }\n')
      assert.deepEqual(this.cfreader.load_config(name), { a: 1 })
    })
  })

  describe('js fallback', function () {
    // the <name>.js fallback is opt-in via HARAKA_JS_CONFIG
    beforeEach(function () {
      process.env.HARAKA_JS_CONFIG = '1'
    })
    afterEach(function () {
      delete process.env.HARAKA_JS_CONFIG
    })

    it('is disabled unless HARAKA_JS_CONFIG is set', function () {
      delete process.env.HARAKA_JS_CONFIG
      // value-type empty is null; the point is it did NOT load the .js
      assert.strictEqual(this.cfreader.load_config('test/config/js-fallback', 'value'), null)
    })

    it('missing value file falls back to .js', function () {
      const result = this.cfreader.load_config('test/config/js-fallback', 'value')
      assert.equal(result, 'js-fallback-default')
    })

    it('re-reads process.env on reload (no manual cache clear)', function () {
      // Intentionally does NOT delete require.cache: this verifies the
      // js reader busts the cache itself, so .js configs hot-reload.
      assert.equal(this.cfreader.load_config('test/config/js-fallback', 'value'), 'js-fallback-default')
      process.env.TEST_JS_FALLBACK = 'from-env'
      try {
        assert.equal(this.cfreader.load_config('test/config/js-fallback', 'value'), 'from-env')
      } finally {
        delete process.env.TEST_JS_FALLBACK
      }
    })

    it('missing ini file falls back to .ini.js', function () {
      const result = this.cfreader.load_config('test/config/js-fallback.ini', 'ini')
      assert.deepEqual(result, { main: { host: 'js-ini-fallback-host' } })
    })

    it('.ini.js fallback re-reads env on reload', function () {
      assert.deepEqual(this.cfreader.load_config('test/config/js-fallback.ini', 'ini'), {
        main: { host: 'js-ini-fallback-host' },
      })
      process.env.TEST_JS_HOST = 'env-host'
      try {
        assert.deepEqual(this.cfreader.load_config('test/config/js-fallback.ini', 'ini'), {
          main: { host: 'env-host' },
        })
      } finally {
        delete process.env.TEST_JS_HOST
      }
    })

    it('existing config file is not replaced by .js fallback', function () {
      // test.value exists; test.value.js does not — should load the plain file
      const result = this.cfreader.load_config('test/config/test.value', 'value')
      assert.ok(result !== null)
    })

    it('missing .js file returns empty (no infinite loop)', function () {
      const result = this.cfreader.load_config('test/config/non-existent.js', 'js')
      assert.deepEqual(result, {})
    })

    it('last_load_error is found for a broken fallback .js', function () {
      // create the throwing fixture outside test/ so the node:test runner
      // does not try to execute it as a test file
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-broken-'))
      const base = path.join(dir, 'broken')
      fs.writeFileSync(`${base}.js`, "throw new Error('intentional broken')\n")
      try {
        const result = this.cfreader.load_config(base, 'value')
        // failed require -> empty, but the error must be discoverable
        // under the *original* (pre-fallback) name + type
        assert.deepEqual(result, {})
        const err = this.cfreader.last_load_error(base, 'value')
        assert.ok(err instanceof Error)
        assert.match(err.message, /intentional broken/)
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    })

    it('successful fallback clears a prior load error', function () {
      this.cfreader.load_config('test/config/js-fallback', 'value')
      assert.equal(this.cfreader.last_load_error('test/config/js-fallback', 'value'), undefined)
    })
  })

  describe('fallbacks', function () {
    it('a json or hjson name may be read from its yaml twin', function () {
      assert.deepEqual(this.cfreader.fallbacks('/etc/haraka/x.json'), ['/etc/haraka/x.yaml'])
      assert.deepEqual(this.cfreader.fallbacks('/etc/haraka/x.hjson'), ['/etc/haraka/x.yaml'])
    })

    it('other names fall back to a .js twin only with HARAKA_JS_CONFIG', function () {
      assert.deepEqual(this.cfreader.fallbacks('/etc/haraka/me'), [])
      process.env.HARAKA_JS_CONFIG = '1'
      try {
        assert.deepEqual(this.cfreader.fallbacks('/etc/haraka/me'), ['/etc/haraka/me.js'])
        assert.deepEqual(this.cfreader.fallbacks('/etc/haraka/x.js'), [])
      } finally {
        delete process.env.HARAKA_JS_CONFIG
      }
    })

    it('read_config records them on the slot, even before any file exists', function () {
      const name = path.resolve('test/config/never.json')
      this.cfreader.read_config(name, 'json')
      assert.deepEqual(this.cfreader._read_args[name].fallbacks, [path.resolve('test/config/never.yaml')])
      this.cfreader.stop_watching(name)
    })
  })

  describe('a missing file', function () {
    let dir
    let log
    beforeEach(function () {
      dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hc-missing-')))
      log = console.log
      console.log = () => {}
    })
    afterEach(function () {
      console.log = log
      for (const name of Object.keys(this.cfreader._read_args)) {
        if (name.startsWith(dir)) this.cfreader.stop_watching(name)
      }
      fs.rmSync(dir, { recursive: true, force: true })
    })

    it('stays missing while watched, until its watcher sees it appear', function () {
      const name = path.join(dir, 'late.ini')
      let reloads = 0
      const read = () => this.cfreader.read_config(name, 'ini', () => reloads++)
      assert.deepEqual(read().main, {})

      fs.writeFileSync(name, 'k=v\n')
      assert.deepEqual(read().main, {}, 'no event yet')

      Watch.reconcile(this.cfreader)
      assert.equal(reloads, 1)
      assert.deepEqual(read().main, { k: 'v' })
    })

    it('picks up a fallback that appears', function () {
      const name = path.join(dir, 'late.json')
      assert.deepEqual(this.cfreader.read_config(name, 'json'), {})

      fs.writeFileSync(path.join(dir, 'late.yaml'), 'k: v\n')
      assert.deepEqual(this.cfreader.read_config(name, 'json'), {}, 'no event yet')

      Watch.reconcile(this.cfreader)
      assert.deepEqual(this.cfreader.read_config(name, 'json'), { k: 'v' })
    })

    it('an unwatched read of a watched missing file looks again', function () {
      const name = path.join(dir, 'late.ini')
      assert.deepEqual(this.cfreader.read_config(name, 'ini').main, {})
      fs.writeFileSync(name, 'k=v\n')
      assert.deepEqual(this.cfreader.read_config(name, 'ini', undefined, { no_watch: true }).main, { k: 'v' })
    })

    it('is looked for on every read when unwatched', function () {
      const name = path.join(dir, 'late.ini')
      const opts = { no_watch: true }
      assert.deepEqual(this.cfreader.read_config(name, 'ini', undefined, opts).main, {})
      fs.writeFileSync(name, 'k=v\n')
      assert.deepEqual(this.cfreader.read_config(name, 'ini', undefined, opts).main, { k: 'v' })

      const other = path.join(dir, 'other.ini')
      this.cfreader.watch_files = false
      try {
        assert.deepEqual(this.cfreader.read_config(other, 'ini').main, {})
        fs.writeFileSync(other, 'k=v\n')
        assert.deepEqual(this.cfreader.read_config(other, 'ini').main, { k: 'v' })
      } finally {
        this.cfreader.watch_files = true
      }
    })
  })

  describe('get_path_to_config_dir', function () {
    it('Haraka runtime (env.HARAKA=*)', function () {
      process.env.HARAKA = '/etc/'
      this.cfreader.get_path_to_config_dir()
      assert.ok(/etc.config$/.test(this.cfreader.config_path), this.cfreader.config_path)
      delete process.env.HARAKA
    })

    it('NODE_ENV=test', function () {
      delete process.env.HARAKA
      process.env.NODE_ENV = 'test'
      this.cfreader.get_path_to_config_dir()
      assert.ok(/haraka-config.test.config$/.test(this.cfreader.config_path), this.cfreader.config_path)
      delete process.env.NODE_ENV
    })

    describe('installed as a dependency, finds the project config dir', function () {
      // copies lib/ into node_modules/<install> and prints the config_path it picks
      function config_path_in(install, env_over = {}) {
        const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hc-installed-')))
        try {
          const pkg = path.join(project, ...install)
          fs.cpSync(path.resolve('lib'), path.join(pkg, 'lib'), { recursive: true })
          fs.writeFileSync(path.join(pkg, 'package.json'), '{"type":"module"}')
          fs.mkdirSync(path.join(pkg, 'node_modules'), { recursive: true })
          fs.symlinkSync(path.resolve('node_modules', 'yaml'), path.join(pkg, 'node_modules', 'yaml'), 'junction')
          fs.mkdirSync(path.join(project, 'config'))
          const env = { ...process.env, ...env_over }
          delete env.HARAKA
          if (!env_over.NODE_ENV) delete env.NODE_ENV
          const r = spawnSync(
            process.execPath,
            ['--input-type=module', '-e', "console.log((await import('./lib/reader.js')).default.config_path)"],
            { cwd: pkg, env, encoding: 'utf8' },
          )
          assert.equal(r.status, 0, r.stderr)
          return path.relative(project, r.stdout.trim())
        } finally {
          fs.rmSync(project, { recursive: true, force: true })
        }
      }

      const layouts = {
        '@haraka/config': ['node_modules', '@haraka', 'config'],
        'an npm alias': ['node_modules', 'haraka-config'],
        "pnpm's store": ['node_modules', '.pnpm', '@haraka+config@2.0.1', 'node_modules', '@haraka', 'config'],
      }
      for (const [name, install] of Object.entries(layouts)) {
        it(name, function () {
          assert.equal(config_path_in(install), 'config')
        })
      }

      it('an install at the filesystem root keeps the root', function () {
        const root = path.parse(process.cwd()).root
        assert.equal(installing_project(path.join(root, 'node_modules', '@haraka', 'config', 'lib')), root)
      })

      it('a nested copy uses the package that depends on it', function () {
        const install = ['node_modules', 'haraka-plugin-x', 'node_modules', '@haraka', 'config']
        assert.equal(config_path_in(install), path.join('node_modules', 'haraka-plugin-x'))
      })

      it('ignores NODE_ENV=test, which only selects its own test/config', function () {
        assert.equal(config_path_in(layouts['@haraka/config'], { NODE_ENV: 'test' }), 'config')
      })
    })

    it('no $ENV defaults to ./config (if present) or ./', function () {
      delete process.env.HARAKA
      delete process.env.NODE_ENV
      this.cfreader.get_path_to_config_dir()
      assert.ok(/haraka-config$/.test(this.cfreader.config_path), this.cfreader.config_path)
    })
  })
})
