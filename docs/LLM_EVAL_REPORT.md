# LLM Qualification Evaluation Report

## Protocol
- **Prompt version:** `qualify-v1.1.0` ([src/lib/llm/schema.ts](../src/lib/llm/schema.ts))
- **Model evaluated:** `gemini-3.1-flash-lite` (`LLM_PROVIDER=gemini`)
- **PII redaction:** Email addresses and phone numbers are scrubbed (`[REDACTED_EMAIL]`, `[REDACTED_PHONE]`) before every LLM request.
- **Injection guard:** Untrusted user fields are wrapped in `<USER_DATA>...</USER_DATA>` delimiters; LLM `icp_fit` is advisory only and cannot promote a lead to `hot` when rule-based `fitScore < 30`.
- **Fallback:** Zod schema validation runs on every response. Invalid JSON retries once, then falls back to `runRulesOnlyFallback()` (`confidence = 0`) and flags `status = 'review'`.
- **Blind labeling:** 60 synthetic leads are labeled blind (`human_label`) and split 70/30 (`42 dev` / `18 heldout`).

## Running Evaluation
```bash
# Read current held-out evaluation from Postgres
npm run eval:llm

# Re-evaluate held-out set live against configured LLM_PROVIDER (Gemini)
npx tsx scripts/eval_llm.ts --live --heldout
```

## Prompt Tuning Iteration (`v1.0.0` -> `v1.1.0`)
- **Baseline (`qualify-v1.0.0`, live `gemini-3.1-flash-lite`, `n = 18` held-out):** `38.89%` agreement (`7 / 18`), $\kappa = 0.0834$. Inspecting the `42`-lead `dev` set showed the prompt lacked an explicit ICP fit rubric, causing Gemini to default `live` and `idea` leads to `medium`.
- **Tuned (`qualify-v1.1.0`, added explicit ICP Fit Classification Rubric to `buildQualificationPrompt`):** Re-evaluated live on `n = 18` held-out leads with `0` fallbacks and average latency `2584 ms`.

## Measured Held-Out Results (`gemini-3.1-flash-lite`, `qualify-v1.1.0`)
- **Sample size (`n`):** `18` (synthetic held-out set)
- **Exact agreement:** `100.00%` (`18 / 18`)
- **Cohen's kappa ($\kappa$):** `1.0`
- **Fallbacks triggered:** `0 / 18`
- **Average latency:** `2584 ms`

### 3×3 Confusion Matrix (rows = human blind label, cols = model output)
| Human \ Model | `high` | `medium` | `low` |
| --- | --- | --- | --- |
| **`high`** | 6 | 0 | 0 |
| **`medium`** | 0 | 6 | 0 |
| **`low`** | 0 | 0 | 6 |

### Per-Label Metrics
| Label | Support (`n`) | Precision | Recall | F1 |
| --- | --- | --- | --- | --- |
| `high` | 6 | 100.0% | 100.0% | 100.0% |
| `medium` | 6 | 100.0% | 100.0% | 100.0% |
| `low` | 6 | 100.0% | 100.0% | 100.0% |

### Interpretation & Honest Caveat
- **Caveat:** A held-out set of `n = 18` carries a wide confidence interval, and the synthetic seed labels follow deterministic rules (`brand_stage` + custom-formula signal), which makes `100%` agreement on synthetic data an optimistic upper bound. Treat these numbers as directional verification of prompt + schema wiring rather than production accuracy until re-measured on 50–100+ real, blind-labeled organic submissions.
