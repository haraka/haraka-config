# @haraka/config

[![Build][ci-img]][ci-url] [![Cover][cov-img]][cov-url] [![Qlty][qlty-img]][qlty-url]

Haraka config file loader, parser, and watcher.

# Config Files

## Config file type/formats

Haraka's config loader can load several types of configuration files.

- value - load a flat file containing a single value (default)
- ini - load an ini file
- json - load a json file
- hjson - load a hjson file
- yaml - load a yaml file
- list - load a flat file containing a list of values
- data - load a flat file containing a list, keeping comments and whitespace.
- binary - load a binary file into a Buffer
- js - `require()` a JavaScript module and use its export as config

See the [File Formats](#file_formats) section below for a more detailed
explanation of each of the formats.

> Security note: a `js` config is executed, not parsed — loading it runs
> the module's code. There is also an opt-in `<name>.js` fallback for
> missing files (env var `HARAKA_JS_CONFIG=1`). See [JS Files](#js-files)
> for the env-var use case, the shape contract, and the security
> implications of the fallback.

# Usage

```js
// From within a plugin:
const cfg = this.config.get(name, [type], [callback], [options])
```

This will load the file config/rambling.paths in the Haraka directory.

`name` is normally a filename in the config/ directory, not a full path.
For example:

```js
const cfg = this.config.get('rambling.paths', 'list')
```

A relative `name` is confined to the config directory: a name containing
`..` that would resolve outside the config root is rejected. An explicit
absolute path (e.g. `/etc/services`) is still accepted as a deliberate
opt-in.

`type` can be any of the types listed above.

If the file name has an `.ini`, `.json` or `.yaml` suffix,
the `type` parameter can be omitted.

`callback` is an optional callback function that will be called when
an update is detected on the file after the configuration cache has been
updated by re-reading the file. Use this to refresh configuration
variables within your plugin.

If the changed file fails to parse, the previously loaded config stays in
effect and the callback is invoked with the parse `Error` as its first
argument (it is called with no argument on success). The file continues to
be watched, so correcting it triggers another reload. Example:

```js
exports.register = function () {
  this.loginfo('register called')
  this.load_my_plugin_ini()
}

exports.load_my_plugin_ini = function () {
  this.cfg = this.config.get('my_plugin.ini', () => {
    // This closure is run a few seconds after my_plugin.ini changes
    // Re-run the outer function again
    this.load_my_plugin_ini()
  })
  this.loginfo(`cfg=${JSON.stringify(this.cfg)}`)
}

exports.hook_connect = function (next, connection) {
  // this.cfg here will be kept updated
}
```

The `options` object can accepts the following keys:

- `no_watch` (default: false) - prevents Haraka from watching for updates.
- `booleans` (default: none) - for .ini files, this allows specifying boolean type keys. Default true or false can be specified.

Outside a plugin, import the loader:

```js
import config from '@haraka/config'

const smtp = config.get('smtp.ini')
```

The config directory is chosen when the module loads, from `HARAKA` and `NODE_ENV`. Static imports load before the importing module's code runs, so set those before it: in the environment, in a `--import` preload, or ahead of a dynamic `await import('@haraka/config')`.

`getDir(name, [options])` reads every file in a config directory, recursively. It returns a promise of `{ path, data }` entries, each parsed by its extension, or as `options.type`. `options.watchCb` is called when a file in the directory changes.

```js
const certs = await config.getDir('tls', { type: 'binary' })
```

## <a name="overrides">Default Config and Overrides</a>

The config loader supports dual config files - a file containing defaults,
and another user installed file containing overrides. The default configs
reside:

- Haraka: within the config directory in the Haraka install (where `npm i`
  installed Haraka)
- NPM plugins - inside the module/config directory

Config files with overrides are **always** installed in the Haraka config
directory, which you specified when you ran `haraka -i`.

Overrides work in the following manner:

- For `json`, `ini` and `yaml` config, values are overridden on a deep key by key basis.
- For every other config format, an override file replaces the entire config.
- If `smtp.json` or `smtp.yaml` exist, their contents will be loaded before all other config files. You can make use of [JSON Overrides](#json-overrides) here for a single file config.

## Examples

1. a plugin installed as a module (or a core Haraka plugin) loads a `list` config
   from their own `config/plugin_name` file. That list can be completely overridden
   by a non-empty file called `config/plugin_name` in the Haraka local install directory.

2. a plugin using default config from `config/plugin_name.ini` can be overridden
   on a key-by-key basis. A default `plugin_name.ini` might contain:

```ini
toplevel1=foo
toplevel2=bar

[subsection]
sub1=something
```

And the local `plugin_name.ini` might contain:

```ini
toplevel2=blee

[subsection]
sub2=otherthing
```

This would be the equivalent of loading config containing:

```ini
toplevel1=foo
toplevel2=blee

[subsection]
sub1=something
sub2=otherthing
```

This allows plugins to ship a default config and users can override
values on a key-by-key basis.

# <a name="file_formats">File Formats</a>

## Ini Files

[INI files](https://en.wikipedia.org/wiki/INI_file) are key=value pairs, with optional [sections]. A typical example:

```ini
first_name=Matt
last_name=Sergeant

[job]
title=Senior Principal Software Engineer
role=Architect

[projects]
haraka
qpsmtpd
spamassassin
```

That produces the following Javascript object:

```js
{
    main: {
        first_name: 'Matt',
        last_name: 'Sergeant'
    },
    job: {
        title: 'Senior Principal Software Engineer',
        role: 'Architect'
    },
    projects: {
        haraka: undefined,
        qpsmtpd: undefined,
        spamassassin: undefined,
    }
}
```

Items before any `[section]` marker are in the implicit `[main]` section.

Some values on the right hand side of the equals are converted:

- integers are converted to integers
- floats are converted to floats.

The key=value pairs support continuation lines using the backslash "\" character.

The `options` object allows you to specify which keys are boolean:

```js
{
  booleans: ['reject', 'some_true_value']
}
```

On the options declarations, key names are formatted as section.key.
If the key name does not specify a section, it is presumed to be `[main]`.

Declaring booleans ensures that values are converted as boolean when parsed, and supports the following options for boolean values:

```
true, yes, ok, enabled, on, 1
```

Anything else is treated as false.

To default a boolean as true (when the key is undefined or the config file is
missing), prefix the key with +:

```js
{
  booleans: ['+reject']
}
```

For completeness the inverse is also allowed:

```js
{
  booleans: ['-reject']
}
```

Lists are supported using this syntax:

```ini
hosts[] = first_host
hosts[] = second_host
hosts[] = third_host
```

which produces this javascript array:

<!-- prettier-ignore -->
```js
['first_host', 'second_host', 'third_host']
```

In a `[policy]` section a key may hold one `=`, as in `mfrom=fail = reject`;
the first `=` separates it from the value.

## Flat Files

Flat files are simply either lists of values separated by \n or a single value in a file on its own. Qmail or qpsmtpd users will be familiar with this format. Lines starting with '#' and blank lines will be ignored unless the type is specified as 'data', however even then line endings will be stripped.

## JSON Files

These are as you would expect, and return an object as given in the file.

If a requested .json or .hjson file does not exist then the same file will be checked for with a .yaml extension and that will be loaded instead. This is done because YAML files are far easier for a human to write.

### <a name="json-overrides">JSON Overrides</a>

You can use JSON, HJSON or YAML files to override any other file by prefixing the outer variable name with a `!` e.g.

```js
{
  "!smtpgreeting": ['this is line one', 'this is line two'],
  "!smtp.ini": {
    main: {
      nodes: 0,
    },
    headers: {
      max_lines: 1000,
      max_received: 100,
    },
  },
  "!custom-plugin.yaml": {
    secret: 'example',
  },
}
```

If the config/smtpgreeting wasn't loaded before, then this value would replace it. Since `smtp.json` is always loaded first, it can be used to override existing config files.

NOTE: You must ensure that the data type (e.g. Object, Array or String) for the replaced value is correct. This cannot be done automatically.

## Hjson Files

Hjson is a syntax extension to JSON. It is intended to be used like a user interface for humans, to read and edit before passing the JSON data to the machine. That means you can use it to parse JSON files but it is not intended as a replacement.

You can check [Hjson's homepage](https://hjson.github.io/) to get familiar with it and you can [try out its syntax](https://hjson.github.io/try.html).

Main features:

- Comments
- Optional quotes
- Optional commas
- Heredoc

Example syntax

```hjson
{
  # specify rate in requests/second (because comments are helpful!)
  rate: 1000

  // prefer c-style comments?
  /* feeling old fashioned? */

  # did you notice that rate does not need quotes?
  hey: look ma, no quotes for strings either!

  # best of all
  notice: []
  anything: ?

  # yes, commas are optional!
}
```

NOTE: Hjson can be also replaced by a YAML configuration file. You can find more on this issue under JSON section.

## YAML Files

As per JSON files above but in YAML format.

## JS Files

A `.js` config is a CommonJS module that is `require()`d; its `module.exports`
becomes the config value. In a directory whose `package.json` sets
`"type": "module"`, name it `.cjs`: an ES module config is refused. Because it is code, it can compute config at load
time — most usefully from `process.env`, (issue #39).

```js
// config/host_list.js
module.exports = (process.env.HARAKA_HOST_LIST || '').split(/\s+/).filter(Boolean)
```

### `<name>.js` fallback (opt-in)

So that environment-driven config works, when `HARAKA_JS_CONFIG=1` is enabled
a missing config file falls back to `<name>.js`. For `host_list.ini` the fallback
is `host_list.ini.js`.

The `.js` module must export the structure the caller's `type` expects — an array for `list`, a scalar for `value`, the section/key object an `ini` consumer expects, etc. No coercion is performed.

> Security note: a `js` config is **executed, not parsed** — loading it runs
> the module's code. Only enable this where the config directory is trusted.

# Schema API

`@haraka/config/schema` is Haraka v4's config loader: typed schemas,
validated immutable snapshots, env and secret references, and hot reload.
It reads files with the same parser as `config.get()`, and importing it
does not load the `config` singleton.

```js
import { createConfigLoader, schema } from '@haraka/config/schema'

const smtp = schema({
  main: {
    port: 'int=25',
    listen: 'list<cidr>?',
    idle: 'duration=5m',
    max_bytes: { type: 'bytes', default: '25MB', restart: true },
  },
  tls: { enabled: 'bool=false', key: 'secret?' },
})

const loader = createConfigLoader({ kind: 'directory', dir: '/etc/haraka/config', watch: true }, logger)
const handle = await loader.load('smtp.ini', smtp)
handle.current().value.main.port // 25, a number
handle.subscribe((next, prev) => {})
```

- A field is `type`, `type=default` or `type?` (optional, `null` when unset),
  or the object form `{ type, default, optional, description, min, max, env, restart }`.
  Types: `string`, `int`, `number`, `bool`, `duration` (`250ms`, `30s`, `5m`,
  `2h`, `90d` or seconds; the value is ms), `bytes` (`64KB`, `25MB`, `1GiB`),
  `secret`, `ip`, `cidr`, `host`, `email`, `url`, `path`, `list`,
  `list<type>`, `enum:a|b`. `Infer<typeof shape>` is the value type.
- A section can hold data keyed by name instead of fields. A missing section
  is empty. None of these has a default, `?`, env name or `restart`, so env
  variables cannot set them.
  - `map<type>`: every key is an entry of a null-prototype object, checked like
    a field of `type` (`routes.<key>` in an error). Takes any scalar type; the
    object form `{ type: 'map<int>', min, max, description }` bounds the values.
  - `keys`: the keys of a section as a `readonly string[]`, deduplicated. An
    ini line `key` has no `=`; `key = x` counts too. In json and yaml it is an
    array of strings or an object whose keys are taken.
  - `'*'`: the fields of every section the file has that no other entry
    declares, such as one section per domain. They are returned under their own
    names, and `Infer` adds an index signature next to the declared keys. An
    empty ini `main` section is skipped. A `secret` under `*` is listed in
    `secrets` with `*` for the section name. The index signature also covers
    the declared keys, so a hand-built value needs a cast through `unknown`,
    and a lookup by a `string` variable is typed as the wildcard section.

  ```js
  const mail = schema({
    main: { port: 'int=25' },
    routes: 'map<ip>', // [routes]  a@b.test = 10.0.0.1
    limits: { type: 'map<int>', min: 1 }, // [limits]  example.com = 100
    ignored_ods: 'keys', // [ignored_ods]  one-key-per-line
    '*': { max: 'int=10', relay: 'bool=false' }, // [example.com]  max = 5
  })
  // { main, routes: { 'a@b.test': '10.0.0.1' }, ignored_ods: ['x'], 'example.com': { max: 5, relay: true } }
  ```

- `schema()` returns a [Standard Schema](https://standardschema.dev) with
  `toJSONSchema()`. A malformed shape throws `ConfigError` `CONFIG_SCHEMA`.
- A value of `${env:NAME}`, `${env:NAME:-fallback}` or `${file:/path}` is
  resolved at load.
- Precedence: env > file > schema default. The env name is
  `HARAKA_<FILE>__<SECTION>__<KEY>` (`envName('smtp.ini', ['main', 'port'])`
  is `HARAKA_SMTP__MAIN__PORT`); a field's `env` replaces it. An env value
  replaces the file value unresolved, and is never itself a reference.
- `load(file, schema, { format, optional, defaultsDir })` rejects with a
  `ConfigError` (`CONFIG_NOT_FOUND`, `CONFIG_PARSE`, `CONFIG_INVALID`,
  `CONFIG_REF_UNRESOLVED`). A missing file is schema defaults unless
  `optional: false`; an unreadable file or a yaml alias cycle is
  `CONFIG_PARSE`. `defaultsDir` is a plugin's own config directory that the
  install's file merges over, key by key. It is re-read on every reload but
  not watched: it changes with the plugin package, which needs a restart.
- `reload([file])` resolves to `swapped`, `unchanged`, `kept-old` (the file is
  invalid and the old snapshot stays live) or `restart-required` (only
  `restart` fields changed). With `watch: true` this happens on file changes.
  A subscriber that throws is logged and does not stop the others.
- `raw(file, format)` is a schema-less read. Unlike `config.get()`, it keeps
  ini values as strings, and an unsafe key or invalid line rejects with
  `CONFIG_PARSE` where `config.get()` logs and skips it.
- Library mode: `{ kind: 'objects', objects: { smtp: {...} }, env: false }`
  validates plain objects instead of files.
- Also exported: `preprocess(schema, map)` (validate a mapped input, e.g. a v3
  key under a new name), `v3True` (the ini boolean test above), `parseIni`,
  `parseList`, `fsWatchDir`, and the types.

# Reloading/Caching

Haraka automatically reloads configuration files, but this only works if whatever is looking at that config re-calls config.get() to retrieve the new config. Providing a callback in the config.get() call is the most efficient method to do this.

Configuration files are watched for changes using filesystem events which are inexpensive. Due to caching, calling config.get() is normally a lightweight process. A missing file is cached too: until its watcher sees the file appear, config.get() returns the empty value without touching the filesystem. A file read with `no_watch`, or with watching off, is looked for on every call until it exists.

Haraka watches the directory containing each config file it has read, so a file that is created later is noticed as soon as it appears. On the BSDs, where directory events do not report writes, each config file is also watched directly. Once a minute, a reconcile pass re-checks every watched directory and config file: a directory that did not exist yet is watched once it appears, and a change that produced no event, such as a symlinked certificate being re-pointed or an edit inside a getDir() directory on the BSDs, is picked up within the minute.

Haraka reads a number of configuration files at startup. Any files read in a plugins register() function are read _before_ Haraka drops privileges. Be sure that Haraka's user/group has permission to read these files else Haraka will be unable to read updates after they change.

# Fuzzing

`test/fuzz.js` is a seeded property fuzzer over the parsers, the override merge
and copy, path confinement, and the regex patterns. `npm test` runs a short pass
of it; `npm run fuzz` runs a long one. A failure prints a command that replays
that single iteration:

```sh
FUZZ_SEED=<seed> FUZZ_ONLY=<target> FUZZ_START=<iteration> FUZZ_ITERATIONS=1 node --test test/fuzz.js
```

`FUZZ_ITERATIONS` (per target), `FUZZ_ONLY=ini,flat,...`, and `FUZZ_SLOW_MS` tune a run.

[ci-img]: https://github.com/haraka/haraka-config/actions/workflows/ci.yml/badge.svg
[ci-url]: https://github.com/haraka/haraka-config/actions/workflows/ci.yml
[cov-img]: https://codecov.io/github/haraka/haraka-config/coverage.svg
[cov-url]: https://codecov.io/github/haraka/haraka-config
[qlty-img]: https://qlty.sh/gh/haraka/projects/haraka-config/maintainability.svg
[qlty-url]: https://qlty.sh/gh/haraka/projects/haraka-config
