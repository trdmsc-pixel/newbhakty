# Owner-only weekly planner review checklist

This branch is source only. It has no real personal timetable, PDF, account IDs or secrets. Do not deploy until all checks pass.

## Configuration (server-side only)
- Stage the private singleton `studio_owner_planner_config` migration. Seed one disabled row with the independently verified owner UUID and exact Life Hub HTTPS bridge endpoint (`https://<project-ref>.supabase.co/functions/v1/hub/studio-plan`) after migration review. Enable only after the peer config and authorization tests pass.
- Independent Life Hub singleton config pins the same Studio owner UUID, verified Studio Auth origin and the Studio project's public/publishable API key. Life Hub verifies the forwarded Studio JWT at Studio Auth plus a narrowly scoped active-owner membership query. No shared bridge secret, no new env variables or destructive host env replacement.
- Studio checks the actual owner JWT with Supabase Auth, exact configured subject and active owner membership on every request. The original token is used transiently in server-to-server HTTPS only; no logging or redirect. The bridge denies browser Origin.
- Apply the private PDF bucket migration to a staging database first. No public/client URLs, general file endpoints or project assets are used. Do not commit or log personal file bytes or real owner IDs.

## Build and privacy gates
1. Run `npm run lint`, `npm run build` and existing Studio OS tests. Validate mobile/desktop routes. Refresh/bookmark `/studio-os/planner`; test Back and search.
2. Requests to all five planner API routes lacking a user JWT, with a client JWT, another authenticated team member, another built-in owner email, or expired/revoked membership must be denied. Missing/disabled owner config must fail closed. Malformed JWT, invalid JWT, revoked membership, mismatched designated UUID all deny. Only exact active designated owner JWT is accepted.
3. GET range 1–7 dates valid; reject invalid dates, reversed ranges, 8+ dates, ignored upstream body schema, redirects, malformed or forbidden destination, missing/disabled config. Verify raw Life Hub health/money/messages never appear in response or logs.
4. Verify 95 real blocks when applicable against Life Hub date-specific override; no fallback to a fabricated local schedule. Current & upcoming follow Life Hub clock; explicit status/progress only. Past scheduled work with no reported status shows elapsed/unconfirmed, not completed.
5. A fresh date range or offline upstream must show a clear unavailable state. Test midnight and the exact start/end boundary in Asia/Kolkata.
6. PDF upload via owner UI: genuine PDF <=5 MB, reject fake MIME/header, oversized and traversal names. Confirm list shows owner-only UUID prefix and download SHA256 matches the original. A second owner's JWT and an anonymous Supabase storage request must not list/download. Verify generic file and client portal routes cannot see this bucket. Do not issue signed or public file URLs.
7. Verify response Cache-Control private/no-store, no timetable or PDF in service worker caches, analytics logs, localStorage or public repo. Sign out and ensure no data remains rendered; re-login as a different account denied. Verify no client portal code touched.
8. Production migration/deploy and enabling both independently verified config rows requires explicit review and owner approval. Upload the actual planner via verified authenticated owner-only route only after deployment privacy checks pass.

## Progress source
Life Hub is the date-specific canonical source. This version reads explicit recorded block statuses and reported percentages; no completion inferred from time. The staged narrow POST bridge accepts only an existing block key, exact expected status revision (epoch milliseconds or null), explicit status and/or integer progress 0–100/null. Verify successful update appears in Life Hub and a second read, stale revision/changed key returns 409 without overwriting, range outside seven days denied, invalid fields fail. The UI only writes on deliberate Save progress; no automatic completion, no retries of conflicts.
