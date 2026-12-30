#!/usr/bin/env node
/**
 * Record each logical build once. For a formal Windows build use
 * --channel release --arch x64 --bind-app, so the two files are committed
 * in the same build-log entry. No signing, publishing or installation here.
 */
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  artifactIdentity, buildDigest, compareBuilds, findDistributionArtifacts, inspectBuildArtifact,
  installerFor, parseBuildRecord, readBuildLog, UNPACKED_WINDOWS_APP
} from './lib/update-manifest-common.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// The unique marker prevents a second waiter from reclaiming the new owner's
// lock. Never reclaim by age, across hosts, or after a permission failure.
function reclaimAbandonedLock(lock) {
  const entries = readdirSync(lock)
  if (entries.length !== 1 || !/^[1-9]\d{0,9}\.[a-f0-9-]{36}$/.test(entries[0])) return
  const marker = join(lock, entries[0])
  if (!lstatSync(marker).isFile() || readFileSync(marker, 'utf8') !== hostname()) return
  const pid = Number(entries[0].split('.')[0])
  try { process.kill(pid, 0) } catch (error) {
    if (error.code !== 'ESRCH') return
    unlinkSync(marker)
    rmdirSync(lock)
  }
}

function withHistoryLock(file, work) {
  const lock = file + '.lock', marker = join(lock, `${process.pid}.${randomUUID()}`)
  const deadline = Date.now() + 12_000
  const sleep = new Int32Array(new SharedArrayBuffer(4))
  for (;;) {
    try { mkdirSync(lock, { mode: 0o700 }); break }
    catch (error) {
      if (error.code !== 'EEXIST') throw error
      if (Date.now() >= deadline) throw new Error('Timed out waiting for build-log.json.lock. Inspect its owner before retrying.')
      try {
        if (!lstatSync(lock).isDirectory()) throw new Error('unexpected build-log lock type')
        reclaimAbandonedLock(lock)
      } catch (cause) { if (cause.code !== 'ENOENT') throw cause }
      Atomics.wait(sleep, 0, 0, 30)
    }
  }
  try {
    writeFileSync(marker, hostname(), { flag: 'wx', mode: 0o600 })
    return work()
  } finally {
    try { unlinkSync(marker) } catch (error) { if (error.code !== 'ENOENT') throw error }
    rmdirSync(lock)
  }
}

function replaceLog(file, rows) {
  const staged = join(dirname(file), `.build-log.${randomUUID()}.tmp`)
  const bytes = Buffer.from(JSON.stringify(rows, null, 2) + '\n')
  try {
    writeFileSync(staged, bytes, { flag: 'wx', mode: 0o600, flush: true })
    if (!readFileSync(staged).equals(bytes) || readBuildLog(staged).corrupt) throw new Error('staged build log failed verification')
    renameSync(staged, file)
  } catch (error) {
    if (error.code !== 'EEXIST') {
      try { unlinkSync(staged) } catch (cleanup) { if (cleanup.code !== 'ENOENT') console.warn('The staging file needs manual inspection.') }
    }
    throw error
  }
}

function run() {
  const { values, tokens } = parseArgs({ tokens: true, options: {
    dir: { type: 'string', default: 'dist' }, channel: { type: 'string' },
    arch: { type: 'string', default: 'x64' }, platform: { type: 'string', default: 'win' },
    'bind-app': { type: 'boolean' }
  } })
  const names = tokens.filter(token => token.kind === 'option').map(token => token.name)
  if (new Set(names).size !== names.length || !values.dir.trim()) throw new Error('empty directory or duplicate build option')
  const { channel, arch, platform } = values
  if (channel !== undefined && !['preview', 'release'].includes(channel)) throw new Error('invalid build channel')
  if (!['arm64', 'x64', 'ia32', 'universal'].includes(arch)) throw new Error('invalid build architecture')
  const distDir = resolve(root, values.dir), logPath = join(distDir, 'build-log.json')
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  if (!version) throw new Error('cannot read package.json version')
  if (values['bind-app'] && (channel !== 'release' || platform !== 'win' || arch !== 'x64')) {
    throw new Error('--bind-app requires --channel release --platform win --arch x64')
  }
  if (!lstatSync(distDir).isDirectory()) throw new Error('missing or linked distribution directory')
  const result = withHistoryLock(logPath, () => {
    const log = readBuildLog(logPath)
    if (log.corrupt) throw new Error(`invalid build-log.json: ${log.reason}`)
    const files = (platform === 'all' ? ['win', 'mac'] : [platform])
      .flatMap(value => findDistributionArtifacts(distDir, value))
      .filter(file => !channel || artifactIdentity(basename(file), arch).channel === channel)
    if (!files.length) throw new Error('no matching distribution artifacts')
    if (values['bind-app'] && (files.length !== 1 || basename(files[0]) !== installerFor(version))) {
      throw new Error('a single current-version release installer is required for --bind-app')
    }
    const candidates = files.map(file => {
      const item = inspectBuildArtifact(file, arch)
      const record = {
        schemaVersion: 2, ...item, buildId: randomUUID(), timestamp: new Date().toISOString()
      }
      if (values['bind-app']) {
        const app = join(distDir, UNPACKED_WINDOWS_APP)
        if (!lstatSync(dirname(app)).isDirectory()) throw new Error('missing or linked unpacked application directory')
        record.app = { artifact: UNPACKED_WINDOWS_APP, ...buildDigest(app) }
        if (record.app.sha512 === record.sha512) throw new Error('installer and application must be different binaries')
      }
      return parseBuildRecord(record)
    })
    const { additions, conflicts } = compareBuilds(log.records, candidates)
    if (conflicts.length) throw new Error(`refusing to replace build(s) ${conflicts.map(row => row.key).join(', ')}`)
    if (additions.length) replaceLog(logPath, [...log.raw, ...additions])
    return { recordCount: log.records.length + additions.length, appended: additions.length }
  })
  try {
    const outDir = join(root, 'test-results', 'build-uniqueness')
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, 'latest.json'), JSON.stringify({
      schemaVersion: 1, kind: 'eastgenesis.build-log-report', arch, version, ...result
    }, null, 2))
  } catch { console.warn('Build history committed. Could not write a separate diagnostic report.') }
  console.log(`P0-04 build log: ${result.recordCount} build(s) recorded (${result.appended} new).`)
}

try { run() } catch (error) {
  console.error(`P0-04 FAILED: ${error.message}`)
  process.exitCode = 1
}
