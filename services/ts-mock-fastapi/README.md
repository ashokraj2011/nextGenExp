# Python FastAPI · Treatment Selector & Treatment Resolver Mock

A standalone Python FastAPI microservice that mimics an external **Treatment Selector (TS) + Treatment Resolver** service speaking the exact contract consumed by CEP's `RemoteTsAdapter` (`packages/ts-adapter`).

## Endpoints

| Method & Path | `sfield` Provider Role | Description |
| :--- | :--- | :--- |
| `GET /contexts` | **Stage 1 · Topic Provider** (`contexts.list@1.0.0`) | Returns active topics/contexts for the Context Router |
| `POST /scores` | **Optional · Topic Propensity** (`propensity.context.score@1.0.0`) | Returns advisory topic scores for a MID |
| `POST /select` | **Stage 2 · Recommendation & Resolution Provider** (`treatments.eligible@2.1.0 / 3.0.0`) | Evaluates CCRE rules + returns **enriched `renderedEntries`** hydrated by Python TS Resolver + workflow recommendations |
| `POST /outcomes` | **Stage 3 · Outcome & Suppression Provider** (`treatments.outcome.record@1.0.0`) | Records impressions/clicks/dismissals/workflow completions and suppresses dismissed or completed treatments immediately |
| `GET /health`, `GET /calls`, `GET /outcomes`, `POST /outcomes/reset` | Diagnostics | Inspect live requests from CEP or reset state between demo runs |
| `GET /docs` | Swagger UI | Interactive OpenAPI playground |

## Run Locally

```sh
# Install deps if needed:
# pip install -r services/ts-mock-fastapi/requirements.txt

npm run ts:mock
# -> Runs on http://127.0.0.1:8090 (Swagger UI: http://127.0.0.1:8090/docs)
```

## Connect CEP to This FastAPI Service

1. Open **Administration → Tool Setup** (`http://127.0.0.1:4180/admin`).
2. In **Recommendation & Resolution Provider Pack (`sfield` · Configurable)**, set **Remote Provider Endpoint** to:
   `http://127.0.0.1:8090`
3. Click **Save Provider Config**.
4. Click **Test Impression** (or chat as Alice Morgan / Marcus Reed) and inspect `http://127.0.0.1:8090/calls` or `/docs` to watch live requests hit Python!
