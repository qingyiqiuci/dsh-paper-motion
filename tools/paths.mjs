import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const pageUrl = (rel) => pathToFileURL(path.join(ROOT, rel)).href
export const shotPath = (name) => path.join(ROOT, 'shots', name)
