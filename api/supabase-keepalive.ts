/* ----------------------------------------------------------------------------
   Supabase keep-alive (Vercel Edge Function + Cron).

   Why: free-tier Supabase projects PAUSE after ~7 days of inactivity. While paused
   (or waking), sign-in fails — e.g. Google login returned Cloudflare "526 Invalid SSL
   certificate" from the *.hibernation-pool-*.supabase.com host. A daily cheap request
   counts as activity and keeps the project awake. It cannot revive an already-paused
   project — that needs "Restore project" in the Supabase dashboard.

   It makes one tiny read against PostgREST (a real DB hit) using the PUBLIC anon key
   the site already ships with — no new secrets. RLS may return an empty list or a
   permission error; both prove the project is up, so any response < 500 counts as OK.

   Access: GET only. If CRON_SECRET is set, requires `Authorization: Bearer <secret>`
   (Vercel Cron sends it automatically).

   Responses:
     200 { status: 'skipped' }   — Supabase env vars not set (nothing to keep alive)
     200 { status: 'ok', ... }   — project answered
     503 { status: 'down', ... } — project unreachable / 5xx (likely paused: restore it)
---------------------------------------------------------------------------- */

export const config = { runtime: 'edge' }

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return json({ error: 'method_not_allowed' }, 405)

  const cronSecret = process.env.CRON_SECRET
  if (cronSecret) {
    const auth = req.headers.get('authorization') || ''
    if (auth !== `Bearer ${cronSecret}`) return json({ error: 'unauthorized' }, 401)
  }

  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').replace(/\/$/, '')
  const key = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY
  if (!url || !key) return json({ status: 'skipped', message: 'Supabase env vars not set.' })

  try {
    const res = await fetch(`${url}/rest/v1/classrooms?select=id&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    })
    if (res.status >= 500) {
      console.error(`[supabase-keepalive] DOWN status=${res.status}`)
      return json({ status: 'down', httpStatus: res.status }, 503)
    }
    return json({ status: 'ok', httpStatus: res.status })
  } catch (e) {
    const detail = e instanceof Error ? e.message : 'network error'
    console.error(`[supabase-keepalive] DOWN ${detail}`)
    return json({ status: 'down', detail }, 503)
  }
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
