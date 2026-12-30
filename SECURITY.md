# Security and trust

TreeClasp is a local fingerprint, not a security scanner or a cryptographic attestation. Do not treat a fresh receipt as proof of test execution, provenance, safety or identity. Verify independently in a trusted environment.

Use trusted repositories and commands. The optional command inherits the local user's permissions, working directory and environment. The command may read or write files, communicate with external services or launch subprocesses. A timeout signals the direct process; it is not a sandbox. Verification reads files and invokes Git but does not execute receipt contents. Source content, test output, argv and environment are not included in JSON; opt-in manifests include paths and individual file hashes, and even default aggregate hashes and metadata deserve inspection before sharing.

TreeClasp intentionally does not follow symlinks, refuses unsupported file types, and performs best-effort checks for concurrent modifications. It cannot guarantee isolation from malicious concurrent writers. Run in a quiet worktree. Never run unknown test commands merely because a third party included them in a receipt or PR.

Please report security issues through private vulnerability reporting on the project's GitHub repository if enabled, or request a private contact channel without including exploit details or secrets in a public issue.
