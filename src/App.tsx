import { useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { configured, errText, isDemo, supabase } from './supabase'
import { demo } from './demo'
import { usePoolData } from './data'
import type { Player } from './types'
import Standings from './pages/Standings'
import PlaceBets from './pages/PlaceBets'
import MyBets from './pages/MyBets'
import BetLog from './pages/BetLog'
import Admin from './pages/Admin'
import Rules from './pages/Rules'
import { ask, ConfirmHost } from './confirm'
import { UpdateBar } from './update'
import { PayNag } from './payNag'
import { icons, Wordmark } from './icons'
import { HomeScreenTip } from './install'
import { AlertsTip } from './alerts'
import { ChatFab, TableTalk, TableTalkAdmin, useChat } from './chat'
import './r3.css'
import './marquee.css'
import './r11.css'

type Tab = 'standings' | 'bet' | 'mine' | 'log' | 'rules' | 'admin' | 'chat'
// 'chat' (Table Talk) has no tab: the floating chat button opens it.
const TABS: Tab[] = ['standings', 'bet', 'mine', 'log', 'rules', 'admin', 'chat']

/** The screen showing, read from the page address: #/bet, #/admin/players and so on. Anything else is Standings. */
function readRoute(): { tab: Tab; sub?: string } {
  const [t, sub] = window.location.hash.replace(/^#\/?/, '').split('/')
  return TABS.includes(t as Tab) ? { tab: t as Tab, sub } : { tab: 'standings' }
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  if (!configured) return <div className="center card">The app isn't connected to its database yet.</div>
  if (loading) return <div className="center muted">Loading…</div>
  if (!session) return <SignIn />
  return <Signed session={session} />
}

/** True only when the database says this email is neither a player nor invited. No answer (an error, a slow
 *  connection, too many tries) counts as fine, so a hiccup here never keeps a player from getting their link. */
async function notInPool(email: string): Promise<boolean> {
  try {
    const { data } = await supabase.rpc('email_in_pool', { p_email: email }).abortSignal(AbortSignal.timeout(5000))
    return data === false
  } catch { return false }
}

function SignIn() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')

  async function send(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    const addr = email.trim().toLowerCase()
    if (await notInPool(addr)) {
      setBusy(false)
      setErr(`${addr} isn't in the pool. Check the spelling, or ask Kevin to add you.`)
      return
    }
    const { error } = await supabase.auth.signInWithOtp({
      email: addr,
      options: { emailRedirectTo: window.location.origin },
    })
    setBusy(false)
    if (error) setErr(errText(error))
    else setSent(true)
  }

  // The email also carries a short code. Typing it here signs in this window, which matters in the iPhone
  // home screen app: there the email's link opens Safari instead, and Safari's sign-in isn't shared.
  async function verify(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    const { error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.replace(/\D/g, ''), type: 'email' })
    setBusy(false)
    if (error) setErr('That code didn\'t work. Check the newest email, or tap Send a new one.')
  }

  return (
    <div className="center signin-wrap">
      <div className="card signin">
        <h1><Wordmark dark /></h1>
        {sent ? (
          <form onSubmit={verify}>
            <p>Check <b>{email}</b>. Tap the link in the email, or type the code from it here.</p>
            <input inputMode="numeric" autoComplete="one-time-code" placeholder="Code from the email" value={code}
              onChange={(e) => setCode(e.target.value)} aria-label="Code from the email" />
            <button className="primary" disabled={busy || code.replace(/\D/g, '').length < 6}>{busy ? 'Checking…' : 'Sign in with the code'}</button>
            {err && <p className="error" role="alert">{err}</p>}
            <button type="button" className="linkish" onClick={() => { setSent(false); setCode(''); setErr('') }}>Wrong email? Send a new one</button>
          </form>
        ) : (
          <form onSubmit={send}>
            <p className="muted">Enter the email Kevin has on file. We'll email you a link to sign in, no password needed.</p>
            <input type="email" required placeholder="you@example.com" value={email} onChange={(e) => { setEmail(e.target.value); setErr('') }} />
            <button className="primary" disabled={busy}>{busy ? 'Sending…' : 'Email me a sign-in link'}</button>
            {err && <p className="error" role="alert">{err}</p>}
          </form>
        )}
      </div>
      <HomeScreenTip where="signin" />
    </div>
  )
}

/** Admin-style action for the Table Talk card: run it, then refresh. */
const chatAct = (reload: () => void) => async (fn: () => PromiseLike<{ error: unknown }>) => {
  const { error } = await fn()
  if (error) { await ask({ title: 'That didn\'t work', body: errText(error), confirmLabel: 'OK', cancelLabel: 'Close' }); return false }
  reload()
  return true
}

