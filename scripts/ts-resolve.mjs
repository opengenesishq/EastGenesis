// Minimal ESM loader: resolve extensionless relative TS imports (.ts/.tsx/.mts/.cts/.js).
// Lets us run the standalone spec with Node 24's built-in type stripping, no npm install.
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[cm]?[jt]sx?$/i.test(specifier)) {
    for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.js']) {
      try {
        const candidateUrl = new URL(specifier + ext, context.parentURL)
        if (existsSync(fileURLToPath(candidateUrl))) return await nextResolve(specifier + ext, context)
      } catch { /* try next ext */ }
    }
  }
  return nextResolve(specifier, context)
}
