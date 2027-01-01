#!/bin/sh
# Runs the rule tests against a throwaway local Postgres database.
set -e
cd "$(dirname "$0")/.."
for t in tests/auto_final_test.sql tests/block_test.sql tests/rules_test.sql tests/depletion_test.sql tests/combined_min_test.sql tests/repeat_bet_test.sql tests/bust_order_test.sql tests/names_test.sql tests/real_name_test.sql tests/kickoff_sync_test.sql tests/line_move_test.sql tests/email_in_pool_test.sql tests/payouts_test.sql tests/score_tick_test.sql tests/penalty_talk_test.sql tests/final_summary_test.sql tests/buster_switch_test.sql tests/security_test.sql; do
  su postgres -c "dropdb --if-exists pooltest; createdb pooltest"
  su postgres -c "psql -q -v ON_ERROR_STOP=1 -d pooltest -f tests/supabase_stub.sql -f supabase/migrations/0001_pool.sql -f supabase/migrations/0002_kickoff_sync.sql -f supabase/migrations/0003_line_moves.sql -f supabase/migrations/0004_real_name.sql -f supabase/migrations/0005_email_in_pool.sql -f supabase/migrations/0006_payouts.sql -f supabase/migrations/0007_score_tick.sql -f supabase/migrations/0008_penalty_talk.sql -f supabase/migrations/0009_final_summary.sql -f supabase/migrations/0010_test_alert_topic.sql -f supabase/migrations/0011_buster_switch.sql -f supabase/migrations/0012_security_hardening.sql -f $t" > /tmp/out.txt 2>&1 || { cat /tmp/out.txt; exit 1; }
  if grep -q FAIL /tmp/out.txt; then cat /tmp/out.txt; exit 1; fi
  echo "passed: $t"
done
