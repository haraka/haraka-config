import fs from 'node:fs'

import { parseStructured } from '../parse.js'

export const load = (name, type) => {
  const { value, issues } = parseStructured(name, type, fs.readFileSync(name, 'UTF-8'))
  for (const issue of issues) console.log(`${issue.message} in config file '${name}'`)
  return value
}

export const empty = () => ({})
