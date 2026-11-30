CREATE OR REPLACE FUNCTION public.support_agent_search_projects(
  p_workspace_id uuid,
  p_search text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_project_number integer DEFAULT NULL,
  p_limit integer DEFAULT 8
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 8), 1), 20);
  v_search text := NULLIF(BTRIM(p_search), '');
  v_total_count bigint;
  v_records jsonb;
BEGIN
  IF p_workspace_id IS NULL
     OR NOT public.current_actor_is_workspace_member(p_workspace_id) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'workspace_access_denied';
  END IF;

  IF LENGTH(v_search) > 120 THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'workspace_search_too_long';
  END IF;

  IF p_status IS NOT NULL
     AND p_status NOT IN (
       'active',
       'setup',
       'ready',
       'in_progress',
       'on_hold',
       'completed',
       'cancelled'
     ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'workspace_project_status_invalid';
  END IF;

  WITH matching AS (
    SELECT
      project.id AS project_id,
      project.project_number,
      project.name,
      project.status,
      account.display_name AS account_name,
      project.service_category,
      LEFT(project.scope_summary, 400) AS scope_summary,
      LEFT(project.setup_next_action, 240) AS next_action,
      project.contracted_completion_on,
      project.updated_at
    FROM public.projects AS project
    LEFT JOIN public.business_accounts AS account
      ON account.workspace_id = project.workspace_id
     AND account.id = project.account_id
    WHERE project.workspace_id = p_workspace_id
      AND (p_project_number IS NULL OR project.project_number = p_project_number)
      AND (
        p_status IS NULL
        OR (
          p_status = 'active'
          AND project.status NOT IN ('completed', 'cancelled')
        )
        OR project.status = p_status
      )
      AND (
        v_search IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM UNNEST(REGEXP_SPLIT_TO_ARRAY(v_search, '\s+')) AS term
          WHERE term <> ''
            AND NOT (
              COALESCE(project.name, '') ILIKE '%' || term || '%'
              OR COALESCE(project.status, '') ILIKE '%' || term || '%'
              OR COALESCE(account.display_name, '') ILIKE '%' || term || '%'
              OR COALESCE(project.service_category, '') ILIKE '%' || term || '%'
              OR COALESCE(project.scope_summary, '') ILIKE '%' || term || '%'
              OR COALESCE(project.setup_next_action, '') ILIKE '%' || term || '%'
            )
        )
      )
  ),
  page AS (
    SELECT *
    FROM matching
    ORDER BY updated_at DESC, project_number DESC
    LIMIT v_limit
  )
  SELECT
    (SELECT COUNT(*) FROM matching),
    COALESCE(
      (
        SELECT JSONB_AGG(
          JSONB_BUILD_OBJECT(
            'projectNumber', page.project_number,
            'name', page.name,
            'status', page.status,
            'accountName', page.account_name,
            'serviceCategory', page.service_category,
            'scopeSummary', page.scope_summary,
            'nextAction', page.next_action,
            'contractedCompletionOn', page.contracted_completion_on,
            'updatedAt', page.updated_at,
            'openTaskCount', (
              SELECT COUNT(*)
              FROM public.project_delivery_schedule_activities AS activity
              WHERE activity.workspace_id = p_workspace_id
                AND activity.project_id = page.project_id
                AND activity.archived_at IS NULL
                AND activity.status IN ('todo', 'in_progress', 'blocked')
            ),
            'openTasks', COALESCE(
              (
                SELECT JSONB_AGG(
                  JSONB_BUILD_OBJECT(
                    'title', LEFT(open_task.title, 160),
                    'description', LEFT(open_task.description, 240),
                    'dueOn', open_task.due_on,
                    'status', open_task.status,
                    'kind', open_task.kind
                  )
                  ORDER BY open_task.due_on ASC NULLS LAST,
                    CASE open_task.status
                      WHEN 'blocked' THEN 0
                      WHEN 'in_progress' THEN 1
                      ELSE 2
                    END,
                    open_task.created_at ASC,
                    open_task.id ASC
                )
                FROM (
                  SELECT
                    activity.id,
                    activity.title,
                    activity.description,
                    activity.due_on,
                    activity.status,
                    activity.kind,
                    activity.created_at
                  FROM public.project_delivery_schedule_activities AS activity
                  WHERE activity.workspace_id = p_workspace_id
                    AND activity.project_id = page.project_id
                    AND activity.archived_at IS NULL
                    AND activity.status IN ('todo', 'in_progress', 'blocked')
                  ORDER BY activity.due_on ASC NULLS LAST,
                    CASE activity.status
                      WHEN 'blocked' THEN 0
                      WHEN 'in_progress' THEN 1
                      ELSE 2
                    END,
                    activity.created_at ASC,
                    activity.id ASC
                  LIMIT 10
                ) AS open_task
              ),
              '[]'::jsonb
            )
          )
          ORDER BY page.updated_at DESC, page.project_number DESC
        )
        FROM page
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_records;

  RETURN JSONB_BUILD_OBJECT(
    'recordType', 'projects',
    'totalCount', v_total_count,
    'truncated', v_total_count > v_limit,
    'records', v_records
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.support_agent_search_projects(
  uuid,
  text,
  text,
  integer,
  integer
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.support_agent_search_projects(
  uuid,
  text,
  text,
  integer,
  integer
) TO authenticated;
