-- =============================================================================
-- betabug.sql — data-first backend for the <beta-bug> web component
-- =============================================================================
--
-- PostgreSQL 13+. Built for PostgREST conventions, so the API in betabug.openAPI.json is
-- generated from this schema with no hand-written endpoints. The same works with Supabase or
-- Neon's Data API, which speak the PostgREST protocol.
--
--   Tables in schema `betabug`     -> REST resources   (/apps, /poll_rules, /reports, ...)
--   Functions in schema `betabug`  -> RPC endpoints    (/rpc/config, /rpc/report, ...)
--   Grants to roles                -> who may call what
--   COMMENTs                       -> descriptions in PostgREST's generated OpenAPI
--
-- PostgREST settings (postgrest.conf or PGRST_* env vars):
--   db-schemas  = "betabug"         (or add it to an existing list; clients then send
--                                    Accept-Profile/Content-Profile: betabug, which the widget does)
--   db-anon-role = "betabug_web"    (the widget calls without logging in)
--   jwt-secret  = "<secret>"        (admin calls use a JWT with {"role": "betabug_admin"})
--
-- Roles:
--   betabug_web    may only call /rpc/config, /rpc/report and /rpc/poll_response. It has no
--                  table access; the write functions validate input and run as the owner.
--   betabug_admin  manages apps, poll rules/questions and statuses, and reads/triages reports.
--   Grant both to the role PostgREST connects as, e.g.:  GRANT betabug_web, betabug_admin TO authenticator;
--
-- Internals (triggers, helpers) live in `betabug_private`, which is not exposed over HTTP.
--
-- Safe to re-run: objects are created with IF NOT EXISTS / OR REPLACE.
-- =============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS betabug;
CREATE SCHEMA IF NOT EXISTS betabug_private;

COMMENT ON SCHEMA betabug IS
  'Betabug API: control file, telemetry intake and admin for the <beta-bug> web component.';

-- Note: functions are executable by PUBLIC by default. The Privileges section revokes that
-- after the functions are created and grants each one explicitly.

-- -----------------------------------------------------------------------------
-- Roles
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'betabug_web') THEN
    CREATE ROLE betabug_web NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'betabug_admin') THEN
    CREATE ROLE betabug_admin NOLOGIN;
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- Shared helpers (private)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION betabug_private.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

-- Is a row live right now, and is this session inside its rollout percentage?
-- The hash is stable per (session, row), so a session keeps seeing the same subset.
CREATE OR REPLACE FUNCTION betabug_private.is_live(
  p_active boolean, p_starts timestamptz, p_ends timestamptz,
  p_rollout smallint, p_session text, p_salt text
) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT p_active
     AND (p_starts IS NULL OR p_starts <= now())
     AND (p_ends IS NULL OR p_ends > now())
     AND (p_rollout >= 100
          OR (p_session IS NOT NULL AND p_rollout > 0
              AND abs(hashtext(p_session || ':' || p_salt)::bigint) % 100 < p_rollout))
$$;

-- -----------------------------------------------------------------------------
-- Control tables: what the widget shows
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS betabug.apps (
  id              text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9_-]{0,62}$'),
  name            text NOT NULL,
  refresh_seconds integer NOT NULL DEFAULT 300 CHECK (refresh_seconds >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE betabug.apps IS 'Each site/app that embeds <beta-bug app="..."> has a row here.';
COMMENT ON COLUMN betabug.apps.refresh_seconds IS
  'Sent to the widget as "refresh": how often it re-fetches its control file (0 = once per page load).';

CREATE TABLE IF NOT EXISTS betabug.poll_rules (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  app_id          text NOT NULL DEFAULT 'default' REFERENCES betabug.apps (id) ON UPDATE CASCADE ON DELETE CASCADE,
  url             text,
  event           text,
  attention       text NOT NULL DEFAULT 'flap'
                  CHECK (attention IN ('flap', 'wave', 'heartbeat', 'none', 'show', 'show_at_first_view')),
  active          boolean NOT NULL DEFAULT true,
  starts_at       timestamptz,
  ends_at         timestamptz,
  rollout_percent smallint NOT NULL DEFAULT 100 CHECK (rollout_percent BETWEEN 0 AND 100),
  sort_order      integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (url IS NOT NULL OR event IS NOT NULL),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS poll_rules_app_idx ON betabug.poll_rules (app_id) WHERE active;
COMMENT ON TABLE betabug.poll_rules IS
  'When to ask: a page (url pattern) and/or an event name passed to the widget''s trigger().';
COMMENT ON COLUMN betabug.poll_rules.url IS
  'Before "#" matches the end of the path; after "#" the hash route exactly; "*" is a wildcard.';
COMMENT ON COLUMN betabug.poll_rules.rollout_percent IS 'Share of widget sessions that get this rule.';

CREATE TABLE IF NOT EXISTS betabug.poll_questions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rule_id    bigint NOT NULL REFERENCES betabug.poll_rules (id) ON DELETE CASCADE,
  poll_key   text NOT NULL CHECK (length(poll_key) BETWEEN 1 AND 100),
  question   text NOT NULL CHECK (length(question) BETWEEN 1 AND 1000),
  answers    text[] NOT NULL DEFAULT '{}',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rule_id, poll_key)
);
CREATE INDEX IF NOT EXISTS poll_questions_rule_idx ON betabug.poll_questions (rule_id);
COMMENT ON TABLE betabug.poll_questions IS 'The questions a rule asks, in sort_order.';
COMMENT ON COLUMN betabug.poll_questions.poll_key IS
  'The widget''s "p". Browsers remember answers per key, so keep keys unique within an app and never reuse one.';
