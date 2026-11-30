-- Set and case pages find algs by containment on the cached analysis, e.g.
-- analysis->'sets' @> '[{"id": "PLL", "caseId": "…"}]'.
create index algs_sets_idx on algs using gin ((analysis -> 'sets') jsonb_path_ops);
