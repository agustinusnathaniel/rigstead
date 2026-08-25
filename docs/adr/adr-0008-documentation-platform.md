---
title: User-facing docs are an Astro Starlight site under apps/docs
status: Proposed
date: 2026-08-25
authors: Agustinus Nathaniel (maintainer)
tags:
  - documentation
  - tooling
  - developer-experience
supersedes: ""
superseded_by: ""
---

# ADR-0008: User-facing docs are an Astro Starlight site under apps/docs

## Status

**Proposed**

## Context

Klyro's v0.1 scope includes user-facing documentation (getting started,
configuration, provider reference) that is discoverable outside the
repository. So far all prose has lived as internal topic documents under
`docs/` (`specification.md`, `providers.md`, `effect-boundaries.md`,
`upgrading.md`, `releasing.md`, `limitations.md`), written for contributors
rather than users, with no rendered site, no search, and no agent-friendly
surface.

The workspace constrains the choice of platform:

- Klyro is a framework-free TypeScript monorepo: pure ESM, Effect-based
  packages, and zero prior UI code.
- One toolchain orchestrates everything: Vite+ runs check, test, and build
  (`vp check`, `vp test`, `vp run build`), including the release-safety gates.
- The deliverable is static reference prose; no interactivity requirement
  exists that would justify shipping a client runtime.

Three platforms were assessed against those constraints: the Fumadocs/
Fumapress React ecosystem, Cloudflare's Nimbus scaffolder, and Astro
Starlight. The decision records why Starlight won.

## Decision

1. **User-facing docs are an Astro Starlight site**, living in `apps/docs`
   as the private workspace app `@klyro/docs`.
2. **Static-first, zero-JS default.** Reference prose ships as static HTML;
   search is Pagefind (built into Starlight) and i18n comes from Starlight's
   own routing. No React/Waku runtime or hydration framework enters the repo.
3. **Brand theming stays inside Starlight's extension points**: component
   overrides plus `--sl-color-*` custom-property remapping; no fork of
   Starlight internals.
4. **The core plugin stack is link validation plus llms.txt**:
   `starlight-links-validator` fails the build on broken internal links, and
   `starlight-llms-txt` emits the agent-native `llms.txt` surface. This is
   the same stack already proven by two sibling repositories in the
   maintainer's portfolio running Starlight in production.
5. **Styling is Tailwind v4 through the official Starlight integration**
   (`@tailwindcss/vite` plus `@astrojs/starlight-tailwind`). The brand
   accent and warm-neutral gray scales and the typefaces (Geologica for
   display headings, Onest for text/UI, Geist Mono for code) are defined
   once in the Tailwind `@theme` block; Starlight chrome overrides remain
   `--sl-color-*` remaps in custom CSS. No fork of Starlight internals.
6. **Reference-repo plugins are adopted selectively**:
   `starlight-page-actions` is in (copy-markdown, Ask-AI, Share); the other
   plugins used by the sibling repos are consciously skipped with recorded
   rationale (see IMP-007), not overlooked.

## Consequences

### Positive

- POS-001: No application framework or client runtime enters the workspace
  packages; the docs site is an isolated app with its own dependency scope.
- POS-002: Search, i18n, and link integrity arrive without custom
  infrastructure; broken internal links fail the docs build instead of
  reaching users.
- POS-003: Starlight is Vite-core aligned, keeping the mental model close to
  the repository's existing Vite+ toolchain.
- POS-004: The exact framework-plus-plugin combination has production
  precedent in two sibling repositories, lowering adoption risk.

### Negative

- NEG-001: A second toolchain now coexists with Vite+: Astro owns the docs
  build and dev server. It stays isolated under `apps/docs`, and
  `pnpm -r build` includes the docs build, so the recursive release-shaped
  build still covers every workspace project.
- NEG-002: v1 content is adapted from the `docs/*.md` topic sources rather
  than single-sourced, creating a duplication-drift risk between the internal
  notes and the site. Accepted for v1; single-sourcing the shared content is
  the recorded follow-up.
