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
