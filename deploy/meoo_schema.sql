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
