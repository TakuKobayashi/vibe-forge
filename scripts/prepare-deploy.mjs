import { readFile, writeFile } from 'node:fs/promises'

const origin = process.env.APP_ORIGIN
if (!origin || !URL.canParse(origin)) throw new Error('Set APP_ORIGIN to the public HTTPS origin.')
const url = new URL(origin)
if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
  throw new Error('APP_ORIGIN must be an HTTPS origin with no path or credentials.')
}

const hyperdriveId = process.env.CLOUDFLARE_HYPERDRIVE_ID
if (!hyperdriveId || !/^[a-f0-9]{32}$/i.test(hyperdriveId)) {
  throw new Error('Set CLOUDFLARE_HYPERDRIVE_ID to the production Hyperdrive ID.')
}

const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'))
config.vars = { ...config.vars, APP_ORIGIN: url.origin }
config.hyperdrive = [{ binding: 'HYPERDRIVE', id: hyperdriveId }]
await writeFile('.wrangler.deploy.json', JSON.stringify(config, null, 2) + '\n')
