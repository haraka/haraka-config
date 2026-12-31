/**
 * @import { StandardSchemaV1 } from '@standard-schema/spec'
 * @import { ConfigIssue } from '../parse.js'
 */

/**
 * `duration` is milliseconds from `250ms`, `30s`, `5m`, `2h`, `90d` or bare
 * seconds; `bytes` takes `512`, `64KB`, `1GiB` (binary multiples); `cidr`
 * takes a prefix or a bare address; `secret` values are listed for redaction.
 * @typedef {'string' | 'int' | 'number' | 'bool' | 'duration' | 'bytes' | 'secret' | 'ip' | 'cidr' | 'host' | 'email' | 'url' | 'path'} ScalarType
 */

/** @typedef {'list' | `list<${ScalarType}>`} ListType */
/** @typedef {`enum:${string}`} EnumType */
/** @typedef {ScalarType | ListType | EnumType} FieldType */

/**
 * `type`, `type=default` or `type?` (optional, null when unset).
 * @typedef {FieldType | `${FieldType}=${string}` | `${FieldType}?`} FieldString
 */

/**
 * The object form, when a field needs docs, bounds or an explicit env name.
 * `env` replaces the derived `HARAKA_<FILE>__<SECTION>__<KEY>` name. A change
 * to a `restart` field needs a restart: reload keeps the old value and reports it.
 * @template {FieldType} [T=FieldType]
 * @typedef {{
 *   readonly type: T,
 *   readonly default?: unknown,
 *   readonly optional?: boolean,
 *   readonly description?: string,
 *   readonly min?: number,
 *   readonly max?: number,
 *   readonly env?: string,
 *   readonly restart?: boolean,
 * }} FieldDef
 */

/** @typedef {FieldString | FieldDef} Field */

/** @typedef {`map<${ScalarType}>`} MapType */

/**
 * A section that is data, not fields. `map<T>`: every key is an entry of a
 * `Record<string, T>` and a value is checked like a field of type `T`. `keys`:
 * the keys of a bare-key section (ini `key` with no `=`), or an array of
 * strings, as a `readonly string[]` without duplicates. A missing section is
 * empty. These have no default, `?`, env name or `restart`.
 * @typedef {'keys' | MapType} SectionType
 */

/**
 * The object form of a section type: `description`, and `min` and `max` for a map's values.
 * @typedef {{ readonly type: MapType, readonly description?: string, readonly min?: number, readonly max?: number }
 *   | { readonly type: 'keys', readonly description?: string }} SectionDef
 */

/**
 * A section holds fields, sections, or data sections. A `'*'` entry is the
 * shape of every section the file has that no other entry declares.
 * @typedef {{ readonly [key: string]: Field | SectionType | SectionDef | Shape }} Shape
 */

/**
 * @template {string} T
 * @typedef {T extends 'int' | 'number' | 'duration' | 'bytes' ? number : T extends 'bool' ? boolean : string} ScalarValue
 */

/**
 * @template {string} S
 * @typedef {S extends `${infer A}|${infer B}` ? A | Split<B> : S} Split
 */

/**
 * @template {string} T
 * @typedef {T extends `enum:${infer Values}` ? Split<Values> : T extends 'list' ? readonly string[] : T extends `list<${infer S}>` ? readonly ScalarValue<S>[] : ScalarValue<T>} TypeValue
 */

/**
 * @template F
 * @typedef {F extends `${infer T}=${string}` ? TypeValue<T> : F extends `${infer T}?` ? TypeValue<T> | null : F extends FieldType ? TypeValue<F> : F extends { readonly type: infer T extends string; readonly optional: true } ? TypeValue<T> | null : F extends { readonly type: infer T extends string } ? TypeValue<T> : never} FieldValue
 */

/**
 * @template N
 * @typedef {N extends 'keys' | { readonly type: 'keys' } ? readonly string[] : N extends `map<${infer T}>` | { readonly type: `map<${infer T}>` } ? { readonly [key: string]: ScalarValue<T> } : never} CollectionValue
 */

/**
 * @template N
 * @typedef {N extends SectionType | { readonly type: SectionType } ? CollectionValue<N> : N extends { readonly type: FieldType } ? FieldValue<N> : N extends Shape ? Infer<N> : FieldValue<N>} NodeValue
 */

/**
 * The validated config type a shape describes. An object whose `type` is a
 * field type is a field, so a section key named `type` uses the object form:
 * `{ type: { type: 'string' } }`. A `'*'` entry adds an index signature, as an
 * intersection so a declared key keeps its own type.
 * @template {Shape} S
 * @typedef {{ readonly [K in keyof S as K extends '*' ? never : K]: NodeValue<S[K]> } & ('*' extends keyof S ? { readonly [section: string]: NodeValue<S['*']> } : unknown)} Infer
 */

/** @typedef {'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean' | 'null'} JsonType */

/**
 * The subset of JSON Schema 2020-12 that `toJSONSchema()` emits.
 * @typedef {{
 *   readonly $schema?: 'https://json-schema.org/draft/2020-12/schema',
 *   readonly $id?: string,
 *   readonly title?: string,
 *   readonly description?: string,
 *   readonly type?: JsonType | readonly JsonType[],
 *   readonly properties?: Readonly<Record<string, JsonSchema>>,
 *   readonly additionalProperties?: boolean | JsonSchema,
 *   readonly required?: readonly string[],
 *   readonly items?: JsonSchema,
 *   readonly enum?: readonly unknown[],
 *   readonly default?: unknown,
 *   readonly minimum?: number,
 *   readonly maximum?: number,
 *   readonly pattern?: string,
 *   readonly format?: string,
 *   readonly writeOnly?: boolean,
 *   readonly 'x-haraka-env'?: string,
 *   readonly 'x-haraka-restart'?: boolean,
 * }} JsonSchema
 */

