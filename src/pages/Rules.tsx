import type { PoolData } from '../data'
import type { Player } from '../types'
import { money } from '../format'
import { PayoutRules, usePayouts } from '../payouts'
import '../rules.css'

/** The house rules, written for players. Round minimums and penalties come from the rounds Kevin set up, so they stay right if he changes them. */
export default function Rules({ data }: { data: PoolData; me: Player }) {
  const rounds = [...data.rounds].sort((a, b) => a.sort_order - b.sort_order)
  const payouts = usePayouts(data.version)
  return (
    <section className="rules">
      <div className="card rl-head">
        <div className="rl-eye">POSTED BY THE HOUSE</div>
        <h1 aria-label="House Rules">House Rule<span className="rl-buzz">s</span></h1>
        <p>Everything You Need to Know Before Working with Chet the Cashier</p>
      </div>

      <PayoutRules data={data} />

      <div className="card rl-sec">
        <h2><span className="rl-suit" aria-hidden="true">♠</span>The game</h2>
        <ul>
          <li><b className="rl-k">Bankroll</b> Everyone starts with a <b>$200</b> bankroll of play money.</li>
          <li><b className="rl-k">Winner</b> The highest bankroll after the Super Bowl wins.</li>
          <li><b className="rl-k">Entry</b> Entry is <b>$40</b>, paid to Kevin by Venmo or PayPal. All of it gets paid out.{!payouts?.split && ' Kevin sets the payouts once he knows how many people are in.'}</li>
          <li><b className="rl-k">Commissioner</b> Kevin is the commissioner, and his call is final.</li>
        </ul>
      </div>

      <div className="card rl-sec">
        <h2><span className="rl-suit red" aria-hidden="true">♥</span>Placing bets</h2>
        <ul>
          <li><b className="rl-k">What to bet</b> Bet on the <b>point spreads</b> and <b>over/unders</b> Kevin posts for each game.</li>
          <li><b className="rl-k">Payouts</b> Every bet pays <b>even money</b>. If you win, you get your bet back plus the same amount again. If you lose, you lose what you bet. A <b>push</b> gives your money back.</li>
          <li><b className="rl-k">Amount</b> You can bet any amount up to what you have available. There's no other maximum.</li>
          <li><b className="rl-k">Lock time</b> Betting on a game locks at its <b>Scheduled Kickoff Time</b>. The computers run the clock, and if the league moves a game, the lock moves with it. Until then, you can change or cancel a bet on My bets.
            <p className="rl-more">Waited until the last second and your bet didn't go through? Don't complain to KOB. Take it up with Chet in Table Talk, and good luck with that. Free advice: <b>don't wait until the last second.</b></p>
          </li>
          <li><b className="rl-k">Lines</b> In rare cases, Kevin may need to move a line after it's posted. If that happens, Kevin will make an announcement and all bets already placed on that line will be <b>cancelled</b>. If you still want to bet on it, you'll need to place a new bet at the new line.</li>
          <li><b className="rl-k">Repeat bets</b> Betting the same side at the same line again adds to the bet you already have.</li>
          <li><b className="rl-k">Sealed bets</b> Bets are sealed until kickoff. Nobody sees what anyone else bet on a game until it starts. After that, everyone can see them.</li>
        </ul>
      </div>

      <div className="card rl-sec">
        <h2><span className="rl-suit" aria-hidden="true">♣</span>Round minimums</h2>
        <p className="rl-lead">In every round, your bets have to add up to at least the minimum. That can be one bet or several.</p>
        <table className="rl-table">
          <thead><tr><th>Round</th><th>Minimum</th><th>Miss it</th></tr></thead>
          <tbody>
            {rounds.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td>
                <td className="num">{money(r.min_bet)}</td>
                <td className="num rl-pen">{r.disqualify_on_miss ? 'Disqualified' : `−${money(r.missed_penalty)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ul>
          <li><b className="rl-k">Short on money</b> If you have <b>less than the minimum left</b>, you have to go <b>all in</b> and bet everything you have.</li>
          <li><b className="rl-k">Last game</b> On the <b>last game of the round</b> that you can still bet, your bet has to bring your round total up to the minimum.</li>
          <li><b className="rl-k">Penalty</b> If your round total ends up under the minimum, you're charged the full penalty above. <b>Players who went all in are never charged.</b></li>
          <li><b className="rl-k">College final</b> The College Football Championship counts toward the NFL round that's played the same weekend.</li>
        </ul>
      </div>

      <div className="card rl-sec">
        <h2><span className="rl-suit red" aria-hidden="true">♦</span>Not allowed</h2>
        <ul>
          <li><b className="rl-k">No hedging</b> You can't take both sides of the same line, meaning both teams on one spread, or both the over and the under. Betting a game's spread and its over/under is fine.</li>
          <li><b className="rl-k">No collusion</b> Play your own bankroll.</li>
        </ul>
      </div>

      <div className="card rl-sec">
        <h2><span className="rl-suit" aria-hidden="true">♠</span>Standings</h2>
        <ul>
          <li><b className="rl-k">Ranking</b> Players are ranked by bankroll. Players with the same bankroll share a place.</li>
          <li><b className="rl-k">Busting</b> At $0 you're <b>busted</b> and out of bets. Players who bust earlier rank below players who bust later. Players who bust in the same game tie.</li>
          <li><b className="rl-k">Disqualified</b> A disqualified player can't bet and drops out of the standings.</li>
        </ul>
      </div>
    </section>
  )
}
