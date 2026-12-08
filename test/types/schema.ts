import {
  ConfigError,
  createConfigLoader,
  envName,
  parseIni,
  preprocess,
  schema,
  v3True,
  type ConfigHandle,
  type ConfigLoader,
  type ConfigSnapshot,
  type Infer,
  type ReloadResult,
  type Shape,
} from '@haraka/config/schema'
import type { StandardSchemaV1 } from '@standard-schema/spec'

const shape = {
  main: {
    port: 'int=25',
    host: 'host?',
    listen: 'list<ip>',
    mode: 'enum:a|b',
    on: 'bool=false',
    nodes: { type: 'int', default: 1, restart: true },
    key: { type: 'secret', optional: true },
  },
  top: 'duration=30s',
} as const satisfies Shape

type Smtp = Infer<typeof shape>
const v: Smtp = {
  main: { port: 1, host: null, listen: ['::1'], mode: 'a', on: true, nodes: 2, key: null },
  top: 1000,
}
// @ts-expect-error a bool field is not a string
const wrong: Smtp['main']['on'] = 'yes'

const s = schema(shape)
const inferred: number = schema({ a: 'int=1' })['~standard'].validate({}) instanceof Promise ? 0 : 1
const mapped = preprocess(s, (input) => input)

const log = { child: () => log, info() {}, warn() {}, error() {} }
const loader: ConfigLoader = createConfigLoader({ kind: 'directory', dir: '/etc/haraka', watch: false }, log)
const handle: Promise<ConfigHandle<Smtp>> = loader.load('smtp.ini', s)
handle.then((h) => {
  const snap: ConfigSnapshot<Smtp> = h.current()
  const port: number = snap.value.main.port
  return port
})
loader.load('plain.ini', schema({ a: 'int=1', b: 'string?' })).then((h) => {
  const a: number = h.current().value.a
  // @ts-expect-error b is string | null
  const b: string = h.current().value.b
  return [a, b]
})
loader.load('plain.ini', schema({ l: 'list<ip>', s: 'list' })).then((h) => {
  // @ts-expect-error a validated list is frozen
  h.current().value.l.push('::1')
  // @ts-expect-error a validated list is frozen
  h.current().value.s.push('a')
})
const standard: StandardSchemaV1<unknown, { n: number }> = {
  '~standard': { version: 1, vendor: 't', validate: (value) => ({ value: value as { n: number } }) },
}
loader.load('plain.json', standard).then((h) => {
  const n: number = h.current().value.n
  return n
})
const reloads: Promise<readonly ReloadResult<unknown>[]> = loader.reload()

const err = new ConfigError('CONFIG_INVALID', 'bad', [{ file: 'a.ini', path: [], message: 'x' }])
const code: 'CONFIG_INVALID' | string = err.code
// @ts-expect-error not an error code
new ConfigError('NOPE', 'bad', [])

const env: string = envName('smtp.ini', ['main', 'port'])
const truth: boolean = v3True('yes')
const ini: unknown = parseIni('a.ini', 'a=1').value

export { v, wrong, inferred, mapped, reloads, code, env, truth, ini }
