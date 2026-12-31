# Changelog

The format is based on [Keep a Changelog](https://keepachangelog.com/).

### Unreleased

### [2.3.0] - 2026-12-31

- feat(schema): map, keys and wildcard sections

### [2.2.1] - 2026-12-30

- fix(schema): reload a changed Map or BlockList
- fix(ini): parse a continued line before a section header and at EOF

### [2.2.0] - 2026-12-08

- fix(schema): parse email with @haraka/email-address (#106)
- fix(watch): unref the reload debounce timer (#105)
- perf: cache a watched missing file

### [2.1.0] - 2026-12-07

- feat: add @haraka/config/schema (Haraka v4)
- change: one parser for config.get and schema
- feat: ini [policy] keys may contain =
- fix: strip a UTF-8 BOM from text configs
- fix: ini value regex was quadratic

### [2.0.1] - 2026-12-03

- dep(yaml): bump to 2.9.1
- fix: find the project config dir under any install
- fix: NODE_ENV=test only applies to this repo
- fix: refuse an ES module .js config
- feat: load .cjs configs
- fix(getDir): reject a path escape, not throw
- fix(getDir): allow a trailing undefined arg
- fix(types): DirOptions accepts booleans
- doc(README): set env before importing

### [2.0.0] - 2026-12-03

- change: publish as @haraka/config
- change: convert to ESM, require Node 24+
- change: exports map; no deep imports
- change(getDir): promise-only
- change: drop the readers' logger hooks
- feat: .d.ts generated from JSDoc
- doc(README): show the ESM import and getDir()

### [1.8.0] - 2026-10-02

- reload every reader of a config file (#98)
- rework file watching (#97)
- change: watch config dirs, plus files on the BSDs
- change: getDir() watches recursively on Linux too
- feat: a minutely pass reloads what events missed
- fix: macOS and the BSDs notice new files at once
- fix: reload configs when a missing dir appears
- fix: retry a watcher that failed to open
- fix: rewatch a config dir that was replaced
- fix: stop_watching() keeps a shared dir watcher
- fix: stop_watching() covers the overrides layer
- fix: get() and getDir() share a dir's watcher
- fix: reload a symlinked config on target change
- fix: reload a config read via its fallback file
- fix: reload when a dir event names no child file
- fix: log a watcher error, then reopen the watcher
- fix: reload every reader of a config file
- fix: key the config cache by type
- fix: apply no_watch per reader
- fix: parse a reloaded file once per slot
- fix: isolate a throwing reload callback
- fix: stop_watching() drops only its own readers

### [1.7.0] - 2026-09-02

- feat: a seeded property fuzzer in the test suite
- fix(security): give ini sections a null prototype
- fix(security): strip unsafe json/hjson/yaml keys
- fix(security): getDir() runs .js only if opted in
- fix(security): unknown config type throws
- fix(security): make the ini section regex linear
- change: get() returns a copy of plain data
- fix: getInt() honors the overrides layer
- fix: detect `+*.key` / `-*.key` wildcard booleans
- fix: read a file once when both layers share it
- fix: re-read a file requested under another type
- fix: re-typing a source drops its `!` overrides
- fix: empty `me` means hostname on Windows too
- fix: override replaces a non-mapping default
- fix: missing override ini keeps default booleans
- fix: non-mapping overrides replace, never merge
- fix: merging keeps non-plain .js exports intact
- fix: get() handles yaml alias cycles
- fix: merging keeps a root-level yaml alias intact
- fix: a default-only yaml cycle survives a merge
- fix: stop_watching() unqueues a pending directory
- fix: stop the enoent poller when idle
- fix: a watch event after close() no longer throws
- fix: the enoent poller ignores stale stat results
- fix: file watcher reloads with current read args
- fix: getDir() skips dangling links, breaks cycles
- fix: getDir() tolerates a dir vanishing mid-walk
- fix: getDir() on a missing dir leaves no slot
- doc: remove `no_cache`, never implemented
- remove: the readers' unused loadPromise
- refactor: list config types once in lib/types.js
- refactor: simplify the flat reader

### [1.6.3] - 2026-06-08

- fix: a missing list/data override doesn't wipe the default
- fix: typo overriden -> overridden
- boost qlty and coverage (#94)
- watch skips getDir slots (makes noise) (#93)

### [1.6.2] - 2026-05-24

- fix: watch non-existing directories quietly #92
- change: use Set for enoent files & dirs

### [1.6.1] - 2026-05-20

- feat: add stop_watching() so callers can close watchers
- fix: cache using full path names, to avoid name collisions
- fix: unref all sedation timers so node can exit
- fix: watch.dir accepts explicit parent dir (tmp, test dir, etc)
- fix: watch.dir2 tolerates a stale watchCb

### [1.6.0] - 2026-05-19

- feat: env-var driven config (#39) via opt-in `<name>.js` fallback
  - enabled with `HARAKA_JS_CONFIG=1`

### [1.5.2] - 2026-05-19

- fix(security): prevent prototype pollution in INI section/key names
- fix(security): confine relative config names to the config root
- fix: surface reload parse failures to the callback and logs
- doc: document `js` config format and its code-execution risk

### [1.5.1] - 2026-05-06

- fix: TypeError on yaml null values #85
- test: replace c8 with node:test --coverage

### [1.5.0] - 2026-03-04

- dep: replaced js-yaml with yaml
  - yaml supports v1.2
  - js-yaml is barely maintained, replacing it removes most vuln warnings
- test: replaced mocha with node --test
- test: added test/watch
- ci: updated ci, publish & release workflows

### [1.4.2] - 2025-01-08

- dep(eslint): upgrade 8 -> 9

### [1.4.1] - 2024-12-28

- ini: allow key with + character, to accept user+blah@domain.com #80

### [1.4.0] - 2024-05-12

- doc(README): fix hjson link (#78)
- config: fix json overrides (#77)

### [1.3.0] - 2024-05-02

- feat: getDir is now recursive

### [1.2.4] - 2024-04-26

- fix(watch): callback was losing context. Use explicit obj
- fix(reader): use path.sep instead of [\\/] to be more obvious

### [1.2.2] - 2024-04-24

- feat: getDir can parse different types of files in a dir
- feat: all file readers now have load and loadPromise, so that
  a feature like getDir can safely use the nicer promise API
- chore: require syntax, prefix node builtins with `node:`
- moved configfile -> lib/reader
- moved readers/ -> lib/readers
- refactored regex lib to lib/regex
- refactored watch functions into lib/watch
- es6
  - add several uses of `...` (spread operator / param collection)
  - replace `for i` with `for ... of`
  - consolidate all cases of type detection into configfile.getType
  - replace `new Promise` with async/await
  - use shortened array function syntax
- ci: update to shared haraka/.github
- dep: eslint-plugin-haraka -> @haraka/eslint-config
- lint: remove duplicate / stale rules from .eslintrc
- package.json: populate [files]
- deps: version bumps
- config: guard against prototype pollution

### [1.1.0] - 2022-05-27

- chore(ci): depend on shared GHA workflows
- chore(dep): eslint 6 -> 8
- chore(dep): mocha 8 -> 9

### 1.0.20 - 2021-09-01

- chore(dep): update YAML 3.13 -> 4.1 (#65)

### 1.0.19 - 2021-06-10

- configfile: disable watch dir when platform not mac or win
- configfile: convert to es6 class
- configfile.read_dir: promisify
- configfile: use simpler es6 `for..in` and `for..of`
- getDir tests, use os.EOL for comparison

### 1.0.18 - 2019-10-11

- add support for loading `.js` configurations

### 1.0.17 - 2018-12-19

- refactor ./config.js as an es6 class
- update README syntax and improve formatting
- use path.resolve instead of ./dir/file (2x)
- watch: recursive=true
- permit retrieval of fully qualified path

### 1.0.16 - 2018-11-02

- remove trailing ; from function declarations
- add config.getInt(filename, default_value)

### 1.0.15 - 2017-09-21

- additional test for 'missing json loads yaml'
- modify get_path_to_config_dir regex to also match windows paths
- add tests for get_path_to_config_dir
- configs w/o .ext or declared type default to flat
- add test for json/yaml !filename overloads

### 1.0.14 - 2017-09-19

- add \_\_dirname/../../config to config_dir_candidates for haraka/Haraka/tests/\*
- sync process.env.HARAKA_TEST_DIR from haraka/Haraka/config
- eslint no-var updates #25

### 1.0.13 - 2017-06-16

- lint updates for eslint 4

### 1.0.12 - 2017-05-21

- unref() the setInterval so that Haraka can gracefully exit

### 1.0.11 - 2017-03-04

- add config.getDir, loads all files in a directory

### 1.0.10 - 2017-02-05

- log error vs throw on bad YAML
- fix appveyor badge URL

### 1.0.9 - 2017-01-27

- config cache fix (see haraka/Haraka#1738)
- config: add overrides handling (sync with Haraka)
- configfile: add win64 watching (sync with Haraka)
- remove grunt
- use haraka-eslint plugin (vs local copy of .eslintrc)
- lint updates

### 1.0.8 - 2017-01-02

- version bump, lint updates & sync
- lint fixes

### 1.0.7 - 2016-11-17

- update tests for appveyor (Windows) compatibility #9

### 1.0.6 - 2016-11-10

- handle invalid .ini lines properly (skip them)

### 1.0.5 - 2016-10-25

- do not leave behind a `*` section in config (due to wildcard boolean)

### 1.0.3

- added wildcard boolean support
- reduce node required 4.3 -> 0.10.43

[1.1.0]: https://github.com/haraka/haraka-config/releases/tag/1.1.0
[1.2.0]: https://github.com/haraka/haraka-config/releases/tag/v1.2.0
[1.2.1]: https://github.com/haraka/haraka-config/releases/tag/v1.2.1
[1.2.2]: https://github.com/haraka/haraka-config/releases/tag/v1.2.2
[1.2.3]: https://github.com/haraka/haraka-config/releases/tag/v1.2.3
[1.2.4]: https://github.com/haraka/haraka-config/releases/tag/v1.2.4
[1.3.0]: https://github.com/haraka/haraka-config/releases/tag/v1.3.0
[1.4.0]: https://github.com/haraka/haraka-config/releases/tag/v1.4.0
[1.4.1]: https://github.com/haraka/haraka-config/releases/tag/v1.4.1
[1.4.2]: https://github.com/haraka/haraka-config/releases/tag/v1.4.2
[1.5.0]: https://github.com/haraka/haraka-config/releases/tag/v1.5.0
[1.5.1]: https://github.com/haraka/haraka-config/releases/tag/v1.5.1
[1.5.2]: https://github.com/haraka/haraka-config/releases/tag/v1.5.2
[1.6.0]: https://github.com/haraka/haraka-config/releases/tag/v1.6.0
[1.6.1]: https://github.com/haraka/haraka-config/releases/tag/v1.6.1
[1.6.2]: https://github.com/haraka/haraka-config/releases/tag/v1.6.2
[1.6.3]: https://github.com/haraka/haraka-config/releases/tag/v1.6.3
[1.7.0]: https://github.com/haraka/haraka-config/releases/tag/v1.7.0
[1.8.0]: https://github.com/haraka/haraka-config/releases/tag/v1.8.0
[2.0.0]: https://github.com/haraka/haraka-config/releases/tag/v2.0.0
[2.0.1]: https://github.com/haraka/haraka-config/releases/tag/v2.0.1
[2.1.0]: https://github.com/haraka/haraka-config/releases/tag/v2.1.0
[2.2.0]: https://github.com/haraka/haraka-config/releases/tag/v2.2.0