COMMENT ON COLUMN betabug.poll_questions.answers IS
  'Answer choices. Include ''{free_text}'' for a free-text box; empty = free text only.';

CREATE TABLE IF NOT EXISTS betabug.status_records (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  app_id          text NOT NULL DEFAULT 'default' REFERENCES betabug.apps (id) ON UPDATE CASCADE ON DELETE CASCADE,
  status_key      text NOT NULL CHECK (length(status_key) BETWEEN 1 AND 100),
  url             text,
  event           text,
  message         text NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
  label           text CHECK (length(label) <= 40),
  attention       text NOT NULL DEFAULT 'heartbeat' CHECK (attention IN ('flap', 'wave', 'heartbeat', 'none')),
  color           text CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  active          boolean NOT NULL DEFAULT true,
  starts_at       timestamptz,
  ends_at         timestamptz,
  rollout_percent smallint NOT NULL DEFAULT 100 CHECK (rollout_percent BETWEEN 0 AND 100),
  sort_order      integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app_id, status_key),
  CHECK (url IS NOT NULL OR event IS NOT NULL),
  CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS status_records_app_idx ON betabug.status_records (app_id) WHERE active;
COMMENT ON TABLE betabug.status_records IS
  'Notices shown on the tab and in a speech bubble, e.g. "We know this feature is buggy right now". '
  'Use starts_at/ends_at to schedule them.';
COMMENT ON COLUMN betabug.status_records.status_key IS
  'The widget''s status "id"; "Got it" dismissals are remembered per key for the browser session.';

-- -----------------------------------------------------------------------------
-- Intake tables: what the widget sends
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS betabug.reports (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  app_id       text NOT NULL REFERENCES betabug.apps (id) ON UPDATE CASCADE ON DELETE CASCADE,
  received_at  timestamptz NOT NULL DEFAULT now(),
  session_id   text NOT NULL,
  category     text NOT NULL CHECK (category IN ('bug', 'feature', 'general')),
  trigger      text CHECK (trigger IN ('error-alert', 'user')),
  description  text,
  page_url     text,
  user_agent   text,
  viewport     jsonb,
  client_ts    timestamptz,
  statuses     text[] NOT NULL DEFAULT '{}',
  errors       jsonb NOT NULL DEFAULT '[]',
  activity     jsonb NOT NULL DEFAULT '[]',
  payload      jsonb NOT NULL,
  triage_state text NOT NULL DEFAULT 'new' CHECK (triage_state IN ('new', 'triaged', 'resolved', 'wontfix')),
  notes        text
);
CREATE INDEX IF NOT EXISTS reports_app_received_idx ON betabug.reports (app_id, received_at DESC);
CREATE INDEX IF NOT EXISTS reports_open_idx ON betabug.reports (app_id, received_at DESC) WHERE triage_state = 'new';
COMMENT ON TABLE betabug.reports IS 'Bug reports and feedback from the widget (POST /rpc/report).';
COMMENT ON COLUMN betabug.reports.statuses IS 'Status notices showing when the report was sent.';
COMMENT ON COLUMN betabug.reports.payload IS 'The original payload, verbatim.';

