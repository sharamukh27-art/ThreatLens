<div align="center">

<a href="https://tlbyshara.netlify.app/"><img src="docs/assets/opening.webp" alt="A camera flies over a dark digital landscape as an orange signal lights up and a hexagonal sphere forms" width="100%"></a>

# ThreatLens by Shar

**AI-assisted cyber threat intelligence and investigation platform**

Submit one suspicious indicator. ThreatLens finds the connections no single source stated,<br>scores the risk with its reasoning on show, and keeps the evidence behind every conclusion.

[![Live demo](https://img.shields.io/badge/Live_demo-tlbyshara.netlify.app-FF5A1F?style=for-the-badge)](https://tlbyshara.netlify.app/)
[![Watch the film](https://img.shields.io/badge/Watch-79_second_film-171719?style=for-the-badge)](https://tlbyshara.netlify.app/threatlens-demo.mp4)

![Python 3.12+](https://img.shields.io/badge/Python-3.12+-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React 19](https://img.shields.io/badge/React_19-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-000000?logo=threedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)

[Film](#watch-it-work) · [Product tour](#product-tour) · [Architecture](#architecture) · [Get started](#get-started) · [Documentation](#documentation)

</div>

---

## Overview

Most threat tools answer one question: is this indicator bad? An analyst needs more. What is it connected to? Who disagrees? What was known last month? What happens if we block it?

ThreatLens is a full-stack investigation platform built around those questions. It collects what independent sources say about a domain, address, URL, file hash or email, correlates it into a graph, and explains each result down to the original record.

Three principles run through the code:

- **Every conclusion has evidence.** Each source finding, relationship and event is stored as a record with a SHA-256 hash that can be checked at any time.
- **Certainty is always labelled.** Observed, correlated, inferred, unconfirmed, predicted and simulated results never look alike.
- **Unknown stays unknown.** When nobody has records on an indicator, ThreatLens says so. It does not invent a reputation or present silence as safety.

## Watch it work

<a href="https://tlbyshara.netlify.app/threatlens-demo.mp4"><img src="docs/assets/video-poster.webp" alt="Play the ThreatLens film" width="100%"></a>

The film shows the running application, frame by frame, on the synthetic demo workspace. A copy is in the repository at [`docs/assets/threatlens-demo.mp4`](docs/assets/threatlens-demo.mp4).

## The signature moment

<img src="docs/assets/discovery.webp" alt="An investigation runs and a relationship graph lights up outward from the submitted domain" width="100%">

The demo workspace knows nothing useful about `secure-emberpay-login.test`, and one source even calls it benign. Submit it, and ThreatLens:

1. queries four independent sources and stores what each one said,
2. ties the domain to four others through a shared certificate, address, registrar and naming pattern,
3. traces a path through recorded evidence to confirmed relay infrastructure,
4. shows that its sources disagree and lowers its confidence to match,
5. recommends what to check next, with the evidence for each step.

## Product tour

### Intelligence overview

A living 3D core drawn from the database. Each lit cell is an indicator, coloured by verdict. Each arc is a stored relationship. New activity arrives over Server-Sent Events and pulses through the sphere.

<img src="docs/assets/overview.webp" alt="Intelligence overview with a 3D core and workspace metrics" width="100%">

### Investigate

<table>
<tr>
<td width="50%"><img src="docs/assets/investigation.webp" alt="Investigation result with six completed stages and a risk score"><br><b>Threat investigation</b><br>Six stages report their real status and timing, then a plain-language summary.</td>
<td width="50%"><img src="docs/assets/connections.webp" alt="Derived relationships beside the graph"><br><b>Hidden connections</b><br>Links derived across sources, with every contributing factor and its strength.</td>
</tr>
<tr>
<td><img src="docs/assets/threat-graph.webp" alt="Threat graph focused on one domain"><br><b>Threat graph</b><br>Clusters, filters by certainty and type, a date slider and an accessible table view.</td>
<td><img src="docs/assets/threat-dna.webp" alt="Two threat fingerprints compared"><br><b>Threat DNA</b><br>A trait fingerprint per indicator. Shared traits light the same cells in both.</td>
</tr>
<tr>
<td><img src="docs/assets/reconstruction.webp" alt="3D attack timeline"><br><b>Attack reconstruction</b><br>Recorded events as towers of light, with inferred MITRE ATT&amp;CK mappings.</td>
<td><img src="docs/assets/time-machine.webp" alt="Historical risk for a chosen date"><br><b>Threat time machine</b><br>Risk and relationships recomputed from what was known on any past date.</td>
</tr>
</table>

### Anticipate

<table>
<tr>
<td width="50%"><img src="docs/assets/predictions.webp" alt="Risk forecast with an uncertainty range"><br><b>Predictive intelligence</b><br>Possible developments with probability, support, assumptions and a backtest.</td>
<td width="50%"><img src="docs/assets/what-if.webp" alt="Simulated graph after blocking a domain"><br><b>What-if simulator</b><br>Block, isolate or cut a link on a copy of the graph and compare exposure.</td>
</tr>
</table>

### Operate

<table>
<tr>
<td width="50%"><img src="docs/assets/copilot.webp" alt="Copilot answer with evidence references"><br><b>Intelligence copilot</b><br>Answers made of claims, each marked by basis and tied to evidence.</td>
<td width="50%"><img src="docs/assets/evidence.webp" alt="Evidence record with a verified hash"><br><b>Evidence vault</b><br>Source, reliability, integrity check and the untouched original record.</td>
</tr>
<tr>
<td><img src="docs/assets/incident.webp" alt="Incident case page"><br><b>Incident management</b><br>Cases, owners, notes, evidence, history and JSON or PDF reports.</td>
<td><img src="docs/assets/analytics.webp" alt="Analytics charts"><br><b>Intelligence analytics</b><br>Trends, risk bands, source agreement and anomaly-model quality.</td>
</tr>
</table>

### On a phone

<img src="docs/assets/mobile.webp" alt="Four phone screens: opening, overview, graph and reconstruction" width="100%">

The 3D scenes switch to a lighter version on phones and small GPUs. Reduced-motion settings, keyboard use and screen readers are supported.

## How an investigation runs

```mermaid
flowchart LR
  A([Indicator]) --> B[Identify<br/>parse and normalise]
  B --> C[Collect<br/>query sources in parallel]
  C --> D[Pivot<br/>follow linked infrastructure]
  D --> E[Relate<br/>derive hidden links]
  E --> F[Score<br/>five dimensions]
  F --> G[Explain<br/>summary and checks]
  C -. every finding .-> V[(Evidence<br/>SHA-256)]
  D -. every link .-> V
  V -. cited by .-> G
```

## Architecture

```mermaid
flowchart TB
  subgraph Browser
    UI[React and TypeScript] --- GL[Three.js scenes]
    UI --- CY[Cytoscape graph]
  end
  UI -->|REST and SSE| API[FastAPI]
  API --> CTX[Organisation context<br/>optionally as of a past date]
  CTX --> ENG[Engines<br/>graph, risk, disagreement, DNA,<br/>reconstruction, prediction, simulation]
  API --> Q{Task mode}
  Q -->|local| TP[Thread pool]
  Q -->|deployed| CE[Celery and Redis]
  TP --> PIPE[Investigation pipeline]
  CE --> PIPE
  PIPE --> ENG
  PIPE --> GUARD[Outbound guard] --> SRC[Intelligence sources]
  CTX --> DB[(PostgreSQL or SQLite)]
  PIPE --> DB
```

One decision shapes the backend: engines read only from a context object loaded for one organisation, optionally as of a past moment. That gives tenant isolation in one place, and it means the time machine runs the same code as today's score instead of a separate history feature. [Read the full architecture](docs/ARCHITECTURE.md).

## Technology

| Layer | Built with |
|---|---|
| Interface | React 19, TypeScript (strict), Vite, Tailwind CSS, Motion, TanStack Query, Zustand |
| 3D and visuals | Three.js, React Three Fiber, custom GLSL shaders, GSAP, Cytoscape.js, Recharts |
| Sound | Web Audio API, synthesised live, off by default |
| API | FastAPI, Pydantic, Server-Sent Events |
| Data | PostgreSQL or SQLite, SQLAlchemy 2, Alembic |
| Background work | Celery and Redis, or an in-process thread pool |
| Analysis | NetworkX, scikit-learn, pandas, NumPy |
| Security | Argon2, JWT with rotating refresh tokens, role-based access |
| Operations | Docker, nginx, Prometheus, Grafana |

## Get started

### One command

Needs Python 3.12+ and Node 20.19+. Uses SQLite, so there is nothing else to install.

```bash
git clone https://github.com/sharamukh27-art/ThreatLens.git
cd ThreatLens
./start.sh
```

Open **http://localhost:5173** and choose **Enter demo workspace**.

### Docker

Runs PostgreSQL, Redis, a Celery worker and nginx.

```bash
docker compose up --build
```

Open **http://localhost:8080**. Add `--profile monitoring` for Prometheus and Grafana.

### Two-minute demo

1. Let the opening play, then enter the demo workspace.
2. Select **Investigate it** beside the waiting lead and submit it.
3. Follow the graph as it lights up, then open any `EV-` code.
4. Choose **Simulate a defence**, add the block and run it.
5. Open **Time machine** and drag back through what was known.

## Live demo or full version

| | [Live demo](https://tlbyshara.netlify.app/) | Full version |
|---|---|---|
| Runs | In the browser only | API, database and engines |
| Data | Recorded from the real backend | Generated by the engines as you work |
| Investigations | The featured lead | Any indicator |
| Incidents, notes, accounts | Read only | Yes |

## Connect real intelligence

Create your own workspace, then set these in `backend/.env`:

| Setting | Effect |
|---|---|
| `LIVE_PROVIDERS=true` | Public DNS over HTTPS, and registry data for .com and .net |
| `VIRUSTOTAL_API_KEY`, `ABUSEIPDB_API_KEY` | Vendor reputation |
| `ANTHROPIC_API_KEY` | A language model for the copilot. Without it, answers are composed by rules from the same evidence |

## Quality

- **56 backend tests** cover the engines, API, permissions, tenant isolation, concurrent writes, provider failures and tamper detection. The same suite passes on SQLite and PostgreSQL.
- **Out-of-sample metrics.** The anomaly model is scored only on days it was not fitted on, and the interface shows what it missed.
- **Reproducible scores.** The same evidence, date and model version always give the same result.

```bash
cd backend && .venv/bin/python -m pytest
```

## Security

ThreatLens is strictly defensive. It never visits, resolves directly or executes what you submit. Outbound calls go only to a fixed list of intelligence services over HTTPS, with address pinning against DNS rebinding. See [SECURITY.md](SECURITY.md).

## Documentation

| Document | Contents |
|---|---|
| [Architecture](docs/ARCHITECTURE.md) | Components, data model, request flow and design decisions |
| [Engines](docs/ENGINES.md) | How each engine works, with weights and formulas |
| [API reference](docs/API.md) | All endpoints |
| [Deployment](docs/DEPLOYMENT.md) | Netlify, Render, Docker and production settings |
| [Security](SECURITY.md) | Threat model, controls and reporting |
| [Contributing](CONTRIBUTING.md) | Setup, conventions and checks |

## Project structure

```
backend/
  app/
    api/             HTTP routes
    engines/         graph, risk, disagreement, dna, reconstruction, prediction,
                     simulation, anomaly, provenance, intelligence
    integrations/    synthetic and live source adapters
    repositories/    organisation-scoped data access
    services/        investigation pipeline, copilot, reports, seeding
    security/        authentication, rate limits, outbound guard
    workers/         Celery and thread-pool dispatch
  datasets/          synthetic demonstration data
  migrations/        Alembic
  tests/
frontend/
  src/
    three/           shaders and 3D scenes
    pages/           one file per module
    components/      graph canvas, evidence inspector, shell
    api/             typed client, one module per domain
    audio/           synthesised sound engine
docs/                documentation and media
```

## Known limits

- All demo data is synthetic, using reserved names and documentation address ranges.
- Live source adapters are tested against sample responses, not the services themselves.
- Risk scores are a weighted index, not a calibrated probability.
- Each organisation's graph is loaded into memory per request, which suits up to about 50,000 relationships.

## Roadmap

- STIX and TAXII import and export
- Scheduled re-investigation with alerts on change
- Neo4j option for larger graphs
- Calibration of risk and forecasts against labelled outcomes

---

<div align="center">

**See beyond the signal.**

Designed and built by Shar · © 2026. All rights reserved.

</div>
