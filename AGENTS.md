# airway

airway imports a ResMed CPAP's SD card into Postgres and serves a trends page, a query explorer, and an MCP server. Read [README.md](README.md) first, then the page in [docs/](docs/README.md) for the area you're changing.

## Use only synthetic data in public places

This repo, its issues, PR bodies and comments, test plans, and screenshots are all public. Never put real CPAP data in any of them: no values or dates from real nights, no device serial numbers, no names or birth dates. Tests, fixtures, and screenshots use synthetic data. When a fix comes from looking at real data, describe the code change and leave the data out.

## Docs

`docs/` has one page per area, listed in [docs/README.md](docs/README.md). A page covers what a reader can't learn from the code: the reasons for a design, how the machine and the EDF format behave, conventions, and operating instructions. Each page describes airway as it is now and leaves out its history. Update the page in the same PR as the change. Don't describe what a function does step by step. Don't add pages or subfolders. Several PR stacks are often open at once, and a fixed set of pages means fewer merge conflicts between them.

Describe the CPAP data folder by what airway finds when it reads the folder, such as a half-written file or a file that changes between polls. Don't say how files get there, because airway doesn't know.

Justify airway's scope by what the machine or the EDF format does, or by what airway can read correctly. Don't add or drop a feature because of what one patient's nights contain.

When a doc or issue states how the machine behaves, cite papers, clinical guides, manuals, or airway's own measurements. Don't cite patents.

## Code layout

- Each workspace package lives in `packages/<name>/`. Its code goes in `src/`, and its tests go in `tests/` with the same layout as `src/`.
- Test helpers that more than one package uses go in `@airway/testing`.
- Every dependency's version lives in the catalog in `pnpm-workspace.yaml`.
- Server code reads its config, logger, and clock from its arguments, never from `process.env` or globals. A class takes them as constructor arguments. A function takes as parameters only the values it reads. A module that serves HTTP, such as MCP, exports `routes(…): Hono` from its folder. `routes(…)` takes the modules and services that the module's routes use.
- When a function or constructor depends on a class, declare the parameter as the class, not as a `Pick` of the class's methods. In a test, build the real object and replace methods with `vi.spyOn`. Use `Pick` only for plain data, such as the `Config` fields that a function reads.
- A night is a `Temporal.PlainDate`.
- When a function's caller handles each result differently, return a named outcome. A named outcome is an object with a `kind`, such as `{ kind: "not_found" }`. When the function detects a failure that its caller doesn't handle, throw a subclass of `Error` with a `kind`. Let errors that other code throws propagate. When work runs in parallel, wait for all of it to finish before you handle a failure.
- The code uses every TypeScript feature, including enums and parameter properties, so Node can't run the `.ts` source directly. Each script or CLI builds with rolldown, like `packages/synthetic/rolldown.config.ts`.

[docs/development.md](docs/development.md) has the details, including how to add a package, and [docs/server.md](docs/server.md) covers the server's structure.

## Pull requests

- Each PR covers one concern.
- Titles follow [Conventional Commits](https://www.conventionalcommits.org): `feat:`, `fix:`, `build:`, and so on. Add `!` when a change raises `derived_version` or breaks backward compatibility in the notes schema, the tRPC API, or the MCP tools. Other data changes, such as a migration that only adds a column, aren't breaking.
- The maintainer writes release notes by hand in the Release Please PR. Split and title PRs by concern, even when the generated changelog reads worse.
- PRs merge by squash, and the squash commit's body is the PR body, so write the body as a commit message. Test plans and screenshots go in a PR comment.
- Tests go where logic can be wrong: parsing, scoring, time math, the SQL path, permissions, and data writes. Skip tests for trivial wiring.
- `pnpm check` must pass. When database code changes, `pnpm test:db` must pass too. [docs/testing.md](docs/testing.md) explains both.
- Manage stacked PRs with `gh stack`, and merge them with `gh stack merge`, because `gh pr merge` can't merge a stacked PR. Before merging, replace the PR bodies that `gh stack` generates.
