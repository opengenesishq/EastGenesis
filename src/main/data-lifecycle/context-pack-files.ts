import { lstatSync, readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { contextPackPath } from '../agent/context-pack-persistence'

// writeDurableFileSync publishes .<target>.<pid>.<uuid>.tmp by renaming it.
const stagedPack = /^\.(.+\.json)\.\d+\.[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.tmp$/

/** A pack belongs to the runtime Session, never to the SDK ID or shared memory owner. */
export function contextPackFiles(root: string, sessionIds: Iterable<string>): string[] {
  const owners = new Map<string, string>()
  let directory: string | undefined
  for (const id of sessionIds) {
    const file = contextPackPath(resolve(root), id)
    directory ??= dirname(file)
    owners.set(basename(file), id)
  }
  if (!directory) return []
  const parent = lstatSync(directory, { throwIfNoEntry: false })
  if (!parent) return []
  if (parent.isSymbolicLink() || !parent.isDirectory()) throw new Error('Context Pack directory is not regular')

  const files: string[] = []
  for (const name of readdirSync(directory)) {
    const published = stagedPack.exec(name)?.[1] ?? name
    const owner = owners.get(published)
    if (!owner) continue
    const path = join(directory, name)
    const stat = lstatSync(path)
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Context Pack file is not regular')
    // An interrupted write may be truncated. Its exact durable filename still
    // identifies the owner, but never accept a contradictory stored identity.
    const data = readFileSync(path, 'utf8')
    try {
      const record = JSON.parse(data)
      if (record?.sessionId !== undefined && record.sessionId !== owner) {
        throw new Error('Context Pack Session identity mismatch')
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
    }
    files.push(path)
  }
  return files.sort()
}

export function purgeContextPackFiles(root: string, sessionIds: Iterable<string>): string[] {
  const files = contextPackFiles(root, sessionIds)
  for (const file of files) unlinkSync(file)
  return files
}
