import { loadEnvFile } from 'node:process'
import { defineConfig } from 'drizzle-kit'
import config from './drizzle.config'

if (!process.env.DATABASE_URL) {
  try {
    loadEnvFile('.dev.vars')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}
const url = process.env.DATABASE_URL
if (!url) throw new Error('Set DATABASE_URL to the TiDB migration connection string.')

export default defineConfig({ ...config, dbCredentials: { url } })
