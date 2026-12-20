# Copilot instructions

Magic Coffee Table is a TypeScript GitHub Action that deletes obsolete workflow artifacts based on relevance. Read `README.md` first: it defines the retention policy, safety rules and implementation roadmap.

- Artifact deletion is irreversible. Prefer retention when in doubt, and keep dry-run the default.
- Never delete or modify anything other than artifacts.
- Keep repository discovery, retention decisions, deletion and reporting separate. Retention logic must be pure and deterministic.
- Avoid unnecessary abstractions, dependencies and configuration.
- Write automated tests alongside code. Tick roadmap items in `README.md` only when implementation and tests are complete.
- Use SSH for git remotes.
- Run shell commands with the `.nvmrc` Node version: `. ~/.nvm/nvm.sh && nvm use && <command>`.
