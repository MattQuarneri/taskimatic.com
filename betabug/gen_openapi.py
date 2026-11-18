"""Generates betabug.openAPI.json (OpenAPI 3.1). Run: python3 gen_openapi.py <out-path>"""
import json
import sys

REF = lambda name: {"$ref": f"#/components/schemas/{name}"}
P = lambda name: {"$ref": f"#/components/parameters/{name}"}
R = lambda name: {"$ref": f"#/components/responses/{name}"}

ts = {"type": "string", "format": "date-time"}
nullable = lambda schema: {"anyOf": [schema, {"type": "null"}]}


def json_body(schema, description=None, example=None):
    content = {"schema": schema}
    if example is not None:
        content["example"] = example
    body = {"required": True, "content": {"application/json": content}}
    if description:
        body["description"] = description
    return body


def ok(schema, description="OK"):
    return {"description": description, "content": {"application/json": {"schema": schema}}}


def list_of(name):
    return ok({"type": "array", "items": REF(name)})


ADMIN = [{"bearerAuth": []}]
PUBLIC = [{}, {"anonKey": []}]
FILTERS = [P("select"), P("order"), P("limit"), P("offset")]
WRITE_ERRORS = {"400": R("BadRequest"), "401": R("Unauthorized"), "403": R("Forbidden"), "409": R("Conflict")}
READ_ERRORS = {"400": R("BadRequest"), "401": R("Unauthorized"), "403": R("Forbidden")}


def crud(tag, row, row_input, noun, extra_filters=(), extra_ops=None):
    """Admin CRUD the way PostgREST exposes a table: filters in the query string."""
    filters = [P("idFilter"), *extra_filters]
    ops = {
        "get": {
            "tags": [tag], "summary": f"List {noun}", "operationId": f"list{row.removesuffix('Row')}s",
            "security": ADMIN, "parameters": [*filters, *FILTERS],
            "responses": {"200": list_of(row), **READ_ERRORS},
        },
        "post": {
            "tags": [tag], "summary": f"Create {noun}", "operationId": f"create{row.removesuffix('Row')}",
            "security": ADMIN, "parameters": [P("preferReturn")],
            "requestBody": json_body({"oneOf": [REF(row_input), {"type": "array", "items": REF(row_input)}]}),
            "responses": {"201": list_of(row) | {"description": "Created (body returned with Prefer: return=representation)"}, **WRITE_ERRORS},
        },
        "patch": {
            "tags": [tag], "summary": f"Update {noun} matching the filters", "operationId": f"update{row.removesuffix('Row')}s",
            "security": ADMIN, "parameters": [*filters, P("preferReturn")],
            "requestBody": json_body(REF(row_input)),
            "responses": {"200": list_of(row), "204": {"description": "Updated"}, **WRITE_ERRORS},
        },
        "delete": {
            "tags": [tag], "summary": f"Delete {noun} matching the filters", "operationId": f"delete{row.removesuffix('Row')}s",
            "security": ADMIN, "parameters": [*filters, P("preferReturn")],
            "responses": {"200": list_of(row), "204": {"description": "Deleted"}, **READ_ERRORS},
        },
    }
    if extra_ops is not None:
        ops = {k: v for k, v in ops.items() if k in extra_ops}
    return ops


def filter_param(name, column, description, example):
    return {
        "name": column, "in": "query", "required": False,
        "description": f"{description} PostgREST filter syntax, e.g. `{column}={example}`.",
        "schema": {"type": "string"}, "example": example,
    }


