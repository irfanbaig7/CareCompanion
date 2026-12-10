# AI evaluation

The [offline dataset](../apps/api/app/modules/operations/evaluation.py) contains 49 synthetic checks across intent routing, multi-intent requests, medical boundaries, and tool payload rejection. The admin Monitoring screen runs the same checks on demand.

| Check | Observed result |
| --- | --- |
| Offline cases | 49 passed out of 49. |
| Critical offline cases | 16 passed out of 16, covering medical-boundary messages and typed tool payload rejection. |
| Live policy retrieval smoke | Gemini `gemini-embedding-001` and Neon returned a verifiable visiting-hours citation and abstained on an unrelated question. |
| Live Gemini generation smoke | `gemini-3.1-flash-lite` returned the doctor listing function call for one fictional prompt. [GitHub Actions](https://github.com/irfanbaig7/CareCompanion/actions/runs/48024294349) |

These results measure the listed scripted cases. Broader live model quality, free-tier latency, and clinical safety remain outside this evaluation.
