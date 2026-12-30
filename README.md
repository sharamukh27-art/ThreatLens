# ThreatLens by Shar

Submit one suspicious indicator. ThreatLens enriches it, finds links that no single source stated, scores it with visible reasoning, and keeps the evidence behind every conclusion.

FastAPI and Postgres behind React, Three.js and Cytoscape. Defensive use only: the platform never contacts what you submit.

## Run it

**On your machine** (Python 3.12+, Node 20.19+; uses SQLite, no other services):

```bash
./start.sh
```

Open http://localhost:5173 and choose **Enter demo workspace**.

**With Docker** (Postgres, Redis, Celery worker, nginx):

```bash
docker compose up --build
```

Open http://localhost:8080. Add `--profile monitoring` for Prometheus and Grafana.

## Put it online

The root `Dockerfile` puts the whole site in one container behind one address, and `render.yaml` describes it for Render.

1. Push this folder to a GitHub repository.
2. On render.com choose **New > Blueprint** and pick the repository.
3. Open the address Render gives you.

On the free plan the site sleeps after 15 idle minutes and takes a minute or more to wake. It also resets then: new accounts and changes are lost, and the demo workspace is seeded again. To keep data, add a Postgres database and set `DATABASE_URL`.

**Netlify** hosts files only, so `netlify.toml` publishes the recorded demo there. It looks the same but replays saved answers. New submissions need the full version.

Any other Docker host works too. It needs about 512 MB of memory, `JWT_SECRET`, `ENVIRONMENT=production`, `COOKIE_SECURE=true` and HTTPS.

## Two-minute demo

1. Let the opening play, then enter the demo workspace.
2. On the overview, select **Investigate it** beside `secure-emberpay-login.test`. The workspace has no intelligence on it yet.
3. Watch six stages report their real timings, then the graph light up. One source calls the domain benign. The correlation engine still ties it to four other domains through a shared certificate and address, and traces a path to a confirmed relay host.
4. Open any `EV-` code to see the original record and its integrity check.
5. Choose **Simulate a defence**, add the block and run it.

## How it fits together

```
React app ── /api/v1 ── FastAPI ── repositories/context.py ── engines ── Postgres or SQLite
                           │
                           └─ dispatch ── thread pool, or Celery + Redis ── investigation pipeline ── providers
```

| Module | Backend engine |
|---|---|
| Investigate | `services/investigation.py` runs the pipeline and writes each stage as it happens |
| Threat graph | `engines/graph`: discovery, Louvain clusters, centrality, evidence paths |
| Risk | `engines/risk`: five weighted dimensions, versioned and reproducible |
| Sources disagree | `engines/disagreement`: reliability × age weighting, original verdicts kept |
| Threat DNA | `engines/dna`: trait fingerprint and explained similarity |
| Reconstruction | `engines/reconstruction`: ordered events, supported links, ATT&CK mapping |
| Predictions | `engines/prediction`: damped trend with backtest, Poisson rate, sequence matching |
| Time machine | The same engines, run on evidence dated on or before the chosen moment |
| What-if | `engines/simulation`: works on an in-memory copy of the graph |
| Evidence vault | `engines/provenance`: SHA-256 per record and a hash-chained audit log |
| Anomalies | `engines/anomaly`: Isolation Forest, LOF and per-account deviation, scored out of sample |
| Copilot | `services/copilot.py`: retrieval over stored records, then an LLM or a rules composer |

All endpoints are listed in [docs/API.md](docs/API.md). Interactive docs run at `/api/docs`.

## Honest by design

- **Synthetic data is marked.** The demo uses reserved names (`.test`, `.example`) and documentation address ranges. Results are not hand-written: the seed script runs the real pipeline.
- **Unknown stays unknown.** An indicator nobody has records on returns "no verdict" and low confidence, never a made-up reputation.
- **Certainty is labelled.** Observed, correlated, inferred, unconfirmed, prediction and simulated each have their own mark.
- **The copilot cannot cite evidence that does not exist.** Codes outside the retrieved set are removed.

## Use real intelligence

Create your own workspace from the sign-in page, then set these in `backend/.env`:

| Setting | Effect |
|---|---|
| `LIVE_PROVIDERS=true` | Public DNS over HTTPS, and registry RDAP for .com and .net |
| `VIRUSTOTAL_API_KEY`, `ABUSEIPDB_API_KEY` | Vendor reputation |
| `ANTHROPIC_API_KEY` | The copilot reasons with a language model instead of rules |

## Before you deploy

Set `ENVIRONMENT=production`, a random `JWT_SECRET` of 32+ characters, `COOKIE_SECURE=true` behind HTTPS, your own `POSTGRES_PASSWORD`, and `DEMO_MODE=false`. The API refuses to start in production with the development secret or insecure cookies.

## Security notes

- Outbound requests go only to a fixed host list, over HTTPS, without redirects, and only to public addresses. The connection is pinned to the address that was checked, which blocks DNS rebinding.
- Argon2 password hashes, 15-minute access tokens held in memory, rotating refresh tokens in an HttpOnly SameSite cookie with reuse detection.
- Roles are viewer, analyst and admin. Every query is scoped to the caller's organisation.
- Records sent to the language model are treated as untrusted data, and its citations are checked.

## Test

```bash
cd backend && .venv/bin/python -m pytest
# Same suite on Postgres (empty database):
TEST_DATABASE_URL=postgresql+psycopg://user:pass@localhost/test .venv/bin/python -m pytest
cd ../frontend && npm run build
```

## Known limits

- Live provider adapters are tested against sample responses, not the real services.
- Anomaly metrics come from synthetic telemetry. Expect lower scores on real data.
- An organisation's graph is loaded into memory per request, which suits up to about 50,000 relationships.
- Domain parsing knows common two-part suffixes such as `.co.in`, not the full Public Suffix List.
- Sound is generated in the browser with the Web Audio API instead of Howler.js, so there are no audio files or licences.

## Static preview

`backend/scripts/record.py` saves real API responses and `npm run build:recorded` builds a version of the frontend that replays them without a server.