- NEG-003: The agent-native surface is the `llms.txt` variants produced by
  `starlight-llms-txt` plus the per-page Markdown twins that
  `starlight-page-actions` copies into `dist/`; richer per-page markdown
  rendering remains deferred until a consumer needs it.

## Alternatives Considered

### ALT-001: Fumadocs / Fumapress ecosystem

- Description: React-based docs stack (Next.js primary; Fumapress as the
  opinionated Waku wrapper). The most customizable option surveyed, with
  strong growth momentum.
- Rejection Reason: Introduces a React/Waku runtime into a framework-free
  repo and a second build philosophy outside Vite+ orchestration, while no
  interactivity requirement exists to justify either cost.

### ALT-002: Nimbus (@cloudflare/nimbus-docs)

- Description: Astro-based scaffolder with agent-native output (markdown
  page twins, llms.txt, OG images) and an owned-source philosophy closely
  matching this repository's posture.
- Rejection Reason: Pre-1.0 (created July 2026) with a self-declared unstable
  public surface; unacceptable churn risk for foundational infrastructure.
  Revisit once its public surface stabilizes.

## Implementation Notes

- IMP-001: Local workflows: `pnpm -F @klyro/docs dev` for the dev server and
  `pnpm -F @klyro/docs build` for the production build; both wrap the Astro
  CLI scripts declared in `apps/docs/package.json`.
- IMP-002: Theming remaps Starlight's `--sl-color-*` tokens to Klyro brand
  values in global styles; component overrides stay confined to branded
  parts of the layout.
- IMP-003: Content under `apps/docs/src/content/docs/` initially adapts the
  topic sources listed in REF-003; until single-sourcing lands, changes to
  documented behavior must update both copies.
- IMP-004: Tailwind v4 enters through `@tailwindcss/vite` and
  `@astrojs/starlight-tailwind` per the official Starlight CSS-and-Tailwind
  guide: `src/styles/global.css` declares the layer order, imports the
  compatibility CSS, and holds the `@theme` tokens (accent scale from the
  oklch hue-~170 teal, warm-neutral grays anchored on #faf9f7/#09090b,
  Geologica/Onest/Geist Mono stacks). `custom.css` keeps the `--sl-color-*`
  remaps, Starlight chrome rules, reduced-motion block, and pseudo-element
  effects; everything else on custom pages is Tailwind utilities.
- IMP-005: Typefaces are self-hosted Fontsource variable packages:
  Geologica Variable applied to h1-h6 via `--font-display`, Onest Variable
  as `--font-sans` (body line-height tuned to 1.65), Geist Mono Variable as
  `--font-mono`. The former Geist sans/variable face was removed.
- IMP-006: `starlight-page-actions` renders copy-markdown, Ask-AI
  (ChatGPT/Claude with the page URL prefilled), and Share dropdowns below
  the page title. Its own llms.txt generation stays off (`baseUrl` unset)
  because `starlight-llms-txt` owns that surface.
- IMP-007: Consciously skipped reference plugins: auto-sidebar (the sidebar
  is hand-maintained by decision; installing it would create competing
  sidebar mechanisms, a known anti-pattern in the reference repos),
  starlight-blog (no blog content exists or is planned for v0.1),
  starlight-sidebar-swipe (marginal value), astro-mermaid (no diagram
  content yet; revisit when content needs diagrams).

## References

- REF-001: `apps/docs/` - the Starlight site (`@klyro/docs`).
- REF-002: Astro Starlight documentation (https://starlight.astro.build).
- REF-003: Adapted topic sources: `docs/specification.md`,
  `docs/providers.md`, `docs/effect-boundaries.md`, `docs/upgrading.md`,
  `docs/releasing.md`, `docs/limitations.md`.
- REF-004: starlight-links-validator and starlight-llms-txt plugin
  documentation.
- REF-005: Starlight guide, CSS & Styling / Tailwind
  (https://starlight.astro.build/guides/css-and-tailwind/) and the
  `@astrojs/starlight-tailwind` compatibility package.
- REF-006: starlight-page-actions documentation
  (https://starlight-page-actions.dlcastillop.com/).
