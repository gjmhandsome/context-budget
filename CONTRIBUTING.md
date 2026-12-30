# Contributing to Context Budget

Run `npm ci --ignore-scripts` and `npm run verify` with Node.js 22.14 or newer. The development environment uses Node 26. CI also checks 22 and 24.

For selection changes, include a small example and compare the exact bytes, IDs, order and exit code. Keep the independent exhaustive oracle separate from the implementation. Do not add network access or model calls to the selection module.

Use synthetic fixtures in issues and tests. Redact private prompts, credentials, names and identifying section IDs. Explain the previous result, expected result and any change to the JSON contract in the pull request.

The repository is distributed under the [MIT license](LICENSE).
