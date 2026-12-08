import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const made = new Set()
process.once('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true })
})

// a fresh directory under the OS temp dir, removed when the process exits
export function tmpDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `haraka-config-${prefix}-`))
  made.add(dir)
  return dir
}

// writes a tree of files given as { 'a/b.ini': 'text' }
export function writeTree(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), text)
  }
}

// a logger with only the calls the loader makes, keeping each line with its bound context
export function recordingLog(lines = [], context = {}) {
  const at = (level) => (msg) => void lines.push({ level, msg, ...context })
  return {
    child: (more) => recordingLog(lines, { ...context, ...more }),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
  }
}
