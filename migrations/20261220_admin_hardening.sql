-- 管理后台安全加固：账号停用标记 + 敏感操作审计
-- 只新增表，不改动 users / admins / quiz_state / sessions 结构。
-- 用法：meoo db migrate --name admin_hardening --sql "$(cat migrations/20261220_admin_hardening.sql)"
--      或直接在 Supabase SQL Editor 执行。

CREATE TABLE IF NOT EXISTS public.user_flags(
  username   text PRIMARY KEY,
  disabled   integer NOT NULL DEFAULT 0,
  reason     text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_flags_disabled ON public.user_flags(disabled);

CREATE TABLE IF NOT EXISTS public.audit_log(
  id     bigserial PRIMARY KEY,
  ts     timestamptz NOT NULL DEFAULT now(),
  actor  text NOT NULL DEFAULT '',
  action text NOT NULL,
  target text NOT NULL DEFAULT '',
  ip     text NOT NULL DEFAULT '',
  detail text NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_audit_log_ts ON public.audit_log(ts DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_action ON public.audit_log(action);

-- 服务端用 service_role key 访问，行级权限保持收紧：仅 service_role 可读写
ALTER TABLE public.user_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public.user_flags FROM anon';
    EXECUTE 'REVOKE ALL ON public.audit_log FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public.user_flags FROM authenticated';
    EXECUTE 'REVOKE ALL ON public.audit_log FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT ALL ON public.user_flags TO service_role';
    EXECUTE 'GRANT ALL ON public.audit_log TO service_role';
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.audit_log_id_seq TO service_role';
  END IF;
END $$;
