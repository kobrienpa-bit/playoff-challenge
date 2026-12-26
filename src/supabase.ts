import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createDemoClient } from './demo'

const url = import.meta.env.VITE_SUPABASE_URL as string
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string

export const isDemo = import.meta.env.VITE_DEMO === '1'
export const configured = isDemo || Boolean(url && key)
export const supabase = (isDemo
  ? createDemoClient()
  : createClient(url || 'http://localhost', key || 'missing')) as unknown as SupabaseClient<any, 'public', any> // eslint-disable-line @typescript-eslint/no-explicit-any

/** Pull a readable message out of a Supabase error. */
export function errText(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message)
  return String(e)
}
