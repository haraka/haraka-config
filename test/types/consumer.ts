import config, { Config } from '@haraka/config'
import type { ConfigOptions, DirOptions, ReloadCallback } from '@haraka/config'

const opts: ConfigOptions = { booleans: ['main.enabled'], no_watch: true }
const onReload: ReloadCallback = (err) => {
  if (err) console.error(err.message)
}

const ini = config.get('smtp.ini', 'ini', onReload, opts)
const plain = config.get('me')
const list = config.get('host_list', 'list', null, undefined)
const port: number = config.getInt('smtp.port', 25)
const fromString: number = config.getInt('smtp.port', '25')

const dirOpts: DirOptions = { type: 'binary', watchCb: () => {} }
const iniDir: DirOptions = { type: 'ini', booleans: ['main.enabled'] }
const files: Promise<Array<{ path: string; data: unknown }>> = config.getDir('tls', dirOpts)

const mod: Config = config.module_config('/opt/plugin', '/etc/haraka')
const root: string = mod.root_path
const overrides: string | undefined = mod.overrides_path
mod.stop_watching('smtp.ini')

const own = new Config('/etc/haraka/config', true)

// @ts-expect-error not a config type
config.get('smtp.ini', 'toml')
// @ts-expect-error getDir takes no callback
config.getDir('tls', {}, () => {})

export { iniDir, ini, plain, list, port, fromString, files, root, overrides, own }
