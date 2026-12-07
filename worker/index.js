// Cloudflare Worker: serverer nettsiden fra ./dist og har ett API-endepunkt,
// /api/read-invoice, som sender fakturaen til Claude. API-nøkkelen ligger bare her.
import { readInvoice, UserError } from './extract.js'
import { SUPABASE_URL, SUPABASE_KEY } from '../src/config.js'

const TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 30 * 1024 * 1024

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

// Sjekker innloggingen mot Supabase og at brukeren har tilgang til tolldokumenter.
async function role(env, token) {
  const base = (env.SUPABASE_URL || SUPABASE_URL).replace(/\/+$/, '')
  const r = await fetch(base + '/rest/v1/rpc/toll_role', {
    method: 'POST',
    headers: { apikey: env.SUPABASE_KEY || SUPABASE_KEY, authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) return null
  return r.json()
}

async function handleRead(request, env) {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!token) return json({ error: 'Du må logge inn.' }, 401)
  const r = await role(env, token)
  if (r !== 'admin' && r !== 'user') return json({ error: 'Du har ikke tilgang. Be en administrator gi deg tilgang.' }, 403)
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Lesing av faktura er ikke satt opp ennå: Workeren finner ikke ANTHROPIC_API_KEY. Legg den inn i Cloudflare under Settings → Variables and secrets (ikke under Build). Du kan fortsatt lage et tomt dokument.' }, 503)

  if (Number(request.headers.get('content-length') || 0) > MAX_BYTES * 1.4) return json({ error: 'Filen er for stor (maks 30 MB).' }, 413)
  let body
  try { body = await request.json() } catch { return json({ error: 'Ugyldig forespørsel.' }, 400) }
  const { mediaType, data, catalog } = body || {}
  if (!TYPES.includes(mediaType) || typeof data !== 'string' || !data) return json({ error: 'Last opp en PDF eller et bilde.' }, 400)
  const cat = (Array.isArray(catalog) ? catalog : []).slice(0, 2000).map(p => ({
    id: String(p?.id ?? ''), artNr: String(p?.artNr ?? ''), navn: String(p?.navn ?? ''),
    aliases: Array.isArray(p?.aliases) ? p.aliases.map(String).slice(0, 50) : [],
  }))
  try {
    const invoices = await readInvoice({ apiKey: env.ANTHROPIC_API_KEY, baseURL: env.ANTHROPIC_BASE_URL, model: env.CLAUDE_MODEL || 'claude-opus-5-5', mediaType, data, catalog: cat })
    return json({ invoices })
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, e.status)
    console.error(e)
    return json({ error: 'Noe gikk galt under lesingen. Prøv igjen.' }, 500)
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname === '/api/read-invoice') {
      if (request.method !== 'POST') return json({ error: 'Bruk POST.' }, 405)
      return handleRead(request, env)
    }
    if (url.pathname.startsWith('/api/')) return json({ error: 'Finnes ikke.' }, 404)
    return env.ASSETS.fetch(request)
  },
}
