-- PostgreSQL 16: synthetic regression check, no real tables or data changed.
WITH cases(case_name, open_slots, expected) AS (VALUES
  ('missing 20 minutes', ARRAY[tsrange('2026-12-01 20:00','2026-12-01 23:59','[)')],false),
  ('adjacent coverage', ARRAY[tsrange('2026-12-01 19:40','2026-12-01 20:00','[)'),tsrange('2026-12-01 20:00','2026-12-01 23:59','[)')],true),
  ('one minute gap', ARRAY[tsrange('2026-12-01 19:40','2026-12-01 19:59','[)'),tsrange('2026-12-01 20:00','2026-12-01 23:59','[)')],false),
  ('no open slots', ARRAY[]::tsrange[],false),
  ('exact coverage', ARRAY[tsrange('2026-12-01 19:40','2026-12-01 22:40','[)')],true),
  ('shorter than held duration', ARRAY[tsrange('2026-12-01 19:40','2026-12-01 21:40','[)')],false)
), checks AS (
  SELECT case_name, expected, COALESCE((SELECT range_agg(s) FROM unnest(open_slots) AS slot(s))
    @> tsrange('2026-12-01 19:40','2026-12-01 22:40','[)'),false) AS actual
  FROM cases
)
SELECT case_name,expected,actual,CASE WHEN expected=actual THEN 'PASS' ELSE 'FAIL' END AS result FROM checks;
