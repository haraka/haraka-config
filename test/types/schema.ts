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

const sections = {
  main: { port: 'int=25' },
  routes: 'map<ip>',
  limits: { type: 'map<int>', min: 1 },
  ignored_ods: 'keys',
  '*': { max: 'int=10', relay: 'bool=false', users: 'map<string>' },
} as const satisfies Shape

type Sections = Infer<typeof sections>
declare const sec: Sections
const secPort: number = sec.main.port
const secRoute: string | undefined = sec.routes['a@b.test']
const secLimit: number | undefined = sec.limits.x
const secKeys: readonly string[] = sec.ignored_ods
const domainMax: number = sec['example.com'].max
const domainRelay: boolean = sec['example.com'].relay
const domainUser: string | undefined = sec['example.com'].users.bob
// @ts-expect-error a limit is a number
const badLimit: string = sec.limits.x
// @ts-expect-error a map is read-only
sec.routes['a'] = 'b'
// @ts-expect-error keys are frozen
sec.ignored_ods.push('x')
// @ts-expect-error a domain has no such field
sec['example.com'].nope
// @ts-expect-error not a scalar type
const badMap = { r: 'map<nope>' } as const satisfies Shape
// @ts-expect-error a map takes no default
const mapDefault = { r: 'map<int>=1' } as const satisfies Shape
// a hand-built value needs a cast through unknown: the index signature also covers the declared keys
type Hand = Infer<{ readonly main: { readonly port: 'int=25' }; readonly '*': { readonly max: 'int=10' } }>
// @ts-expect-error not assignable
const handBuilt: Hand = { main: { port: 25 }, 'a.test': { max: 10 } }
// @ts-expect-error not castable directly
const directCast = { main: { port: 25 }, 'a.test': { max: 10 } } as Hand
const castBuilt = { main: { port: 25 }, 'a.test': { max: 10 } } as unknown as Hand
declare const domainName: string
// a lookup by a string variable is typed as the wildcard section
const byName: { readonly max: number; readonly relay: boolean } = sec[domainName]
const nested: Infer<{ readonly domains: { readonly '*': 'keys' } }> = { domains: { 'a.test': ['x'] } }
const onlyWildcard: Infer<{ readonly '*': { readonly n: 'int' } }> = { 'a.test': { n: 1 } }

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

export {
  secPort,
  secRoute,
  secLimit,
  secKeys,
  domainMax,
  domainRelay,
  domainUser,
  badLimit,
  badMap,
  mapDefault,
  nested,
  onlyWildcard,
  handBuilt,
  directCast,
  castBuilt,
  byName,
  v,
  wrong,
  inferred,
  mapped,
  reloads,
  code,
  env,
  truth,
  ini,
}