/**
 * A compiled shape: a Standard Schema whose validation coerces ini strings,
 * fills defaults and returns frozen values.
 * @template T
 * @typedef {StandardSchemaV1<unknown, T> & {
 *   readonly shape: Shape,
 *   readonly secrets: readonly (readonly string[])[],
 *   toJSONSchema(opts?: { readonly id?: string, readonly title?: string }): JsonSchema,
 * }} ConfigSchema
 */

/**
 * A whole value of `${env:NAME}`, `${env:NAME:-fallback}` or `${file:/path}`.
 * @typedef {`\${env:${string}}` | `\${file:${string}}`} ValueRef
 */

/**
 * File refs are `watched` like a config file.
 * @typedef {{ readonly ref: ValueRef, readonly kind: 'env' | 'file', readonly target: string, readonly watched: boolean }} ResolvedRef
 */

/**
 * Precedence for every key: env > file (or object) > schema default.
 * @typedef {'env' | 'file' | 'object' | 'default'} ValueSource
 */

/** @typedef {'ini' | 'json' | 'yaml' | 'list' | 'value' | 'data' | 'binary'} ConfigFormat */

/**
 * `CONFIG_SCHEMA`: the schema itself is malformed (unknown field type, bad default).
 * @typedef {'CONFIG_NOT_FOUND' | 'CONFIG_PARSE' | 'CONFIG_INVALID' | 'CONFIG_REF_UNRESOLVED' | 'CONFIG_SCHEMA'} ConfigErrorCode
 */

/**
 * An immutable, validated config value. A reload makes a new snapshot and
 * never mutates an old one. `version` increases by one per swap; `sources`
 * is keyed by dotted path.
 * @template T
 * @typedef {{
 *   readonly name: string,
 *   readonly value: Readonly<T>,
 *   readonly version: number,
 *   readonly loadedAt: number,
 *   readonly sources: ReadonlyMap<string, ValueSource>,
 *   readonly refs: readonly ResolvedRef[],
 * }} ConfigSnapshot
 */

/**
 * `kept-old`: the new file failed parsing, validation or ref resolution, and
 * the old snapshot stays live. `restart-required`: only `restart` fields changed.
 * @template T
 * @typedef {{ readonly status: 'swapped', readonly snapshot: ConfigSnapshot<T>, readonly changed: readonly string[] }
 *   | { readonly status: 'unchanged', readonly snapshot: ConfigSnapshot<T> }
 *   | { readonly status: 'kept-old', readonly snapshot: ConfigSnapshot<T>, readonly issues: readonly ConfigIssue[] }
 *   | { readonly status: 'restart-required', readonly snapshot: ConfigSnapshot<T>, readonly fields: readonly string[] }} ReloadResult
 */

/**
 * `subscribe` is called after each swap, never for kept-old, and returns an
 * unsubscribe function.
 * @template T
 * @typedef {{
 *   current(): ConfigSnapshot<T>,
 *   subscribe(onSwap: (next: ConfigSnapshot<T>, prev: ConfigSnapshot<T>) => void): () => void,
 * }} ConfigHandle
 */

/**
 * `format` defaults by file extension. `optional` (default true): a missing
 * file is schema defaults; false makes it CONFIG_NOT_FOUND. `defaultsDir`: a
 * plugin's own config dir; the install's file merges over it, key by key. It
 * is re-read on each reload, not watched.
 * @typedef {{ readonly format?: ConfigFormat, readonly optional?: boolean, readonly defaultsDir?: string }} LoadOptions
 */

/**
 * One plain object per config file, keyed by file name without extension.
 * @typedef {Readonly<Record<string, unknown>>} LibraryConfig
 */

/**
 * `pollMs` (default 10 s, 0 turns it off): how often held files are stat()ed
 * as a safety net for events the OS dropped.
 * @typedef {{ readonly kind: 'directory', readonly dir: string, readonly watch: boolean, readonly debounceMs?: number, readonly pollMs?: number }
 *   | { readonly kind: 'objects', readonly objects: LibraryConfig, readonly env: boolean }} ConfigSourceSpec
 */

/**
 * `load` fails with ConfigError; later reloads keep the old snapshot on a bad
 * file. Any Standard Schema loads; one that is not a ConfigSchema has no
 * restart fields, and env overrides apply to the leaves present in the file.
 * `raw` is a schema-less read of the same files, on the same watcher.
 * @typedef {{
 *   load<T>(file: string, schema: StandardSchemaV1<unknown, T>, opts?: LoadOptions): Promise<ConfigHandle<T>>,
 *   raw(file: string, format: ConfigFormat): Promise<unknown>,
 *   reload(file?: string): Promise<readonly ReloadResult<unknown>[]>,
 *   close(): Promise<void>,
 * }} ConfigLoader
 */

/**
 * @typedef {{
 *   child(context: { readonly scope: 'config', readonly origin: 'config' }): ConfigLogger,
 *   info(msg: string): void,
 *   warn(msg: string): void,
 *   error(msg: string): void,
 * }} ConfigLogger
 */

/** @typedef {(source: ConfigSourceSpec, log: ConfigLogger) => ConfigLoader} ConfigLoaderFactory */

/** @typedef {Readonly<Record<string, string | undefined>>} Env */

/**
 * A directory watch: `onEvent` on any change in it, `onError` when the watch fails.
 * @typedef {(dir: string, onEvent: () => void, onError: (err: Error) => void) => { close(): void }} WatchDir
 */

/**
 * Test and embedding seams; the defaults are process.env, Date.now and fsWatchDir.
 * @typedef {{ readonly env?: Env, readonly now?: () => number, readonly watch?: WatchDir }} LoaderSeams
 */

export {}
