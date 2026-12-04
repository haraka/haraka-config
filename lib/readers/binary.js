import fs from 'node:fs'

export const load = (name) => {
  return fs.readFileSync(name)
}

export const empty = () => {
  return null
}
