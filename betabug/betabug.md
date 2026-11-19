


Installing BetaBug:

<beta-bug api="https://api.example.com/betabug" app="taskimatic" config="./betabug.json"></beta-bug>

The widget gets its control file from the API and falls back to the static `betabug.json` if the API doesn't answer. The API spec is defined in [betabug.openAPI.json](betabug.openAPI.json) and the data model in [betabug.sql](betabug.sql) to match.

**Targets:** Targeted **PostgreSQL with PostgREST**, which is the usual data-first stack. Supabase and Neon's Data API speak the same protocol. Tables in the `betabug` schema become REST resources and functions become `/rpc/*` endpoints, so the spec's paths are exactly what this SQL generates.

**Widget** ([beta-bug.js](webcomp/beta-bug.js)):
```html
<beta-bug api="https://api.example.com/betabug" app="taskimatic" config="./betabug.json"></beta-bug>
```
- **Loading:** it calls `GET {api}/rpc/config?app=…&page=…&session_id=…`. If that errors, returns non-2xx or takes longer than 3s (`api-timeout`), it loads the static `config` file. If a later refresh fails, it keeps the API config it already has.
- **Live updates:** the server returns `"refresh": 300` (stored per app), or the page sets `config-refresh`. On each refresh the widget picks up added, changed or removed polls and statuses. Questions already pending stay put, so a `show` question doesn't keep re-opening.
- **Sending:** reports go to `POST {api}/rpc/report` and answers to `POST {api}/rpc/poll_response`. Every payload now includes `app`. Without `api`, it still posts to `endpoint`.
- **Extras:** `api-key` for gateways that need a public key (Supabase), `api-schema` (default `betabug`), and a `beta-bug-config` event when a control file is applied. `loadConfig()` is now `reloadConfig()`.
- **Comic alert:** add `alert-style="pow"` to give the error alert tab a jagged burst shape. Other tab states retain their normal appearance.
- **Starting position:** set `starting-position` to `left-lower-third`, `left-lower-corner`, `bottom-right`, `bottom-mid`, `bottom-left`, `right-lower-third`, or `right-bottom-corner`. The tab can still be dragged to any edge. This overrides the initial `edge` setting; an unknown value falls back to `edge` (or the middle of the right edge). The spelling `left-lower-thrird` is also accepted.

**API** ([betabug.openAPI.json](betabug.openAPI.json), OpenAPI 3.1, 10 paths, 25 operations):

| Who | Endpoints |
|---|---|
| Widget (no login) | `GET /rpc/config`, `POST /rpc/report`, `POST /rpc/poll_response` |
| Admin, control | CRUD on `/apps`, `/poll_rules`, `/poll_questions`, `/status_records` |
| Admin, data | `/reports` (read, triage, delete), `/poll_responses` (read, delete), `/poll_results` (answer counts) |

**Database** ([betabug.sql](betabug.sql)):
- **Tables:** apps, poll rules and questions, status records, reports, poll responses, plus a results view.
- **Scheduling:** polls and statuses have `starts_at`/`ends_at` windows, and a `rollout_percent` that shows each one to a stable share of sessions.
- **Access:**
  - The anonymous `betabug_web` role can only call the 3 widget functions. It has no direct table access.
  - Those functions check the payload's kind, required fields, app and size before inserting.
  - `betabug_admin` gets the rest, but it can only update the triage fields on reports.
- **Setup:** seeds a `default` app, and can be re-run safely. Sample data matching `betabug.json` is at the bottom, commented out.

**Checks:**
- **Widget against a simulated API:** API up, API returns 500, API hangs past the timeout, API down on refresh, no `api` attribute, and both send paths all behave as described.
- **Spec:** every schema is valid JSON Schema 2020-12. `betabug.json` validates as a control file, and the widget's real report and poll payloads validate against the spec. A bad category is rejected.
- **SQL:** all statements, function bodies and sample data parse with the real Postgres 18 parser. That caught one real bug: Postgres nests `/* */` comments, and the URL pattern `cards/*` in the sample block would have broken the whole file. I switched it to `--` line comments.

**Not done yet:**
- **No live run:** the SQL hasn't run against a real Postgres and PostgREST. Docker is installed but wasn't running.
- **Abuse protection:** the widget endpoints are public by design. They have size limits but no rate limiting, so put rate limits at your gateway or Worker.
- **Regenerating the spec:** I generated it from a script. If you'd rather keep the script in the repo, it's at /private/tmp/claude-501/-Users-mattq-Projects-taskimatic-com/c8978287-d1b8-4342-9dc6-56a84c56a18d/scratchpad/gen_openapi.py.
