-- Runtime rate-limiting and AI daily quota persistence (safe additive DDL).
-- Compatible with PostgreSQL (Supabase/Meoo) and SQLite (with RLS skipped on SQLite).

CREATE TABLE IF NOT EXISTS public.login_fails (
  key_id     text PRIMARY KEY,
  fail_count integer NOT NULL DEFAULT 0,
  first_at   bigint  NOT NULL,
  lock_until bigint  NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.ai_daily_usage (
  day_key  text NOT NULL,
  username text NOT NULL,
  used     integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day_key, username)
);

ALTER TABLE public.login_fails ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_daily_usage ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public.login_fails FROM anon';
    EXECUTE 'REVOKE ALL ON public.ai_daily_usage FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public.login_fails FROM authenticated';
    EXECUTE 'REVOKE ALL ON public.ai_daily_usage FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT ALL ON public.login_fails TO service_role';
    EXECUTE 'GRANT ALL ON public.ai_daily_usage TO service_role';
  END IF;
END $$;
