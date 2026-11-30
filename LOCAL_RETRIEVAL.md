# Local CSR question retrieval

The `/api/chat` question path answers from the loaded CSR dataset without calling a paid AI API. It returns the calculated values and structured `facts`; it does not let a language model invent a number. The AI Insights page's separate optional narration feature is outside this chat path.

## Approach selection

| Approach | Benefit | Limitation here | Decision |
| --- | --- | --- | --- |
| Local embedding search | Helps locate records when wording differs | Nearest text is not a reliable sum, comparison, or denominator; adds model files and memory to Render's small instance | Defer for project-title discovery |
| Open-source local language model | Flexible wording and summaries | Material CPU, memory and latency cost; numeric answers still require tools and validation | Defer until hosting can support it |
| Structured queries over the existing indexed fact table | Exact filtered sums, counts, trends and provenance, with no service cost | Needs explicit intent and entity handling | Primary engine |
| Hybrid lexical/entity retrieval plus structured calculation | Accepts familiar company names and natural phrasing while retaining exact arithmetic | Must abstain on unresolved ambiguities | Selected |

The engine first recognizes named companies, states, districts, sectors, domains and years. It routes comparisons, rankings, ratios and company-annexure financial questions to explicit local calculations. Other established question shapes use `nlq.ts` only when `chat-router.ts` considers the answer safe. Otherwise it asks the user to clarify. No model is called by `/api/chat`, even if a model key is configured.

## Evidence and limits

- Project spent, project count and company count come from MCA project-level filings; answers identify this source and expose values in `facts`.
- Unspent CSR, prescribed obligation and impact assessment come from company annual CSR annexures. They can be filtered by company, sector, ownership and year. They cannot be assigned to a state, district, domain or individual project from those records. Unspent across years is a sum of annual reported amounts, not a current outstanding balance.
- A requested year absent from the dataset is rejected instead of silently returning all years.
- Comparisons require exactly two named entities of the same kind. The difference is calculated from two separately filtered summaries.
- Averages disclose their denominator. Rankings are capped at 20 to keep replies readable.
- Interpretation, causation and recommendations remain unsupported unless directly encoded as calculations. The engine abstains rather than claim a cause from correlation.

## Running locally

`npm run typecheck`

`npm run test:retrieval`

No API key, embedding download, vector database or background model service is required. The retrieval module uses the same in-memory indexes and filters as the dashboard, so uploaded dataset refreshes are picked up through the existing dataset reload behavior.
