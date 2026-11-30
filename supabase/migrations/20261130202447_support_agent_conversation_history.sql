CREATE TABLE public.support_agent_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  auth_session_id text NOT NULL,
  workspace_id uuid NOT NULL,
  next_turn bigint NOT NULL DEFAULT 1 CHECK (next_turn > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_user_id, auth_session_id, workspace_id)
);

CREATE TABLE public.support_agent_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL
    REFERENCES public.support_agent_conversations(id) ON DELETE CASCADE,
  turn_number bigint NOT NULL CHECK (turn_number > 0),
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 20000),
  include_in_model_context boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, turn_number, role)
);

ALTER TABLE public.support_agent_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_agent_conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.support_agent_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_agent_messages FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.support_agent_conversations
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.support_agent_messages
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.support_agent_conversations
  TO service_role;
GRANT SELECT, INSERT, DELETE ON TABLE public.support_agent_messages
  TO service_role;

CREATE OR REPLACE FUNCTION public.support_agent_begin_turn(
  p_user_id uuid,
  p_auth_session_id text,
  p_workspace_id uuid,
  p_message text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_conversation_id uuid;
  v_turn_number bigint;
  v_history jsonb;
BEGIN
  IF p_user_id IS NULL
     OR p_auth_session_id IS NULL
     OR p_auth_session_id = ''
     OR p_workspace_id IS NULL
     OR p_message IS NULL
     OR char_length(p_message) NOT BETWEEN 1 AND 3000 THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'support_agent_turn_invalid';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.workspace_memberships AS membership
    WHERE membership.member_user_id = p_user_id
      AND membership.workspace_id = p_workspace_id
      AND membership.status = 'active'
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'workspace_access_denied';
  END IF;

  DELETE FROM public.support_agent_conversations AS expired
  WHERE expired.owner_user_id = p_user_id
    AND expired.auth_session_id <> p_auth_session_id
    AND NOT EXISTS (
      SELECT 1
      FROM auth.sessions AS active_session
      WHERE active_session.id::text = expired.auth_session_id
        AND active_session.user_id = expired.owner_user_id
    );

  INSERT INTO public.support_agent_conversations (
    owner_user_id,
    auth_session_id,
    workspace_id
  )
  VALUES (p_user_id, p_auth_session_id, p_workspace_id)
  ON CONFLICT (owner_user_id, auth_session_id, workspace_id) DO NOTHING;

  SELECT conversation.id
  INTO v_conversation_id
  FROM public.support_agent_conversations AS conversation
  WHERE conversation.owner_user_id = p_user_id
    AND conversation.auth_session_id = p_auth_session_id
    AND conversation.workspace_id = p_workspace_id
  FOR UPDATE;

  UPDATE public.support_agent_conversations AS conversation
  SET next_turn = conversation.next_turn + 1,
      last_activity_at = now()
  WHERE conversation.id = v_conversation_id
  RETURNING conversation.next_turn - 1
  INTO v_turn_number;

  WITH recent_turns AS (
    SELECT user_message.turn_number
    FROM public.support_agent_messages AS user_message
    JOIN public.support_agent_messages AS assistant_message
      ON assistant_message.conversation_id = user_message.conversation_id
     AND assistant_message.turn_number = user_message.turn_number
     AND assistant_message.role = 'assistant'
     AND assistant_message.include_in_model_context
    WHERE user_message.conversation_id = v_conversation_id
      AND user_message.role = 'user'
      AND user_message.include_in_model_context
    ORDER BY user_message.turn_number DESC
    LIMIT 6
  ),
  selected_messages AS (
    SELECT
      message.turn_number,
      message.role,
      pg_catalog.left(message.content, 2000) AS content,
      CASE message.role WHEN 'user' THEN 0 ELSE 1 END AS role_order
    FROM public.support_agent_messages AS message
    JOIN recent_turns AS recent
      ON recent.turn_number = message.turn_number
    WHERE message.conversation_id = v_conversation_id
      AND message.include_in_model_context
  )
  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'role', selected.role,
        'content', selected.content
      )
      ORDER BY selected.turn_number, selected.role_order
    ),
    '[]'::jsonb
  )
  INTO v_history
  FROM selected_messages AS selected;

  INSERT INTO public.support_agent_messages (
    conversation_id,
    turn_number,
    role,
    content
  )
  VALUES (v_conversation_id, v_turn_number, 'user', p_message);

  RETURN pg_catalog.jsonb_build_object(
    'conversation_id', v_conversation_id,
    'turn_number', v_turn_number,
    'history', v_history
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.support_agent_complete_turn(
  p_user_id uuid,
  p_auth_session_id text,
  p_conversation_id uuid,
  p_turn_number bigint,
  p_answer text,
  p_include_in_model_context boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_existing_answer text;
  v_existing_context boolean;
BEGIN
  IF p_user_id IS NULL
     OR p_auth_session_id IS NULL
     OR p_conversation_id IS NULL
     OR p_turn_number IS NULL
     OR p_turn_number < 1
     OR p_answer IS NULL
     OR char_length(p_answer) NOT BETWEEN 1 AND 20000
     OR p_include_in_model_context IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'support_agent_reply_invalid';
  END IF;

  PERFORM 1
  FROM public.support_agent_conversations AS conversation
  WHERE conversation.id = p_conversation_id
    AND conversation.owner_user_id = p_user_id
    AND conversation.auth_session_id = p_auth_session_id
  FOR UPDATE;

  IF NOT FOUND OR NOT EXISTS (
    SELECT 1
    FROM public.support_agent_messages AS user_message
    WHERE user_message.conversation_id = p_conversation_id
      AND user_message.turn_number = p_turn_number
      AND user_message.role = 'user'
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'support_agent_turn_not_found';
  END IF;

  INSERT INTO public.support_agent_messages (
    conversation_id,
    turn_number,
    role,
    content,
    include_in_model_context
  )
  VALUES (
    p_conversation_id,
    p_turn_number,
    'assistant',
    p_answer,
    p_include_in_model_context
  )
  ON CONFLICT (conversation_id, turn_number, role) DO NOTHING;

  SELECT message.content, message.include_in_model_context
  INTO v_existing_answer, v_existing_context
  FROM public.support_agent_messages AS message
  WHERE message.conversation_id = p_conversation_id
    AND message.turn_number = p_turn_number
    AND message.role = 'assistant';

  IF v_existing_answer IS DISTINCT FROM p_answer
     OR v_existing_context IS DISTINCT FROM p_include_in_model_context THEN
    RAISE EXCEPTION USING
      ERRCODE = '23505',
      MESSAGE = 'support_agent_turn_already_completed';
  END IF;

  UPDATE public.support_agent_conversations
  SET last_activity_at = now()
  WHERE id = p_conversation_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.support_agent_get_history(
  p_user_id uuid,
  p_auth_session_id text,
  p_workspace_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_conversation_id uuid;
  v_history jsonb;
BEGIN
  IF p_user_id IS NULL
     OR p_auth_session_id IS NULL
     OR p_workspace_id IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM public.workspace_memberships AS membership
       WHERE membership.member_user_id = p_user_id
         AND membership.workspace_id = p_workspace_id
         AND membership.status = 'active'
     ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'workspace_access_denied';
  END IF;

  DELETE FROM public.support_agent_conversations AS expired
  WHERE expired.owner_user_id = p_user_id
    AND expired.auth_session_id <> p_auth_session_id
    AND NOT EXISTS (
      SELECT 1
      FROM auth.sessions AS active_session
      WHERE active_session.id::text = expired.auth_session_id
        AND active_session.user_id = expired.owner_user_id
    );

  SELECT conversation.id
  INTO v_conversation_id
  FROM public.support_agent_conversations AS conversation
  WHERE conversation.owner_user_id = p_user_id
    AND conversation.auth_session_id = p_auth_session_id
    AND conversation.workspace_id = p_workspace_id;

  IF v_conversation_id IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  WITH recent_turns AS (
    SELECT message.turn_number
    FROM public.support_agent_messages AS message
    WHERE message.conversation_id = v_conversation_id
    GROUP BY message.turn_number
    ORDER BY message.turn_number DESC
    LIMIT 50
  ),
  selected_messages AS (
    SELECT
      message.turn_number,
      message.role,
      message.content,
      CASE message.role WHEN 'user' THEN 0 ELSE 1 END AS role_order
    FROM public.support_agent_messages AS message
    JOIN recent_turns AS recent
      ON recent.turn_number = message.turn_number
    WHERE message.conversation_id = v_conversation_id
  )
  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'role', selected.role,
        'content', selected.content
      )
      ORDER BY selected.turn_number, selected.role_order
    ),
    '[]'::jsonb
  )
  INTO v_history
  FROM selected_messages AS selected;

  RETURN v_history;
END;
$function$;

CREATE OR REPLACE FUNCTION public.support_agent_delete_session(
  p_user_id uuid,
  p_auth_session_id text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_auth_session_id IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'support_agent_session_invalid';
  END IF;

  DELETE FROM public.support_agent_conversations AS conversation
  WHERE conversation.owner_user_id = p_user_id
    AND conversation.auth_session_id = p_auth_session_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.support_agent_begin_turn(uuid, text, uuid, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.support_agent_complete_turn(uuid, text, uuid, bigint, text, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.support_agent_get_history(uuid, text, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.support_agent_delete_session(uuid, text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.support_agent_begin_turn(uuid, text, uuid, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.support_agent_complete_turn(uuid, text, uuid, bigint, text, boolean)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.support_agent_get_history(uuid, text, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.support_agent_delete_session(uuid, text)
  TO service_role;