function Signed({ session }: { session: Session }) {
  const [me, setMe] = useState<Player | null | undefined>(undefined)
  const [route, setRoute] = useState(readRoute)
  const data = usePoolData(Boolean(me))
  const chat = useChat(session.user.id, data.version)
  // Each screen change adds a browser history entry, so Back and Forward move between screens.
  const lastTab = useRef(route.tab)
  // Where Table Talk's back arrow returns to: the screen you opened it from.
  const prevTab = useRef<Tab>('standings')
  const { reload } = data
  useEffect(() => {
    const onChange = () => {
      const r = readRoute()
      setRoute(r)
      if (r.tab !== lastTab.current) { prevTab.current = lastTab.current; lastTab.current = r.tab; reload(); window.scrollTo(0, 0) }
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [reload])

  useEffect(() => {
    supabase.from('players').select('*').eq('id', session.user.id).maybeSingle().then(({ data }) => setMe(data))
  }, [session.user.id])
  useEffect(() => { if (me) data.reload() }, [me?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // A new moniker shows in the header as soon as the player list has it.
  const shownName = data.players.find((p) => p.id === me?.id)?.display_name
  useEffect(() => { if (shownName) setMe((m) => (m && m.display_name !== shownName ? { ...m, display_name: shownName } : m)) }, [shownName])

  const signOut = () => supabase.auth.signOut()

  if (me === undefined) return <div className="center muted">Loading…</div>
  if (me === null)
    return (
      <div className="center">
        <div className="card signin">
          <h1>Not in the pool yet</h1>
          <p>
            You're signed in as <b>{session.user.email}</b>, but Kevin hasn't added that email to the pool. Ask him to
            invite you, then sign in again.
          </p>
          <button onClick={signOut}>Sign out</button>
        </div>
      </div>
    )

  const tabs: [Tab, string][] = [
    ['standings', 'Standings'],
    ['bet', 'Place Bet'],
    ['mine', 'My bets'],
    ['log', 'Bet log'],
    ['rules', 'Rules'],
  ]
  const go = (k: Tab, sub?: string) => {
    const hash = '#/' + k + (sub ? '/' + sub : '')
    if (window.location.hash !== hash) window.location.hash = hash
    else if (!sub) { data.reload(); window.scrollTo(0, 0) }
  }
  if (me.is_admin) tabs.push(['admin', 'Admin'])
  // Only commissioners can open Admin, even from a saved link.
  const tab: Tab = route.tab === 'admin' && !me.is_admin ? 'standings' : route.tab
  // Paid comes from the fresh player list, so the nag disappears as soon as a commissioner ticks Paid.
  const paid = data.players.find((p) => p.id === me.id)?.paid ?? me.paid

  return (
    <div className="app">
      {isDemo && (
        <div className="demo-bar">
          Demo with made-up data. Viewing as{' '}
          <select value={me.id} onChange={(e) => { demo.switchTo(e.target.value); if (e.target.value !== me.id && tab === 'admin') go('standings') }}>
            {demo.players().map((p) => <option key={p.id} value={p.id}>{p.display_name}{p.is_admin ? ' (commissioner)' : ''}</option>)}
          </select>
        </div>
      )}
      <header>
        <div className="brand"><Wordmark /></div>
        <button className="who" onClick={() => go('mine')} aria-label={`${me.display_name}: my bets and sign out`}>
          <span className="avatar" aria-hidden="true">{me.display_name.trim().charAt(0).toUpperCase()}</span>{me.display_name}
        </button>
      </header>
      {/* Under the header, so the pool's name is always the first thing on the page. */}
      {!paid && <PayNag version={data.version} />}
      <nav className="tabbar" aria-label="Sections">
        {tabs.map(([k, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => go(k)}>
            {icons[k as keyof typeof icons]}<span>{label}</span>
          </button>
        ))}
      </nav>
      <main>
        <HomeScreenTip />
        <AlertsTip />
        {tab === 'standings' && <Standings data={data} me={me} />}
        {tab === 'bet' && <PlaceBets data={data} me={me} />}
        {tab === 'mine' && <MyBets data={data} me={me} onSignOut={signOut} />}
        {tab === 'log' && <BetLog data={data} me={me} />}
        {tab === 'rules' && <Rules data={data} me={me} />}
        {/* Table Talk settings sit in Admin > Chet & Chat, between Chet and AI costs. */}
        {tab === 'admin' && me.is_admin && <Admin data={data} sub={route.sub} onSection={(s) => go('admin', s)}
          chatAdmin={<TableTalkAdmin players={data.players} version={data.version} act={chatAct(data.reload)} />} />}
        {tab === 'chat' && <div className="tt-wrap">
          <button className="tt-back" onClick={() => go(prevTab.current !== 'chat' ? prevTab.current : 'standings')} aria-label="Back">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <TableTalk chat={chat} me={me} players={data.players} games={data.games} />
        </div>}
      </main>
      {tab !== 'chat' && <ChatFab chat={chat} players={data.players} showPeek={tab === 'standings'} onOpen={() => go('chat')} />}
      <UpdateBar />
      <ConfirmHost />
    </div>
  )
}