spec = {
    "openapi": "3.1.0",
    "info": {
        "title": "Betabug API",
        "version": "1.0.0",
        "summary": "Control file, telemetry intake and admin for the <beta-bug> web component.",
        "description": (
            "The `<beta-bug>` widget (webcomp/beta-bug.js) uses this API to:\n\n"
            "1. **Fetch its control file** (polls and status notices) with `GET /rpc/config`. If the API "
            "doesn't answer within `api-timeout` (default 3 s), the widget falls back to the static "
            "`config` file on the site (e.g. `/betabug.json`), which has the same shape.\n"
            "2. **Send its data**: bug reports (`POST /rpc/report`) and poll answers (`POST /rpc/poll_response`).\n\n"
            "Your system **updates the widget live** through the admin endpoints: insert or update rows in "
            "`poll_rules`, `poll_questions` and `status_records`, and every widget picks them up on its next "
            "control-file fetch (the `refresh` interval is set per app).\n\n"
            "**Data-first:** every path here is what PostgREST (or Supabase / Neon Data API, which speak the same "
            "protocol) generates from `betabug.sql` with `db-schemas = betabug` and `db-anon-role = betabug_web`. "
            "Tables become resources filtered with PostgREST query syntax (`?id=eq.5`); functions become `/rpc/*`."
        ),
    },
    "servers": [
        {
            "url": "{baseUrl}",
            "description": "The PostgREST (or compatible) endpoint serving the `betabug` schema.",
            "variables": {"baseUrl": {"default": "https://api.example.com/betabug"}},
        }
    ],
    "tags": [
        {"name": "Widget", "description": "Called by the `<beta-bug>` component. No login; runs as `betabug_web`."},
        {"name": "Admin: control", "description": "Manage apps, polls and statuses (what the widget shows)."},
        {"name": "Admin: data", "description": "Read and triage what the widget sent."},
    ],
    "security": ADMIN,
    "paths": {
        "/rpc/config": {
            "get": {
                "tags": ["Widget"],
                "summary": "Get the control file for an app",
                "description": (
                    "Returns the active poll rules and status records for `app` (inside their "
                    "`starts_at`/`ends_at` windows and rollout percentage). The widget matches `url`/`event` "
                    "on the client, so `page` is informational today; it is accepted for server-side targeting."
                ),
                "operationId": "getConfig",
                "security": PUBLIC,
                "parameters": [
                    {"name": "app", "in": "query", "required": False, "schema": {"type": "string", "default": "default"}, "description": "App id (`apps.id`)."},
                    {"name": "page", "in": "query", "required": False, "schema": {"type": "string"}, "description": "Path and hash route of the current page, e.g. `/monytyme.html#/app/cards/details`."},
                    {"name": "session_id", "in": "query", "required": False, "schema": {"type": "string"}, "description": "Widget session id; used for percentage rollouts so a session sees a stable subset."},
                    P("acceptProfile"), P("apikey"),
                ],
                "responses": {
                    "200": ok(REF("BetabugConfig"), "The control file."),
                    "404": R("NotFound"),
                },
            }
        },
        "/rpc/report": {
            "post": {
                "tags": ["Widget"],
                "summary": "Submit a bug report or feedback",
                "description": "The request body is the widget's report payload, passed as-is to `betabug.report(json)`.",
                "operationId": "submitReport",
                "security": PUBLIC,
                "parameters": [P("contentProfile"), P("apikey")],
                "requestBody": json_body(REF("Report")),
                "responses": {"200": ok(REF("Accepted"), "Stored."), "400": R("BadRequest")},
            }
        },
        "/rpc/poll_response": {
            "post": {
                "tags": ["Widget"],
                "summary": "Submit a poll answer",
                "description": "The request body is the widget's poll payload, passed as-is to `betabug.poll_response(json)`.",
                "operationId": "submitPollResponse",
                "security": PUBLIC,
                "parameters": [P("contentProfile"), P("apikey")],
                "requestBody": json_body(REF("PollResponse")),
                "responses": {"200": ok(REF("Accepted"), "Stored."), "400": R("BadRequest")},
            }
        },
        "/apps": crud("Admin: control", "App", "AppInput", "apps"),
        "/poll_rules": crud(
            "Admin: control", "PollRuleRow", "PollRuleInput", "poll rules",
            [filter_param("app", "app_id", "Filter by app.", "eq.default"), filter_param("active", "active", "Filter by active flag.", "is.true")],
        ),
        "/poll_questions": crud(
            "Admin: control", "PollQuestionRow", "PollQuestionInput", "poll questions",
            [filter_param("rule", "rule_id", "Filter by rule.", "eq.1")],
        ),
        "/status_records": crud(
            "Admin: control", "StatusRecordRow", "StatusRecordInput", "status records",
            [filter_param("app", "app_id", "Filter by app.", "eq.default"), filter_param("active", "active", "Filter by active flag.", "is.true")],
        ),
        "/reports": crud(
            "Admin: data", "ReportRow", "ReportTriage", "reports",
            [
                filter_param("app", "app_id", "Filter by app.", "eq.default"),
                filter_param("triage", "triage_state", "Filter by triage state.", "eq.new"),
                filter_param("category", "category", "Filter by category.", "eq.bug"),
                filter_param("received", "received_at", "Filter by time received.", "gte.2026-11-01"),
            ],
            extra_ops=("get", "patch", "delete"),
        ),
        "/poll_responses": crud(
            "Admin: data", "PollResponseRow", "PollResponseRow", "poll responses",
            [
                filter_param("app", "app_id", "Filter by app.", "eq.default"),
                filter_param("poll", "poll_key", "Filter by poll id (`p`).", "eq.T1"),
            ],
            extra_ops=("get", "delete"),
        ),
        "/poll_results": {
            "get": {
                "tags": ["Admin: data"],
                "summary": "Answer counts per poll",
                "operationId": "listPollResults",
                "security": ADMIN,
                "parameters": [
                    filter_param("app", "app_id", "Filter by app.", "eq.default"),
                    filter_param("poll", "poll_key", "Filter by poll id (`p`).", "eq.T1"),
                    *FILTERS,
                ],
                "responses": {"200": list_of("PollResult"), **READ_ERRORS},
            }
        },
    },
    "components": {
        "securitySchemes": {
            "bearerAuth": {
                "type": "http", "scheme": "bearer", "bearerFormat": "JWT",
                "description": "JWT whose `role` claim is `betabug_admin` (PostgREST `jwt-secret`).",
            },
            "anonKey": {
                "type": "apiKey", "in": "header", "name": "apikey",
                "description": "Only for gateways that require a public anon key (e.g. Supabase). Plain PostgREST needs no auth for widget endpoints.",
            },
        },
        "parameters": {
            "idFilter": {"name": "id", "in": "query", "required": False, "schema": {"type": "string"}, "example": "eq.5", "description": "Row filter, PostgREST syntax (`eq.5`, `in.(1,2,3)`). Required in practice for PATCH/DELETE."},
            "select": {"name": "select", "in": "query", "required": False, "schema": {"type": "string"}, "example": "id,question,poll_rules(app_id)", "description": "Columns (and embedded relations) to return."},
            "order": {"name": "order", "in": "query", "required": False, "schema": {"type": "string"}, "example": "received_at.desc"},
            "limit": {"name": "limit", "in": "query", "required": False, "schema": {"type": "integer", "minimum": 0}},
            "offset": {"name": "offset", "in": "query", "required": False, "schema": {"type": "integer", "minimum": 0}},
            "preferReturn": {"name": "Prefer", "in": "header", "required": False, "schema": {"type": "string", "enum": ["return=representation", "return=minimal"]}, "description": "Ask PostgREST to return the affected rows."},
            "acceptProfile": {"name": "Accept-Profile", "in": "header", "required": False, "schema": {"type": "string", "default": "betabug"}, "description": "Schema to read from, when the server exposes more than one."},
            "contentProfile": {"name": "Content-Profile", "in": "header", "required": False, "schema": {"type": "string", "default": "betabug"}, "description": "Schema to write to, when the server exposes more than one."},
            "apikey": {"name": "apikey", "in": "header", "required": False, "schema": {"type": "string"}, "description": "Public anon key, only for gateways that require one."},
        },
        "responses": {
            "BadRequest": ok(REF("ApiError"), "Invalid input (bad filter, failed check constraint, malformed payload)."),
            "Unauthorized": ok(REF("ApiError"), "Missing or invalid JWT."),
            "Forbidden": ok(REF("ApiError"), "The role may not do this."),
            "NotFound": ok(REF("ApiError"), "Unknown app."),
            "Conflict": ok(REF("ApiError"), "Unique or foreign-key violation."),
        },
        "schemas": {
            # ---------- control file ----------
            "PollAttention": {
                "type": "string", "enum": ["flap", "wave", "heartbeat", "none", "show", "show_at_first_view"], "default": "flap",
                "description": "flap/wave/heartbeat/none animate the pink Question tab; show opens the question every time; show_at_first_view opens it the first time on a browser, then flaps.",
            },
            "StatusAttention": {"type": "string", "enum": ["flap", "wave", "heartbeat", "none"], "default": "heartbeat"},
            "UrlPattern": {
                "type": "string",
                "description": "Page to match. Before `#` matches the end of the path (`monytyme.html`); after `#` matches the hash route exactly (query/trailing slash ignored). `*` is a wildcard.",
                "examples": ["monytyme.html#/app/cards/details", "#/app/cards/*"],
            },
            "Poll": {
                "type": "object", "required": ["p", "q"],
                "properties": {
                    "p": {"type": "string", "description": "Stable poll id; answers are remembered per id on each browser."},
                    "q": {"type": "string", "description": "Question text."},
                    "a": {"type": "array", "items": {"type": "string"}, "description": "Answer choices. `{free_text}` adds a free-text box; empty = free text only."},
                },
                "examples": [{"p": "T1", "q": "Do you track transactions?", "a": ["Yes", "Maybe", "Not Likely", "No"]}],
            },
            "PollRule": {
                "type": "object", "required": ["polls"],
                "anyOf": [{"required": ["url"]}, {"required": ["event"]}],
                "properties": {
                    "id": {"type": "string"},
                    "url": REF("UrlPattern"),
                    "event": {"type": "string", "description": "Name passed to the widget's trigger(). With url, only counts on that page."},
                    "attention": REF("PollAttention"),
                    "polls": {"type": "array", "minItems": 1, "items": REF("Poll")},
                },
            },
            "StatusRecord": {
                "type": "object", "required": ["message"],
                "anyOf": [{"required": ["url"]}, {"required": ["event"]}],
                "properties": {
                    "id": {"type": "string", "description": "Stable id; \"Got it\" dismissals are remembered per id for the browser session."},
                    "url": REF("UrlPattern"),
                    "event": {"type": "string"},
                    "message": {"type": "string", "examples": ["We know this feature is buggy right now"]},
                    "label": {"type": "string", "default": "Heads up", "description": "Text on the tab."},
                    "attention": REF("StatusAttention"),
                    "color": {"type": "string", "pattern": "^#[0-9A-Fa-f]{6}$", "description": "Tab color."},
                },
            },
            "BetabugConfig": {
                "type": "object",
                "description": "The control file. The static fallback file (e.g. /betabug.json) has the same shape.",
                "properties": {
                    "app": {"type": "string"},
                    "version": {"type": "string", "description": "Changes whenever the app's rules change."},
                    "refresh": {"type": "integer", "minimum": 0, "description": "Seconds until the widget should fetch again (0 = load once). The page's `config-refresh` attribute overrides it."},
                    "polls": {"type": "array", "items": REF("PollRule")},
                    "status": {"type": "array", "items": REF("StatusRecord")},
                },
            },
            # ---------- widget payloads ----------
            "Context": {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "location.href when sent."},
                    "userAgent": {"type": "string"},
                    "viewport": {"type": "object", "properties": {"width": {"type": "integer"}, "height": {"type": "integer"}}},
                    "timestamp": ts,
                    "status": {"type": "array", "items": {"type": "string"}, "description": "Ids of status notices showing when sent."},
                },
            },
            "ErrorEntry": {"type": "object", "required": ["timestamp", "message"], "properties": {"timestamp": ts, "message": {"type": "string"}}},
            "ActivityEntry": {
                "type": "object", "required": ["timestamp"], "additionalProperties": True,
                "properties": {"timestamp": ts, "action": {"type": "string"}},
                "description": "Whatever the host passed to log(), plus a timestamp.",
            },
            "Report": {
                "type": "object", "required": ["kind", "sessionId", "category", "context"],
                "properties": {
                    "kind": {"const": "report"},
                    "app": {"type": "string", "default": "default"},
                    "sessionId": {"type": "string"},
                    "category": {"type": "string", "enum": ["bug", "feature", "general"]},
                    "trigger": {"type": "string", "enum": ["error-alert", "user"], "description": "error-alert = sent from the red Beta Bug alert."},
                    "description": {"type": "string", "maxLength": 10000},
                    "context": REF("Context"),
                    "logs": {
                        "type": "object",
                        "properties": {
                            "errors": {"type": "array", "maxItems": 20, "items": REF("ErrorEntry")},
                            "activity": {"type": "array", "maxItems": 50, "items": REF("ActivityEntry")},
                        },
                    },
                },
            },
            "PollResponse": {
                "type": "object", "required": ["kind", "sessionId", "poll", "answer"],
                "properties": {
                    "kind": {"const": "poll"},
                    "app": {"type": "string", "default": "default"},
                    "sessionId": {"type": "string"},
                    "poll": {
                        "type": "object", "required": ["id", "question"],
                        "properties": {"id": {"type": "string"}, "question": {"type": "string"}, "options": {"type": "array", "items": {"type": "string"}}},
                    },
                    "answer": {"type": "string", "maxLength": 5000},
                    "freeText": {"type": "boolean", "description": "true when typed into the {free_text} box."},
                    "trigger": {
                        "oneOf": [
                            {"type": "object", "required": ["type", "url"], "properties": {"type": {"const": "url"}, "url": {"type": "string"}}},
                            {"type": "object", "required": ["type", "event"], "properties": {"type": {"const": "event"}, "event": {"type": "string"}, "data": {}}},
                        ]
                    },
                    "context": REF("Context"),
                },
            },
            "Accepted": {"type": "object", "required": ["id", "received_at"], "properties": {"id": {"type": "integer"}, "received_at": ts}},
            # ---------- admin rows ----------
            "AppInput": {
                "type": "object",
                "properties": {
                    "id": {"type": "string", "pattern": "^[a-z0-9][a-z0-9_-]{0,62}$"},
                    "name": {"type": "string"},
                    "refresh_seconds": {"type": "integer", "minimum": 0, "default": 300},
                },
            },
            "App": {"allOf": [REF("AppInput"), {"type": "object", "properties": {"created_at": ts, "updated_at": ts}}]},
            "Window": {
                "type": "object",
                "properties": {
                    "active": {"type": "boolean", "default": True},
                    "starts_at": nullable(ts),
                    "ends_at": nullable(ts),
                    "rollout_percent": {"type": "integer", "minimum": 0, "maximum": 100, "default": 100, "description": "Share of sessions that see it (stable per session)."},
                    "sort_order": {"type": "integer", "default": 0},
                },
            },
            "PollRuleInput": {
                "allOf": [
                    {"type": "object", "properties": {
                        "app_id": {"type": "string", "default": "default"},
                        "url": nullable(REF("UrlPattern")),
                        "event": nullable({"type": "string"}),
                        "attention": REF("PollAttention"),
                    }},
                    REF("Window"),
                ]
            },
            "PollRuleRow": {"allOf": [{"type": "object", "properties": {"id": {"type": "integer"}, "created_at": ts, "updated_at": ts}}, REF("PollRuleInput")]},
            "PollQuestionInput": {
                "type": "object",
                "properties": {
                    "rule_id": {"type": "integer"},
                    "poll_key": {"type": "string", "description": "The widget's `p`."},
                    "question": {"type": "string"},
                    "answers": {"type": "array", "items": {"type": "string"}},
                    "sort_order": {"type": "integer", "default": 0},
                },
            },
            "PollQuestionRow": {"allOf": [{"type": "object", "properties": {"id": {"type": "integer"}, "created_at": ts, "updated_at": ts}}, REF("PollQuestionInput")]},
            "StatusRecordInput": {
                "allOf": [
                    {"type": "object", "properties": {
                        "app_id": {"type": "string", "default": "default"},
                        "status_key": {"type": "string", "description": "The widget's status `id`."},
                        "url": nullable(REF("UrlPattern")),
                        "event": nullable({"type": "string"}),
                        "message": {"type": "string"},
                        "label": nullable({"type": "string"}),
                        "attention": REF("StatusAttention"),
                        "color": nullable({"type": "string", "pattern": "^#[0-9A-Fa-f]{6}$"}),
                    }},
                    REF("Window"),
                ]
            },
            "StatusRecordRow": {"allOf": [{"type": "object", "properties": {"id": {"type": "integer"}, "created_at": ts, "updated_at": ts}}, REF("StatusRecordInput")]},
            "ReportTriage": {
                "type": "object",
                "properties": {
                    "triage_state": {"type": "string", "enum": ["new", "triaged", "resolved", "wontfix"]},
                    "notes": nullable({"type": "string"}),
                },
            },
            "ReportRow": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"}, "app_id": {"type": "string"}, "received_at": ts,
                    "session_id": {"type": "string"},
                    "category": {"type": "string", "enum": ["bug", "feature", "general"]},
                    "trigger": nullable({"type": "string"}),
                    "description": nullable({"type": "string"}),
                    "page_url": nullable({"type": "string"}),
                    "user_agent": nullable({"type": "string"}),
                    "viewport": nullable({"type": "object"}),
                    "client_ts": nullable(ts),
                    "statuses": {"type": "array", "items": {"type": "string"}},
                    "errors": {"type": "array", "items": REF("ErrorEntry")},
                    "activity": {"type": "array", "items": REF("ActivityEntry")},
                    "payload": {"type": "object", "description": "The original payload, verbatim."},
                    "triage_state": {"type": "string", "enum": ["new", "triaged", "resolved", "wontfix"]},
                    "notes": nullable({"type": "string"}),
                },
            },
            "PollResponseRow": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"}, "app_id": {"type": "string"}, "received_at": ts,
                    "session_id": {"type": "string"},
                    "poll_key": {"type": "string"},
                    "question": nullable({"type": "string"}),
                    "options": {"type": "array", "items": {"type": "string"}},
                    "answer": {"type": "string"},
                    "free_text": {"type": "boolean"},
                    "trigger": nullable({"type": "object"}),
                    "page_url": nullable({"type": "string"}),
                    "user_agent": nullable({"type": "string"}),
                    "statuses": {"type": "array", "items": {"type": "string"}},
                    "payload": {"type": "object"},
                },
            },
            "PollResult": {
                "type": "object",
                "properties": {
                    "app_id": {"type": "string"}, "poll_key": {"type": "string"}, "question": {"type": "string"},
                    "answer": {"type": "string", "description": "The choice, or \"{free_text}\" for all typed answers."},
                    "responses": {"type": "integer"}, "sessions": {"type": "integer"}, "last_answered_at": ts,
                },
            },
            "ApiError": {
                "type": "object", "description": "PostgREST error body.",
                "properties": {"code": {"type": "string"}, "message": {"type": "string"}, "details": nullable({"type": "string"}), "hint": nullable({"type": "string"})},
            },
        },
    },
}


def check_refs(node, root, path="#"):
    if isinstance(node, dict):
        ref = node.get("$ref")
        if ref:
            target = root
            for part in ref.lstrip("#/").split("/"):
                if part not in target:
                    raise SystemExit(f"Unresolved $ref {ref} at {path}")
                target = target[part]
        for key, value in node.items():
            check_refs(value, root, f"{path}/{key}")
    elif isinstance(node, list):
        for i, value in enumerate(node):
            check_refs(value, root, f"{path}/{i}")


check_refs(spec, spec)
with open(sys.argv[1], "w") as fh:
    json.dump(spec, fh, indent=2, ensure_ascii=False)
    fh.write("\n")
ops = sum(len(v) for v in spec["paths"].values())
print(f"wrote {sys.argv[1]}: {len(spec['paths'])} paths, {ops} operations, {len(spec['components']['schemas'])} schemas; all $refs resolve")
