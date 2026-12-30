import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeDurableFile, writeDurableFileSync } from '../durable-file'
import type { ProviderHealthStorageIssue } from '../../shared/types'
import type { ProviderHealth, ProviderHealthFile } from '../providerHealth'

// The app registers its writer at startup and drains the queue after engines and
// the gateway stop. A profile switch cannot redirect an earlier in-flight write.
const active = new Set<Promise<void>>()

export async function flushProviderHealth(): Promise<void> {
  while (active.size) await Promise.all([...active])
}

function digest(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

function readRecord(file: string): Buffer | null {
  for (let attempt = 0; ; attempt++) {
    try {
      const info = lstatSync(file, { throwIfNoEntry: false })
      if (!info) return null
      if (!info.isFile() || info.nlink !== 1) throw new Error('Unexpected provider health record')
      return readFileSync(file)
    } catch (error) {
      // One immediate retry for a temporary reader conflict, no sleep on the main thread.
      const code = (error as NodeJS.ErrnoException)?.code
      if (attempt || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export class HealthHistory {
  issue?: ProviderHealthStorageIssue
  private readonly file: string
  // null denotes an absent file. undefined prevents unverified replacement.
  private previous: string | null | undefined
  private latest?: ProviderHealthFile
  private running = false

  constructor(readonly directory: string, readonly mode: 'synchronous' | 'background' = 'synchronous') {
    this.file = join(directory, 'provider-health.json')
  }

  load(normalize: (id: string, raw: unknown) => ProviderHealth): ProviderHealthFile {
    const providers: Record<string, ProviderHealth> = Object.create(null)
    if (!this.directory) return { version: 1, providers }
    try {
      const bytes = readRecord(this.file)
      if (bytes === null) this.previous = null
      else {
        const parsed: unknown = JSON.parse(bytes.toString('utf8'))
        if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.providers)) throw new Error('Unknown format')
        for (const [id, raw] of Object.entries(parsed.providers)) {
          if (!isRecord(raw) || (raw.providerId !== undefined && raw.providerId !== id)) throw new Error('Invalid provider entry')
          providers[id] = normalize(id, raw)
        }
        this.previous = digest(bytes)
      }
      return { version: 1, providers }
    } catch {
      // Do not import a valid prefix of an invalid file or overwrite it later.
      this.issue = 'read'
      return { version: 1, providers: Object.create(null) }
    }
  }

  save(cache: ProviderHealthFile): void {
    if (this.previous === undefined || this.issue === 'changed') return
    if (this.mode === 'synchronous') {
      this.publish(cache)
      return
    }
    // Coalesce completions in this tick and those received during a write.
    // Health objects and admission decisions update immediately in memory.
    this.latest = cache
    if (this.running) return
    this.running = true
    const drain = Promise.resolve().then(async () => {
      try {
        while (this.latest) {
          const snapshot = this.latest
          this.latest = undefined
          await this.publish(snapshot)
          if (this.issue === 'changed') break
        }
      } finally {
        this.latest = undefined
        this.running = false
        active.delete(drain)
      }
    })
    active.add(drain)
  }

  private diskVersion(): string | null {
    const current = readRecord(this.file)
    return current === null ? null : digest(current)
  }

  private publish(cache: ProviderHealthFile): void | Promise<void> {
    let next: string | undefined
    const confirmed = (): void => {
      this.previous = next
      this.issue = undefined
    }
    const failed = (): void => {
      // A later mutation may flush our pending totals only if the known
      // version is still current. Never replay a request to obtain a receipt.
      this.issue = 'write'
      try {
        const current = this.diskVersion()
        if (current === next) this.previous = current // directory sync failed after rename
        else if (current !== this.previous) this.issue = 'changed'
      } catch { /* Keep the last known digest. */ }
    }
    const beforePublish = (): undefined => {
      if (this.diskVersion() !== this.previous) throw new Error('Provider health record changed')
      return undefined
    }
    try {
      const bytes = Buffer.from(JSON.stringify(cache, null, 2) + '\n')
      next = digest(bytes)
      if (this.mode === 'background') {
        const options = this.previous === null
          ? { replace: false }
          : { requireUnchangedTarget: true, beforePublish }
        return writeDurableFile(this.file, bytes, options).then(confirmed, failed)
      }
      writeDurableFileSync(this.file, bytes, { beforePublish })
      confirmed()
    } catch { failed() }
  }
}