CREATE TABLE IF NOT EXISTS betabug.poll_responses (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  app_id      text NOT NULL REFERENCES betabug.apps (id) ON UPDATE CASCADE ON DELETE CASCADE,
  received_at timestamptz NOT NULL DEFAULT now(),
  session_id  text NOT NULL,
  poll_key    text NOT NULL,
  question    text,
  options     jsonb NOT NULL DEFAULT '[]',
  answer      text NOT NULL,
  free_text   boolean NOT NULL DEFAULT false,
  trigger     jsonb,
  page_url    text,
  user_agent  text,
  statuses    text[] NOT NULL DEFAULT '{}',
  payload     jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS poll_responses_poll_idx ON betabug.poll_responses (app_id, poll_key, received_at DESC);
COMMENT ON TABLE betabug.poll_responses IS
  'Poll answers from the widget (POST /rpc/poll_response). Kept even when the poll came from the '
  'static fallback file rather than poll_questions.';

-- updated_at triggers
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['apps', 'poll_rules', 'poll_questions', 'status_records'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS touch_updated_at ON betabug.%I', t);
    EXECUTE format(
      'CREATE TRIGGER touch_updated_at BEFORE UPDATE ON betabug.%I '
      'FOR EACH ROW EXECUTE FUNCTION betabug_private.touch_updated_at()', t);
  END LOOP;
END
$$;

-- -----------------------------------------------------------------------------
-- Admin view: answer counts
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW betabug.poll_results AS
SELECT app_id,
       poll_key,
       max(question)                                  AS question,
       CASE WHEN free_text THEN '{free_text}' ELSE answer END AS answer,
       count(*)::integer                              AS responses,
       count(DISTINCT session_id)::integer            AS sessions,
       max(received_at)                               AS last_answered_at
FROM betabug.poll_responses
GROUP BY app_id, poll_key, CASE WHEN free_text THEN '{free_text}' ELSE answer END;
COMMENT ON VIEW betabug.poll_results IS
  'Answer counts per poll. Typed answers are grouped as "{free_text}"; read them from poll_responses.';

-- -----------------------------------------------------------------------------
-- GET /rpc/config — the widget's control file
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION betabug.config(app text DEFAULT 'default', page text DEFAULT NULL, session_id text DEFAULT NULL)
RETURNS json
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = betabug, betabug_private, pg_temp
AS $$
DECLARE
  v_app    betabug.apps;
  v_result json;
BEGIN
  SELECT * INTO v_app FROM betabug.apps a WHERE a.id = config.app;
  IF NOT FOUND THEN
    -- P0002 is mapped to HTTP 404 by PostgREST.
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = format('Unknown app "%s"', config.app);
  END IF;

  -- `page` is accepted for future server-side targeting; the widget matches url/event itself.
  SELECT json_build_object(
    'app', v_app.id,
    'version', (
      SELECT extract(epoch FROM greatest(
               v_app.updated_at,
               (SELECT max(r.updated_at) FROM poll_rules r WHERE r.app_id = v_app.id),
               (SELECT max(q.updated_at) FROM poll_questions q JOIN poll_rules r ON r.id = q.rule_id WHERE r.app_id = v_app.id),
               (SELECT max(s.updated_at) FROM status_records s WHERE s.app_id = v_app.id)))::bigint::text),
    'refresh', v_app.refresh_seconds,
    'polls', coalesce((
      SELECT json_agg(rule_json ORDER BY sort_order, id)
      FROM (
        SELECT r.sort_order, r.id,
               json_strip_nulls(json_build_object(
                 'id', r.id::text,
                 'url', r.url,
                 'event', r.event,
                 'attention', r.attention,
                 'polls', (SELECT json_agg(json_build_object('p', q.poll_key, 'q', q.question, 'a', to_json(q.answers))
                                           ORDER BY q.sort_order, q.id)
                           FROM poll_questions q WHERE q.rule_id = r.id))) AS rule_json
        FROM poll_rules r
        WHERE r.app_id = v_app.id
          AND is_live(r.active, r.starts_at, r.ends_at, r.rollout_percent, config.session_id, 'poll:' || r.id)
          AND EXISTS (SELECT 1 FROM poll_questions q WHERE q.rule_id = r.id)
      ) rules), '[]'::json),
    'status', coalesce((
      SELECT json_agg(json_strip_nulls(json_build_object(
               'id', s.status_key,
               'url', s.url,
               'event', s.event,
               'message', s.message,
               'label', s.label,
               'attention', s.attention,
               'color', s.color)) ORDER BY s.sort_order, s.id)
      FROM status_records s
      WHERE s.app_id = v_app.id
        AND is_live(s.active, s.starts_at, s.ends_at, s.rollout_percent, config.session_id, 'status:' || s.id)
    ), '[]'::json)
  ) INTO v_result;

  RETURN v_result;
END
$$;
COMMENT ON FUNCTION betabug.config(text, text, text) IS
  'The <beta-bug> control file for an app: live poll rules and status records. Same shape as the static betabug.json fallback.';

-- -----------------------------------------------------------------------------
-- POST /rpc/report — bug report / feedback intake
-- A single unnamed json parameter makes PostgREST pass the request body as-is.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION betabug.report(json)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = betabug, pg_temp
AS $$
DECLARE
  p     jsonb := $1::jsonb;
  v_app text;
  v_id  bigint;
  v_at  timestamptz;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p->>'kind' IS DISTINCT FROM 'report' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Expected a report payload with "kind": "report"';
  END IF;
  IF length($1::text) > 200000 THEN
    RAISE EXCEPTION USING ERRCODE = '54000', MESSAGE = 'Report payload too large (max 200 KB)';
  END IF;
  IF coalesce(p->>'sessionId', '') = '' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '"sessionId" is required';
  END IF;
  v_app := coalesce(nullif(p->>'app', ''), 'default');
  IF NOT EXISTS (SELECT 1 FROM apps WHERE id = v_app) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('Unknown app "%s"', v_app);
  END IF;

  INSERT INTO reports (app_id, session_id, category, trigger, description, page_url, user_agent,
                       viewport, client_ts, statuses, errors, activity, payload)
  VALUES (
    v_app,
    left(p->>'sessionId', 100),
    coalesce(p->>'category', 'general'),
    p->>'trigger',
    left(p->>'description', 10000),
    left(p #>> '{context,url}', 2000),
    left(p #>> '{context,userAgent}', 1000),
    p #> '{context,viewport}',
    (p #>> '{context,timestamp}')::timestamptz,
    CASE WHEN jsonb_typeof(p #> '{context,status}') = 'array'
         THEN ARRAY(SELECT left(jsonb_array_elements_text(p #> '{context,status}'), 100)) ELSE '{}' END,
    CASE WHEN jsonb_typeof(p #> '{logs,errors}') = 'array' THEN p #> '{logs,errors}' ELSE '[]' END,
    CASE WHEN jsonb_typeof(p #> '{logs,activity}') = 'array' THEN p #> '{logs,activity}' ELSE '[]' END,
    p
  )
  RETURNING id, received_at INTO v_id, v_at;

  RETURN json_build_object('id', v_id, 'received_at', v_at);
END
$$;
COMMENT ON FUNCTION betabug.report(json) IS 'Store a <beta-bug> report. Body: the widget''s Report payload.';

-- -----------------------------------------------------------------------------
-- POST /rpc/poll_response — poll answer intake
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION betabug.poll_response(json)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = betabug, pg_temp
AS $$
DECLARE
  p     jsonb := $1::jsonb;
  v_app text;
  v_id  bigint;
  v_at  timestamptz;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p->>'kind' IS DISTINCT FROM 'poll' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Expected a poll payload with "kind": "poll"';
  END IF;
  IF length($1::text) > 20000 THEN
    RAISE EXCEPTION USING ERRCODE = '54000', MESSAGE = 'Poll payload too large (max 20 KB)';
  END IF;
  IF coalesce(p->>'sessionId', '') = '' OR coalesce(p #>> '{poll,id}', '') = '' OR p->>'answer' IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '"sessionId", "poll.id" and "answer" are required';
  END IF;
  v_app := coalesce(nullif(p->>'app', ''), 'default');
  IF NOT EXISTS (SELECT 1 FROM apps WHERE id = v_app) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('Unknown app "%s"', v_app);
  END IF;

  INSERT INTO poll_responses (app_id, session_id, poll_key, question, options, answer, free_text,
                              trigger, page_url, user_agent, statuses, payload)
  VALUES (
    v_app,
    left(p->>'sessionId', 100),
    left(p #>> '{poll,id}', 100),
    left(p #>> '{poll,question}', 1000),
    CASE WHEN jsonb_typeof(p #> '{poll,options}') = 'array' THEN p #> '{poll,options}' ELSE '[]' END,
    left(p->>'answer', 5000),
    coalesce((p->>'freeText')::boolean, false),
    p->'trigger',
    left(p #>> '{context,url}', 2000),
    left(p #>> '{context,userAgent}', 1000),
    CASE WHEN jsonb_typeof(p #> '{context,status}') = 'array'
         THEN ARRAY(SELECT left(jsonb_array_elements_text(p #> '{context,status}'), 100)) ELSE '{}' END,
    p
  )
  RETURNING id, received_at INTO v_id, v_at;

  RETURN json_build_object('id', v_id, 'received_at', v_at);
END
$$;
COMMENT ON FUNCTION betabug.poll_response(json) IS 'Store a <beta-bug> poll answer. Body: the widget''s PollResponse payload.';

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------
REVOKE ALL ON ALL TABLES IN SCHEMA betabug FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA betabug FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA betabug_private FROM PUBLIC;

GRANT USAGE ON SCHEMA betabug TO betabug_web, betabug_admin;

-- Widget (anonymous): the three RPCs only.
GRANT EXECUTE ON FUNCTION betabug.config(text, text, text) TO betabug_web, betabug_admin;
GRANT EXECUTE ON FUNCTION betabug.report(json)             TO betabug_web, betabug_admin;
GRANT EXECUTE ON FUNCTION betabug.poll_response(json)      TO betabug_web, betabug_admin;

-- Admin: manage the control tables…
GRANT SELECT, INSERT, UPDATE, DELETE ON betabug.apps, betabug.poll_rules, betabug.poll_questions, betabug.status_records
  TO betabug_admin;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA betabug TO betabug_admin;
-- …read and triage intake (reports are append-only apart from triage fields).
GRANT SELECT, DELETE ON betabug.reports, betabug.poll_responses TO betabug_admin;
GRANT UPDATE (triage_state, notes) ON betabug.reports TO betabug_admin;
GRANT SELECT ON betabug.poll_results TO betabug_admin;

-- Tell a running PostgREST to reload its schema cache.
NOTIFY pgrst, 'reload schema';

-- -----------------------------------------------------------------------------
-- Seed: the default app
-- -----------------------------------------------------------------------------
INSERT INTO betabug.apps (id, name, refresh_seconds)
VALUES ('default', 'Default app', 300)
ON CONFLICT (id) DO NOTHING;

COMMIT;

-- =============================================================================
-- Optional sample data — mirrors the examples in betabug.json. Uncomment to load.
-- (Line comments on purpose: Postgres nests /* */ comments, and the url patterns contain "/*".)
-- =============================================================================
-- WITH r AS (
--   INSERT INTO betabug.poll_rules (app_id, url, attention)
--   VALUES ('default', 'monytyme.html#/app/cards/details', 'flap') RETURNING id
-- )
-- INSERT INTO betabug.poll_questions (rule_id, poll_key, question, answers)
-- SELECT id, 'T1', 'Do you track transactions?', ARRAY['Yes', 'Maybe', 'Not Likely', 'No'] FROM r;
--
-- WITH r AS (
--   INSERT INTO betabug.poll_rules (app_id, url, attention)
--   VALUES ('default', 'monytyme.html#/app/cashflows/clocks', 'show_at_first_view') RETURNING id
-- )
-- INSERT INTO betabug.poll_questions (rule_id, poll_key, question, answers)
-- SELECT id, 'C1', 'What do you think of the clocks?', ARRAY['They''re Fun', 'Meh', '{free_text}'] FROM r;
--
-- WITH r AS (
--   INSERT INTO betabug.poll_rules (app_id, event, attention)
--   VALUES ('default', 'newRecord', 'show') RETURNING id
-- )
-- INSERT INTO betabug.poll_questions (rule_id, poll_key, question, answers)
-- SELECT id, 'NR4', 'Can you think of a missing category?', ARRAY['No', '{free_text}'] FROM r;
--
-- INSERT INTO betabug.status_records (app_id, status_key, url, message, label, attention)
-- VALUES ('default', 'cards-buggy', 'monytyme.html#/app/cards/*',
--         'We know this feature is buggy right now', 'Heads up', 'heartbeat');
