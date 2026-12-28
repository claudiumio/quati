# Release notes

`prs.json` maps each merged pull request number to the English title and description used in the
generated release notes (`script/release-notes.ts`). Add an entry for a PR before tagging a stable
release or merging it to `main`; otherwise the generated notes fall back to the original PR title.

`script/release-notes.ts` also lists the merged pull requests automatically and builds the stable
draft notes and the rolling `dev` release notes.
