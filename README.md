# Context Budget

Choose whole Markdown sections for a request with a hard UTF-8 byte limit. Pin the parts a reader must have. The rest compete for space by priority. The output stays in the order you wrote it.

[Open the workbench](https://gjmhandsome.github.io/context-budget/) · [Example input](docs/example.json) · [Selection algorithm](docs/pack.mjs) · [Contributing](CONTRIBUTING.md) · [MIT](LICENSE)

![The planner includes four complete sections within 520 bytes.](qa/workbench.png)

## Try it in your browser

Open the [workbench](https://gjmhandsome.github.io/context-budget/), change the byte limit to **350** and open **What would make a section fit?** under the Markdown preview. **Hold policy** is missing. Compare two ways to get it back.

| Choice | What fits | What drops out |
| --- | --- | --- |
| Select **Use 361 B** | Request, policy and proposed code, 361 B | Existing test |
| Choose **Undo**, then pin **Hold policy** at 350 B | Request, policy and existing test, 349 B | Proposed code |

Open any title to edit a section. **Save project** downloads the entire project as JSON, including skipped sections. **Save .md** downloads the selected Markdown. The workbench keeps ten changes for Undo in the current tab. Save a JSON file before you leave. No project contents are sent to a server or written to browser storage.

For exact bytes use the Markdown download. Clipboard software can convert line endings, and manually editing a body normalizes its line endings to LF. An unchanged body retains the original CRLF or LF.

## Try it in a terminal

Use Node.js 22.14 or newer. The CLI has no runtime dependencies.

```sh
git clone https://github.com/gjmhandsome/context-budget.git
cd context-budget
node cli.mjs docs/example.json
node cli.mjs docs/example.json --report
node cli.mjs docs/example.json --limit 350 --fit rule
node cli.mjs docs/example.json --limit 350 > review.md
```

The included example asks for a code review of a library's 48-hour hold rule. It is synthetic. A strict upload limit makes a useful trade-off visible.

| Limit | Written | Included in order | Total priority |
| ---: | ---: | --- | ---: |
| 520 B | 461 B | Request, policy, check, existing test | 18 |
| 350 B | 320 B | Request, check, existing test | 13 |
| 107 B | 0 B | Blocked. The request alone needs 108 B. | 0 |

At 350 B the policy disappears. If the reviewer needs it to judge the code, **pin the policy**. The optimizer only knows the priorities you supply. It cannot infer dependencies or relevance.

## Input and output

Save a UTF-8 JSON file like this one.

```json
{
  "limit": 160,
  "blocks": [
    {"id":"ask","title":"Task","text":"Check the exact cutoff.","priority":5,"mode":"pin"},
    {"id":"rule","title":"Policy","text":"Expire the hold at 48 hours.","priority":4}
  ]
}
```

- `limit` is an integer from 0 to 1,048,576. `--limit N` overrides it for one run.
- Provide up to 120 sections. Each needs a unique ID of 1–48 ASCII letters, digits, underscores or hyphens, a single-line title up to 120 UTF-16 units, nonblank text and an integer priority from 1 to 5. Keep the input and its compact JSON with explicit modes within 2 MiB. Validation reserves room for seven limit digits and four-letter modes when you edit the project.
- Use `pin` for required content, `skip` to exclude a section, or `auto` (default) to let the optimizer decide. Unknown fields and invalid Unicode are rejected.
- Every included section contributes exactly `## title\ntext\n\n`, including the last blank line. The CLI preserves line endings in the JSON strings. There is no extra line added on stdout.
- `--report` prints a JSON summary with IDs, sizes, reasons, the total score, bytes required for pins and any shortfall. It omits titles and bodies. IDs may still identify sensitive material.
- `--fit ID` prints a separate JSON analysis. `next` gives the first limit at or above the current one that selects the section, plus the added and removed IDs. It is null for a skipped section or if no allowed limit works. `pin` shows the required bytes, shortfall and changes if you force the section in at the current limit. Both simulations leave the project untouched. Use `--fit=-id` for an ID starting with a dash.

| Exit | Meaning |
| ---: | --- |
| 0 | Valid selection or a completed fit analysis. A fit analysis can explain a blocked selection. |
| 1 | Markdown or report mode with pins exceeding the limit. No Markdown is emitted. |
| 2 | Bad arguments, unreadable or invalid input, or an output error. Check stderr. |

## How selection works

```mermaid
flowchart LR
  A[Project JSON] --> B[Validate and measure]
  B --> C{Pins fit?}
  C -->|No| D[Byte shortfall]
  C -->|Yes| E[Choose optional sections]
  E --> F[Restore input order]
  F --> G[Markdown or report]
```

After reserving the pins and removing skipped sections, a 0/1 knapsack solver keeps the cheapest combination for each reachable priority total. Equal scores prefer fewer bytes. Exact ties prefer the earlier section at the first differing position. Searching by score bounds the table at 601 entries even for a 1 MiB budget.

**Why not binary search for the first fit?** Suppose an 8 B section has priority 1 and a 9 B section has priority 5. At 8 B the smaller section wins. At 9 B it disappears. At 17 B both fit. To find the earliest possible inclusion, `fit` scans the score table from highest to lowest. It discards any choice that costs as much as a higher score or more. The remaining choices win at successively smaller limits, so the last qualifying choice gives the first fit. A second solve checks the pin alternative.

This measures the UTF-8 bytes of the **Markdown payload**. Model token counts, HTTP envelope size, JSON escaping and downstream newline conversions have separate costs. Content is reproduced as supplied. Review any untrusted Markdown before sending it to a renderer or an AI system.

## Development

```sh
npm ci --ignore-scripts
npm run verify
npm start
```

Visit [the local editor](http://127.0.0.1:4173/) after starting the server. Set the PORT environment variable to use a different port. No build is required. To run the UI tests, install Google Chrome and run these commands in a separate terminal from the repository root. The suite starts its own loopback server.

```sh
npm ci --prefix qa --ignore-scripts
npm test --prefix qa
```

The [browser suite](qa/browser.mjs) checks seven viewport widths, keyboard editing, JSON round trips, blocked exports, bytes against the CLI, local-only file processing and automated accessibility rules. It also checks recovery when the bundled sample cannot be parsed.

The verification suite includes strict TypeScript checks on the JavaScript sources, CLI error tests and a seeded comparison with exhaustive enumeration across 300 small projects. See the [test oracle](tests/pack.test.mjs).

The [fit tests](tests/fit.test.mjs) compare the prediction with a fresh selection at every byte limit on 120 seeded projects. They cover ties, skipped sections, blocked pins, Unicode and the hard upper bound.
