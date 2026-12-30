-- "Send me a test" now uses a 5-letter tag, the kind Apple refused before send-push padded it (2026-12-30), so a test
-- that arrives on an iPhone or iPad shows the real alerts ("lines", "final") get through too.
do $$ declare d text := pg_get_functiondef('public.push_claim()'::regprocedure); a text := '''/#/standings'', ''test''';
begin
  if strpos(d, '''/#/standings'', ''tests''') > 0 then return; end if;
  if strpos(d, a) = 0 then raise exception 'push_claim has changed: set the test tag by hand'; end if;
  execute replace(d, a, '''/#/standings'', ''tests''');
end $$;
