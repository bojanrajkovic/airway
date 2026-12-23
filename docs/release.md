# Release

This page describes how airway is released and published as an image.

```mermaid
flowchart LR
  M[PR merged to main] --> RP[Release Please updates the release PR]
  RP --> N[maintainer writes the notes and merges it]
  N --> T[tag v0.x.y on main]
  T --> P[Publish: build, test, scan, push, attest]
  P --> G[ghcr.io/bojanrajkovic/airway:0.x.y]
```

## Release PRs

`.github/workflows/release.yml` runs [Release Please](https://github.com/googleapis/release-please) on every push to `main`. It keeps one release PR open with the next version and the generated notes. It uses the releaser GitHub App's token, because a PR or tag made with the workflow's own token wouldn't start CI. The App's token comes from the `release` environment, which only `main` can use.

A maintainer merges each release PR by hand. To release:

1. Run the `release-notes` skill. It drafts plain-language notes from the PRs since the last tag, shows them to you, and writes them into the release PR.
2. Merge the release PR. Release Please tags the merge commit `v<version>` and creates the GitHub release from the PR's notes.

The GitHub releases serve as the changelog, in place of a `CHANGELOG.md` file.

## Publishing

The tag starts `.github/workflows/publish.yml`. It builds the image for `linux/amd64` and `linux/arm64`, on native runners, because emulation is much slower and can't run the image tests reliably. Each build runs once with the build cache disabled, so every layer in the release image comes from this run. The workflow runs the image tests and the Grype scan on each build, then pushes the build as `<version>-<arch>`. Once both builds pass, the workflow combines them into one multi-platform image, `ghcr.io/bojanrajkovic/airway:<version>`, and attaches signed [build provenance](https://docs.github.com/en/actions/security-for-github-actions/using-artifact-attestations). Only `<version>` has provenance, so deploy that tag rather than a per-architecture one. Publish's jobs are the only ones with write access to packages. Only releases are published.

The first publish creates the package as private. Make it public once, in the package's settings on GitHub, so it can be pulled without credentials.

To check where an image came from:

```sh
gh attestation verify oci://ghcr.io/bojanrajkovic/airway:0.1.0 --repo bojanrajkovic/airway
```

The command succeeds only when this repo's Publish workflow built that exact digest.
