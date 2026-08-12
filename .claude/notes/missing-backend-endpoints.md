# Missing Backend Endpoints (as of 2026-08-03)

Cross-checked every API call in `apps/mantle-family/src` against the live spec
at https://api.dar1.ai/openapi.json.

**2026-08-03 re-check: no change since 2026-07-21.** All four "critical" gaps
below are still absent from the spec, "Needed for full feature coverage" is
still absent, and everything in the two "resolved" sections still matches
live paths (including all `deprecated: true` aliases, which are still present
but flagged deprecated). `SAFE_ZONE_ENABLED` is still `false` in
`LocationScreen.tsx` for the same reason.

## Resolved since the last check (2026-06-30) — no longer missing

The backend added these since the last audit; frontend calls already match.

| Endpoint | Used in |
|---|---|
| `POST /assist/sos` | `sosApi.ts:triggerSOS` |
| `POST /incidents/{id}/classify` | `sosApi.ts:classifyIncident` |
| `GET /routines/users/{userId}/anomalies` | `routineApi.ts:getAnomaliesForUser` |
| `POST/GET /chat/conversations`, `.../messages`, `.../media`, `.../read`, `GET /chat/group-channel` | `useDirectChat.ts`, `useGroupChat.ts` |

## Frontend was calling the wrong path (fixed 2026-07-21 — not backend gaps)

These endpoints existed all along under a different path than the frontend used:

- `GET /monitoring/sessions/{id}/anomalies` → real path is `/routines/sessions/{id}/anomalies` (`routineApi.ts:getAnomaliesForSession`)
- `PATCH /monitoring/anomalies/{id}/dismiss` → real path is `/routines/sessions/{sessionId}/anomalies/{anomalyId}/dismiss`, which needs a `sessionId` (`routineApi.ts:dismissAnomaly`) — note this function currently has no callers anywhere in the app
- `GET/PUT /orgs/{id}/capability-template`, `/orgs/{id}/entitlements` → canonical path is `/organizations/{id}/...` (the `/orgs/` versions are `deprecated: true`) (`capabilitiesApi.ts`)
- `PUT /orgs/{id}/members/{id}/admin` → only `/groups/{id}/members/{id}/admin` exists (`circleApi.ts:setMemberAdminRole`)
- `GET /orgs/{orgId}/members` → canonical is `/groups/{orgId}/members`, `/orgs/` is a deprecated alias (`circleApi.ts:getCircleMembers`)
- `GET /auth/health` → real health check is root-level `GET /health` (no `/api/v1`, no `/auth`); now built from a shared `HEALTH_URL` const in `apiClient.ts` (also used by `twilioVoice.ts`)
- Double-scheme bug: `` fetch(`https://${API_BASE_URL}/...`) `` in `mediaApi.ts` (two call sites) — `API_BASE_URL` already includes `https://`, so this produced `https://https://api.dar1.ai/...`

## Critical — still missing, need backend work

| Endpoint | Used in | Purpose |
|---|---|---|
| `POST /groups/{groupId}/members/{userId}/sos` | `circleApi.ts:triggerResponderIncident` | Responder-initiated SOS on behalf of a member. No equivalent exists — `/assist/sos` is self-service only (`session_id` + `location`, no target-member concept). |
| `PUT /monitoring/members/me/monitoring-profile` | `preferencesApi.ts:updateMyMonitoringProfile` | Self-service save of a member's own monitoring profile (used for the Safe Zone/geofence editor). Only `GET` and `POST .../confirm` exist on this path — there is currently no way to persist a change. The Safe Zone editor in `LocationScreen` is hidden behind `SAFE_ZONE_ENABLED = false` partly because of this. |
| `PUT /groups/{groupId}/members/{userId}/escalation` | `circleApi.ts:setMemberEscalation` | Set a member's `escalation_level` + `contact_methods`. No such endpoint exists — the spec only has org-wide escalation-*ladder* template CRUD, which is a different resource. |
| `DELETE /orgs/{groupId}/members/{userId}` | `circleApi.ts:removeMember` | Remove a member from a circle/group. No `DELETE` exists for members anywhere in the spec. |

## Needed for full feature coverage

| Feature | What's missing |
|---|---|
| Activity History | No per-user activity feed endpoint. Currently falling back to monitoring session telemetry events only. |
