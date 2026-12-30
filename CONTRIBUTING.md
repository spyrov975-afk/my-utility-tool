# Contributing

Thank you for helping make local change evidence reliable. Prefer focused fixes with a minimal fixture and tests.

1. Clone the repository and use Node.js 20+ and Git 2.31+.
2. `npm test` and `npm run demo`.
3. Add coverage in `test/` for any behavior change; use temporary repositories and no credentials.
4. Document changes to receipt compatibility, exit codes, privacy and limitations.
5. Submit a PR explaining the behavior and why it matters.

Keep runtime dependencies at zero unless there is a compelling reason. Avoid changes that automatically execute receipt-supplied commands, upload repository material, or treat unsigned receipts as trusted attestations. Contributions are licensed under the MIT license.
