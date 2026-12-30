import assert from 'node:assert/strict'
import { lstatSync, realpathSync, symlinkSync } from 'node:fs'

// Windows junctions redirect a directory without requiring the file-symlink privilege.
// Verify the redirection before exercising import or purge refusal.
export function createDirectoryLinkFixture(target: string, link: string): void {
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
  assert(lstatSync(link).isSymbolicLink())
  assert.equal(realpathSync(link), realpathSync(target))
}
