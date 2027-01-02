-- 中医外科学抽题练习 · Meoo 云 PostgreSQL（Supabase）建表脚本
-- 用法（在项目根目录执行）：
--   meoo db migrate --name zywkx_init --sql "$(cat deploy/meoo_schema.sql)"
-- 注意：服务端使用 SUPABASE_SERVICE_ROLE_KEY 访问（绕过 RLS）；开启 RLS 后 anon key 无法读写，保护数据。

CREATE TABLE IF NOT EXISTS public.admins (
  username text PRIMARY KEY,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.users (
  username text PRIMARY KEY,
  display_name text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  must_change_password integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.sessions (
  token_hash text PRIMARY KEY,
  kind text NOT NULL,
  username text NOT NULL,
  expires_at bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON public.sessions(kind, username);

CREATE TABLE IF NOT EXISTS public.quiz_state (
  owner_id text PRIMARY KEY,
  owner_name text,
  state text NOT NULL,
  rev integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 仅服务端 service_role 可访问；匿名/普通 key 无法读写
ALTER TABLE public.admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_state ENABLE ROW LEVEL SECURITY;

-- 给 Supabase 的 service_role 显式授予表权限（服务端 REST 使用该 role；仍受 RLS 保护）
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO service_role';
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE public.admins, public.users, public.sessions, public.quiz_state TO service_role';
  END IF;
END $$;


-- 进度保存函数：在数据库内原子校验版本号并 +1，避免依赖 REST 读（存在约 1–2 秒复制延迟）。
-- 返回一行：ok=true 表示写入成功，rev 为新版本号；ok=false 表示版本冲突，rev/state/updated_at 为云端当前数据。
CREATE OR REPLACE FUNCTION public.save_quiz_state(
  p_owner_id text,
  p_owner_name text,
  p_state text,
  p_base_rev integer,
  p_updated_at timestamptz
) RETURNS TABLE(ok boolean, rev integer, state text, updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.quiz_state%ROWTYPE;
BEGIN
  IF p_base_rev <= 0 THEN
    INSERT INTO public.quiz_state AS q (owner_id, owner_name, state, rev, updated_at)
    VALUES (p_owner_id, p_owner_name, p_state, 1, p_updated_at)
    ON CONFLICT (owner_id) DO NOTHING;
    IF FOUND THEN
      RETURN QUERY SELECT true, 1, NULL::text, p_updated_at;
      RETURN;
    END IF;
  ELSE
    UPDATE public.quiz_state AS q
       SET owner_name = p_owner_name,
           state = p_state,
           rev = p_base_rev + 1,
           updated_at = p_updated_at
     WHERE q.owner_id = p_owner_id AND q.rev = p_base_rev;
    IF FOUND THEN
      RETURN QUERY SELECT true, p_base_rev + 1, NULL::text, p_updated_at;
      RETURN;
    END IF;
  END IF;

  SELECT * INTO v_row FROM public.quiz_state q WHERE q.owner_id = p_owner_id;
  IF v_row.owner_id IS NULL THEN
    -- 极端情况：记录不存在但 base_rev>0（如云端数据被清空），按首次建记录处理
    INSERT INTO public.quiz_state AS q (owner_id, owner_name, state, rev, updated_at)
    VALUES (p_owner_id, p_owner_name, p_state, 1, p_updated_at)
    ON CONFLICT (owner_id) DO NOTHING;
    IF FOUND THEN
      RETURN QUERY SELECT true, 1, NULL::text, p_updated_at;
      RETURN;
    END IF;
    SELECT * INTO v_row FROM public.quiz_state q WHERE q.owner_id = p_owner_id;
  END IF;

  IF v_row.owner_id IS NULL THEN
    RETURN QUERY SELECT false, 0, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  RETURN QUERY SELECT false, v_row.rev, v_row.state, v_row.updated_at;
END;
$$;

-- 仅允许服务端 service_role 调用（anon / authenticated 无法通过 PostgREST RPC 触发）
REVOKE ALL ON FUNCTION public.save_quiz_state(text, text, text, integer, timestamptz) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.save_quiz_state(text, text, text, integer, timestamptz) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.save_quiz_state(text, text, text, integer, timestamptz) FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.save_quiz_state(text, text, text, integer, timestamptz) TO service_role';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 账号停用标记 + 敏感操作审计（v3.5.0 后台安全加固，只新增表，不改既有表结构）
-- 与 migrations/20261220_admin_hardening.sql 等价，重复执行安全。
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- AI 自查可疑题（v3.9.5）：学生自查被判「可能有问题」时的质疑明细，
-- 后台按 (bank, qid) 聚合成可疑题清单。只新增表。
-- 与 migrations/20261229_120000_ai_doubts.sql 等价，重复执行安全。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_doubts(
  id       bigserial PRIMARY KEY,
  ts       timestamptz NOT NULL DEFAULT now(),
  bank     text NOT NULL DEFAULT '',
  qid      text NOT NULL,
  no       text NOT NULL DEFAULT '',
  username text NOT NULL DEFAULT '',
  verdict  text NOT NULL DEFAULT '',
  reason   text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_ai_doubts_ts ON public.ai_doubts(ts DESC);
CREATE INDEX IF NOT EXISTS idx_ai_doubts_bank ON public.ai_doubts(bank, qid);

ALTER TABLE public.ai_doubts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public.ai_doubts FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public.ai_doubts FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT ALL ON public.ai_doubts TO service_role';
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.ai_doubts_id_seq TO service_role';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 兑换码额度（未发布）：公共 AI 通道额外解析次数，由服务端记账。
-- 与 migrations/20261231_120000_ai_credits.sql 等价，重复执行安全。
-- 未建此表时服务端退回进程内兜底：能兑换，但重启后余额丢失。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_credits(
  username   text PRIMARY KEY,
  balance    integer NOT NULL DEFAULT 0,
  redeemed   text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_credits_updated ON public.ai_credits(updated_at);

ALTER TABLE public.ai_credits ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public.ai_credits FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public.ai_credits FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT ALL ON public.ai_credits TO service_role';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 通用应用设置（公共 AI 解析通道开关 ai_public_enabled）
-- 与 migrations/20270101_081616_app_settings.sql 等价，重复执行安全。
-- 未建此表时开关默认开启、后台切换提示保存失败（不影响刷题主流程）。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_settings(
  key        text PRIMARY KEY,
  value      text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public.app_settings FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON public.app_settings FROM authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT ALL ON public.app_settings TO service_role';
  END IF;
END $$;
