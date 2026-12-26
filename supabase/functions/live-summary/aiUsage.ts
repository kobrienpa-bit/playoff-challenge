// Logs what each Claude call used into public.ai_usage, for the AI cost card in Admin.
// One row per model attempt: with server-side fallbacks, usage.iterations lists each attempt
// (a declined first attempt plus the fallback model's answer); otherwise top-level usage.
// Never throws: a logging hiccup must not break Chet.
import { createClient } from 'npm:@supabase/supabase-js@2'

type U = { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }
type It = U & { type?: string; model?: string | null }
type Res = { model?: string; stop_reason?: string | null; usage?: U & { iterations?: It[] | null } }

export async function logUsage(feature: string, requested: string, res: Res) {
  try {
    const n = (x?: number | null) => Math.max(0, Number(x) || 0)
    const row = (model: string, u: U) => ({
      feature, model, stop_reason: res.stop_reason ?? null,
      input_tokens: n(u.input_tokens), output_tokens: n(u.output_tokens),
      cache_read: n(u.cache_read_input_tokens), cache_write: n(u.cache_creation_input_tokens),
    })
    const its = res.usage?.iterations ?? []
    const rows = its.length
      ? its.map((it) => row(it.model ?? (it.type === 'fallback_message' ? res.model ?? requested : requested), it))
      : [row(res.model ?? requested, res.usage ?? {})]
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    await db.from('ai_usage').insert(rows)
  } catch { /* cost logging is best-effort */ }
}
