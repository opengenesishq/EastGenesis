// Registers the extensionless .ts resolver before the spec module loads.
import { register } from 'node:module'
register('./ts-resolve.mjs', import.meta.url)
