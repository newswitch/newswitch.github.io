WITH params AS (
  SELECT timestamptz '2026-12-14 00:03:00+00' AS as_of,
         timestamptz '2026-12-14 00:00:00+00' AS window_start,
         timestamptz '2026-12-14 00:02:30+00' AS window_end
), population(operation_id, deadline_at, eligible) AS (
  VALUES
    ('op-a', timestamptz '2026-12-14 00:02:00+00', true),
    ('op-b', timestamptz '2026-12-14 00:02:00+00', true),
    ('op-c', timestamptz '2026-12-14 00:02:00+00', true),
    ('op-d', timestamptz '2026-12-14 00:05:20+00', true),
    ('op-e', timestamptz '2026-12-14 00:02:00+00', false),
    ('op-f', timestamptz '2026-12-14 00:02:00+00', true)
), decisions(operation_id, outcome) AS (
  VALUES ('op-a', 'good'), ('op-b', 'bad'), ('op-f', 'good')
), matured AS (
  SELECT p.operation_id, COALESCE(d.outcome, 'unknown') AS outcome
  FROM population p
  CROSS JOIN params x
  LEFT JOIN decisions d USING (operation_id)
  WHERE p.eligible
    AND p.deadline_at >= x.window_start
    AND p.deadline_at < x.window_end
    AND p.deadline_at + interval '30 seconds' <= x.as_of
), counts AS (
  SELECT count(*) AS valid,
         count(*) FILTER (WHERE outcome = 'good') AS good,
         count(*) FILTER (WHERE outcome = 'bad') AS bad,
         count(*) FILTER (WHERE outcome = 'unknown') AS unknown
  FROM matured
)
SELECT valid, good, bad, unknown,
       round(100.0 * good / NULLIF(valid, 0), 2) AS lower_pct,
       round(100.0 * (good + unknown) / NULLIF(valid, 0), 2) AS upper_pct,
       round(100.0 * (good + bad) / NULLIF(valid, 0), 2) AS coverage_pct
FROM counts;
