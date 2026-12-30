'use strict'

// In the isolated source copy, run from its root with Node. The module has
// an explicit "now" argument. No desktop clock or application data are edited.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { buildSync } = require('esbuild')
const dir = fs.mkdtempSync(path.join(process.cwd(), 'grant-boundary-'))
const bundle = path.join(dir, 'manager.cjs')
buildSync({ entryPoints: ['src/main/permission/permission-manager.ts'], outfile: bundle,
  bundle: true, packages: 'external', format: 'cjs', platform: 'node', target: 'node22', logLevel: 'silent' })
const grants = require(bundle)
const start = 1000000
const input = { path: 'file-b.txt', content: 'B' }
const scope = { targetKind: 'file_content', targetDigest: 'a'.repeat(64), summary: 'fixed fixture' }
const ctx = { sessionId: 'fixed-task', cwd: dir, effectTargetDigest: scope.targetDigest }
const decide = (offset, value = input, context = ctx) =>
  grants.decideToolCapabilityPermission('write_file', value, context, start + offset)
const grant = grants.grantTemporaryToolCapability(ctx.sessionId, dir, 'write_file', input, 'medium', scope, start)
assert.equal(grant.expiresAt - grant.issuedAt, 300000)
const initial = decide(0)
const otherTask = decide(100, input, { ...ctx, sessionId: 'other-task' })
const changedFile = decide(200, { ...input, content: 'B2' })
const changedTarget = decide(300, input, { ...ctx, effectTargetDigest: 'b'.repeat(64) })
const before = decide(299999)
const at = decide(300000)
const after = decide(300001)
assert.equal(initial.grantId, grant.id)
assert.equal(before.grantId, grant.id)
const result = { atIssue: initial.kind, otherTask: otherTask.kind, changedInput: changedFile.kind,
  changedTarget: changedTarget.kind, ms299999: before.kind, ms300000: at.kind, ms300001: after.kind,
  activeAfter: grants.listToolCapabilityGrants(start + 300001).length }
assert.deepEqual(result, { atIssue: 'allow', otherTask: 'none', changedInput: 'none', changedTarget: 'none',
  ms299999: 'allow', ms300000: 'none', ms300001: 'none', activeAfter: 0 })
console.log(JSON.stringify({ passed: true, usingExplicitTimeParameter: true, ...result }, null, 2))
