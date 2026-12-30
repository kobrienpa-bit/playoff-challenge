# Playoff Challenge app

A small web app for the NFL Playoff Challenge pool. Players sign in with an emailed link and place their own bets. The database enforces every rule (round minimums, the all-in rule, betting closes at kickoff, no hedging). The commissioner posts lines, enters scores, enters bets for people who still text them in, charges missed-bet penalties and can fix anything by hand.

- The web app (React + Vite) is at the top level: `src/`, `index.html`, `package.json`. `VITE_DEMO=1` builds a demo with made-up data.
- `supabase/migrations/0001_pool.sql` is the whole database: tables, rules, security. `supabase/setup-database.sql` is the same plus the commissioner invites, for pasting into the Supabase SQL Editor.
- `supabase/migrations/0002_kickoff_sync.sql` and the `kickoff-sync` function keep kickoff times (and the betting lock) in step with the NFL schedule.
- `supabase/migrations/0007_score_tick.sql` checks scores every minute while a game is unsettled, so games settle with nobody in the app. The `live-scores` function has to be deployed with JWT checking off for it.
- `supabase/migrations/0009_final_summary.sql` has Chet post the final winners, and sends the final phone alert, once the last round is settled and any disqualifications are charged.
- `supabase/migrations/0006_payouts.sql` holds the payouts: the split, the cash pot, the lock and the Beat Buster raffle.
- `supabase/migrations/0011_buster_switch.sql` is the Buster challenge switch (Admin, next to the Table Talk settings). Off hides Buster everywhere and shares the raffle's money among the paid places.
- `tests/run.sh` checks the rules against a local Postgres.

Hosting: Vercel builds this repository on every push (`npm run build`, output `dist`). The database and sign-in run on Supabase; sign-in emails go through Resend SMTP.
