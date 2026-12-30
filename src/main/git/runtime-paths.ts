/** Workspace-local operational data. Keep project rules and authored skills
 * visible. Existing staged files must remain visible for explicit unstaging. */
export function isRuntimePath(file: string): boolean {
  return /(?:^|\/)\.caogen\/(?:audit\.log|tmp(?:\/.*)?|index\.db(?:-.*)?)$/is.test(file.replaceAll('\\', '/'))
}

export const runtimeExclusions = [
  ':(exclude,glob,icase)**/.caogen/audit.log',
  ':(exclude,glob,icase)**/.caogen/tmp/**',
  ':(exclude,glob,icase)**/.caogen/index.db',
  ':(exclude,glob,icase)**/.caogen/index.db-*'
] as const
