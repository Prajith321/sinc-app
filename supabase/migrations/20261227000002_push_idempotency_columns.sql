-- The push endpoint (src/lib/serverAuth.ts) stores the outcome of a push so a repeat of the same
-- request gets the same answer. The table never had a column for it.
alter table public.push_idempotency_keys add column if not exists result jsonb;
