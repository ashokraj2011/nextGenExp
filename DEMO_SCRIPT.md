# Investment customer walkthrough

Open customer chat at `/` and Administration at `/admin/logs` in another tab. Use the seeded customer profiles and the default Treatment Selector rules. Allow about two minutes for the customer story and three minutes for the calls behind it.

| Time | What to do | What to say |
| --- | --- | --- |
| 0:00–0:45 | Sign in as **Alice Morgan**, open **Retirement accounts** in the sidebar, and point to the two accounts in order. | “Alice holds a workplace 401(k) and a rollover IRA. She can ask about either of the accounts she sees here.” |
| 0:45–1:30 | Ask **“Who’s the beneficiary on the second one?”** Show the rollover IRA ending in **6105**, the empty designation and **Update your beneficiaries**. Open the steps. | “The account service confirms there’s no beneficiary on this IRA. Our existing Treatment Selector rule makes the reminder eligible for this account.” |
| 1:30–2:00 | Sign in as **Jordan Lee** in a separate browser session. Ask the same two questions. | “Jordan’s second account is his Roth IRA ending in 9281. Casey Lee is already named. Jordan gets his answer without an update reminder.” |
| 2:00–3:15 | In **Administration → Logs**, select Alice’s follow-up. Open **Context Router** and **Retirement account records**. | “The Context Router sees Alice’s question and her earlier account list in display order. sfield reads the selected record under Alice’s MID.” |
| 3:15–4:20 | Expand **Treatment Selector**. Compare its request and returned IDs for Alice and Jordan. | “The selector receives the MID, the learning context and the selected account ID. Its rule includes `beneficiary_update` for Alice’s IRA and excludes it for Jordan’s. An account’s designation can differ from other accounts held by the same person.” |
| 4:20–5:00 | Open **Experience Composer** on Alice’s turn, then return to her card. | “For Alice, the Experience Composer receives the eligible content. The app renders the account record and approved reminder together. For Jordan, the recorded beneficiary answers the question on its own.” |

The steps describe how to update a designation in account settings. To show continuity, reopen Alice’s account-list chat in a second signed-in session and ask the follow-up there.

---

## Optional Add-On Demos (Empathy, Customer 360 Notes & Visual Drill-Downs)

1. **Empathy & Bidirectional Customer 360 Notes (`cep.empathy.assess@1.0.0`)**
   - In chat as **Alice Morgan**, ask: **“I just lost my job, what should I do?”**
   - Point out the empathetic personalized opener, grounded **Job-Loss Financial Stability & Cash Runway** card, and paused promotional offers.
   - Open **Administration → Customer 360** (`/admin/customers`) and show that the life-event note was automatically recorded in Alice’s `notes`.
   - Now edit **Jordan Lee’s** `notes` in Customer 360 to `"Navigating company restructuring / layoff — prioritize liquidity"` and save. Return to chat as Jordan and ask a neutral question (**“Show all my stocks”**) — `cep.empathy.assess@1.0.0` reads the advisor note, responds supportively, and suppresses promotional cash-investing NBAs from Recommendation Providers.

2. **Industry Drill-Down, Bubble Chart & Multi-Goal Planner**
   - Ask **“I want to see drill down based on industry”** to render the grounded **Industry & Sector Drill-Down** pie chart + breakdown table.
   - Ask **“Show my stock holdings as a bubble chart”** for the interactive bubble chart.
   - Ask **“I want to set up another goal”** to create a live goal persisted in Customer 360.

3. **Workspace Folders, Project Briefs & Branching**
   - Create a sidebar folder, add shared **Folder Instructions**, move two threads into it, and ask **“Summarize all threads in this folder”** for a cross-thread **Folder Project Brief**.
   - Click **Branch** on any turn to fork an alternate scenario, or open the **Context Health** pill to compact long threads via `sfield`.

---

## Full Control Plane & Architecture Demo Track (10 Minutes)

Start with a clean seeded demo directory:

```sh
PZN_OPERATOR_AUTH=off PZN_PORT=4180 PZN_DATA_DIR=.pzn-data/demo npm run dev
```

| Stop | URL | What to click / run live | Key talking point |
| --- | --- | --- | --- |
| **1. Core Architecture & Live System Map** | `/admin/architecture` | Switch flow filters (**All**, **Read Path**, **Governed Write**, **Progressive Stream**, **Design → Live UI**) and click nodes in the interactive diagram. Scroll to **Recommendation Platform (Design Time)**. | “Three clean layers: **sfield** (headless execution, governance & workflows), **smass** (virtual relational data models), and **sphoton** (typed UI bindings & streaming A2UI).” |
| **2. Workflow Studio (Chat + JSON Grammar + ETL)** | `/admin/workflows` | Click **Run & Inspect Live** on **Customer Wealth & Goal Extraction Pipeline**, then click **Insurance Claim (>$2.5k 4-Eyes HITL)** in **Design with Chat** and switch to **JSON Grammar (`sfield.workflow.v1`)** → **View JSON Schema Spec**. | “Workflows live in **sfield** for auditability. Author both **ETL Data Pipelines** (exposed to `smass` as `workflow.<id>@1.0.0`) and **4-Eyes HITL Workflows** via Chat or the formal `sfield.workflow.v1` JSON Grammar.” |
| **3. `smass` Virtual Data Models** | `/admin/data-models` | Open a Wealth model, show `workflow.wealth_goal_etl_pipeline@1.0.0` listed right alongside native `sfield` read sources, and click **Test Materialize**. | “`smass` consumes `sfield` ETL workflows natively—zero custom glue code between data extraction, derived fields, and UI binding.” |
| **4. `sphoton` UI Studio (Figma MCP & Screenshot)** | `/admin/ui` | Open the **Figma & Screenshot** tab, paste a Figma link or drop a UI screenshot, and generate a live `smass`-bound A2UI layout preview. | “Design-to-live UI in seconds: import from Figma MCP or a screenshot, auto-bind to verified `smass` fields, and gate publication with SHA-256 drift checks.” |
| **5. Recommendation Platform (Treatment Map)** | `/admin/recommendations` | Inspect contexts, subcontexts, contents, and the **Treatment Map** (context/content ↔ rule mappings). Run the **Live Simulator** for **Alice Morgan** vs. **Marcus Reed**. | “Business teams author contexts, subcontexts, rules, and Treatment Maps at design time and test eligibility before shipping—no hardcoded prompt rules.” |
| **6. `@Agents` Delegation DAG & Proactive Triggers** | `/admin/agents` & `/admin/triggers` | Show the visual `@Agents` delegation graph on `/admin/agents`. Switch to `/admin/triggers` and click **Fire Test** on a webhook or scheduled trigger. | “Multi-agent specialists compose cleanly with read/write RBAC guards and can fire proactively on webhooks or cron schedules.” |
| **7. Turn Trace Replay & Golden Eval Regressions** | `/admin/logs` | Open a recent turn to step through **Turn Trace Replay**, then open **Golden Evals** (`/admin/logs?source=evals`) and click **Run Suite**. | “Every turn is replayable end-to-end (router → `sfield` reads → Treatment Map → `sphoton` surface), and Golden Evals catch regressions before release.” |

