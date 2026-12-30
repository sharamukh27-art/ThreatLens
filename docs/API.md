# API

Base path `/api/v1`. Interactive docs run at `/api/docs`. Send `Authorization: Bearer <access_token>` on everything except `/auth/register`, `/auth/login`, `/auth/demo`, `/auth/refresh` and `/system/health`.

Errors always look like `{"error": {"code", "message", "details"}}`. Lists return `{"items", "total", "page", "page_size", "pages"}`.

## Authentication

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/register` | Creates a new organisation with the caller as its admin. |
| POST | `/auth/login` | Login |
| POST | `/auth/demo` | Opens the seeded synthetic workspace without a password. Only when DEMO_MODE is on. |
| POST | `/auth/refresh` | Refresh |
| POST | `/auth/logout` | Logout |
| GET | `/auth/me` | Me |
| GET | `/auth/users` | Users |
| POST | `/auth/users` | Add User |

## Threat intelligence

| Method | Path | Notes |
|---|---|---|
| POST | `/intelligence/analyze` | Validates the indicator and queues a full investigation. Poll `GET /investigations/{id}`. |
| POST | `/intelligence/analyze/bulk` | Analyze Bulk |
| GET | `/intelligence/search` | Search |
| GET | `/intelligence/dna/compare` | Dna Compare |
| GET | `/intelligence/history/{indicator_id}` | Verdicts, risk evolution and relationship changes over time. |
| GET | `/intelligence/{indicator_id}` | Detail |
| GET | `/intelligence/{indicator_id}/dna` | Dna |
| GET | `/intelligence/{indicator_id}/disagreement` | Disagreement |
| GET | `/intelligence/{indicator_id}/snapshot` | The indicator, its risk and its graph exactly as the evidence stood at `at`. |
| GET | `/intelligence/{indicator_id}/prediction` | Prediction |
| POST | `/intelligence/{indicator_id}/feedback` | Feedback |

## Graph intelligence

| Method | Path | Notes |
|---|---|---|
| GET | `/graph` | Whole |
| GET | `/graph/clusters` | Cluster List |
| GET | `/graph/indicator/{indicator_id}` | Indicator Graph |
| GET | `/graph/neighborhood/{indicator_id}` | Neighbourhood |
| GET | `/graph/relationships/{indicator_id}` | Relationships |

## Risk intelligence

| Method | Path | Notes |
|---|---|---|
| GET | `/risk/model` | Model |
| POST | `/risk/assess` | Risk Assess |
| GET | `/risk/{indicator_id}` | Risk Latest |
| GET | `/risk/history/{indicator_id}` | Risk Hist |

## Investigations

| Method | Path | Notes |
|---|---|---|
| POST | `/investigations/start` | Inv Start |
| GET | `/investigations` | Inv List |
| GET | `/investigations/{investigation_id}` | Inv Get |
| POST | `/investigations/{investigation_id}/ask` | Inv Ask |
| POST | `/investigations/{investigation_id}/report` | Inv Report |
| GET | `/investigations/reports/{report_id}.pdf` | Report Pdf |

## Attack reconstruction

| Method | Path | Notes |
|---|---|---|
| GET | `/reconstruction/event-types` | Event Types |
| GET | `/reconstruction` | Reconstruction |

## Incident management

| Method | Path | Notes |
|---|---|---|
| POST | `/incidents` | Create |
| GET | `/incidents` | Listing |
| GET | `/incidents/{incident_id}` | Get |
| PATCH | `/incidents/{incident_id}` | Patch |
| POST | `/incidents/{incident_id}/notes` | Note |
| POST | `/incidents/{incident_id}/events` | Add Event |
| GET | `/incidents/{incident_id}/evidence` | Inc Evidence |

## Evidence provenance

| Method | Path | Notes |
|---|---|---|
| POST | `/evidence` | Ev Create |
| GET | `/evidence` | Ev List |
| GET | `/evidence/audit` | Audit List |
| GET | `/evidence/{evidence_id}` | Accepts the record id or its EV- code. |

## What-if simulation

| Method | Path | Notes |
|---|---|---|
| POST | `/simulation/create` | Sim Create |
| GET | `/simulation` | Sim List |
| GET | `/simulation/{simulation_id}` | Sim Get |
| POST | `/simulation/{simulation_id}/run` | Sim Run |

## Anomaly detection

| Method | Path | Notes |
|---|---|---|
| POST | `/anomalies/analyze` | Scores submitted telemetry, or the synthetic dataset when no records are sent from a demo workspace. |
| GET | `/anomalies` | Ano List |
| GET | `/anomalies/model` | Ano Model |
| GET | `/anomalies/{anomaly_id}` | Ano Get |

## Assets

| Method | Path | Notes |
|---|---|---|
| GET | `/assets` | Asset List |

## Analytics

| Method | Path | Notes |
|---|---|---|
| GET | `/analytics/overview` | Overview |
| GET | `/analytics/threat-trends` | Weekly counts of dated verdicts, telemetry events and new relationships. |
| GET | `/analytics/risk-distribution` | Risk Distribution |
| GET | `/analytics/source-reliability` | Stated reliability next to how often each source agrees with the others on the same indicator. |
| GET | `/analytics/graph-statistics` | Graph Stats |

## Activity

| Method | Path | Notes |
|---|---|---|
| GET | `/activity` | Feed |
| GET | `/activity/stream` | Server-Sent Events: new activity rows for this organisation, as they are written. |

## System

| Method | Path | Notes |
|---|---|---|
| GET | `/system/health` | Health |
