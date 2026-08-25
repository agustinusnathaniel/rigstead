// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import sitemap from "@astrojs/sitemap";
import starlightLinksValidator from "starlight-links-validator";
import starlightLlmsTxt from "starlight-llms-txt";
import starlightPageActions from "starlight-page-actions";
import tailwindcss from "@tailwindcss/vite";

// Site notes:
// - The site root (https://klyro.dev) hosts the landing page; documentation
//   pages live under their content-collection slugs. Deployment currently
//   assumes the site is served from the domain root ("docs served under
//   /docs" is handled by hosting rewrites, not an Astro `base`, so local
//   builds and preview match production paths).
// - Sidebar entries are hand-maintained: there is no autogenerate fallback,
//   so every new content page must be added here explicitly.
export default defineConfig({
  site: "https://klyro.dev",
  integrations: [
    starlight({
      title: "Klyro Docs",
      description:
        "Documentation for Klyro, a composable stack generator for self-hosted AI agents: declare a klyro.yaml, validate compatibility, plan, and generate a reproducible Docker Compose deployment you own.",
      logo: { src: "./src/assets/logo.svg" },
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/agustinusnathaniel/klyro",
        },
      ],
      customCss: [
        // Tailwind v4 entry (theme tokens + utilities) must come first so
        // the design-system overrides below it win the cascade.
        "./src/styles/global.css",
        "./src/styles/custom.css",
      ],
      editLink: {
        baseUrl: "https://github.com/agustinusnathaniel/klyro/edit/main/apps/docs/",
      },
      lastUpdated: false,
      // The site ships a custom-designed 404 page at src/pages/404.astro;
      // disable Starlight's built-in static route to avoid a collision.
      disable404Route: true,
      expressiveCode: {
        // Low-noise themes whose palettes sit close to the Klyro surfaces;
        // the code background is overridden to the elevated surface token
        // in src/styles/custom.css.
        themes: ["vitesse-light", "vitesse-dark"],
        styleOverrides: {
          borderRadius: "10px",
          borderColor: "var(--k-border)",
          codeFontSize: "0.8125rem",
        },
      },
      components: {},
      // Starlight plugins (not top-level Astro integrations).
      plugins: [
        starlightLinksValidator({
          // The landing page ("/") is a custom Astro page outside the docs
          // collection; links pointing at it cannot be cross-checked against
          // a Starlight route, so exclude them from validation.
          exclude: ["/"],
        }),
        starlightLlmsTxt({
          projectName: "Klyro",
          description:
            "Klyro is a composable stack generator for self-hosted AI agents. Write a declarative klyro.yaml choosing a runtime and integrations, validate compatibility against a curated catalog, and generate a reproducible Docker Compose deployment you own. Klyro is a declarative compiler, not a runtime or control plane.",
        }),
        // Page actions: copy-markdown button plus Ask-AI (ChatGPT/Claude,
        // page URL prefilled) and Share dropdowns below the page title.
        // `baseUrl` is intentionally left unset so this plugin's own
        // llms.txt generation stays off: starlight-llms-txt above owns that
        // surface and running both would write competing dist/llms.txt
        // files. The remaining built-in actions (t3chat, v0, cursor,
        // perplexity, GitHub Copilot) stay disabled to keep pages quiet.
        starlightPageActions({
          prompt: "Read {url} and answer questions about this Klyro docs page.",
          share: true,
          actions: {
            chatgpt: true,
            claude: true,
            markdown: true,
            t3chat: false,
            v0: false,
            cursor: false,
            perplexity: false,
            githubCopilot: false,
          },
        }),
      ],
      sidebar: [
        {
          label: "Getting Started",
          items: [
            { label: "Introduction", link: "/getting-started/introduction/" },
            { label: "Installation", link: "/getting-started/installation/" },
            { label: "Quickstart", link: "/getting-started/quickstart/" },
          ],
        },
        {
          label: "Core Concepts",
          items: [
            { label: "How it works", link: "/core-concepts/how-it-works/" },
            {
              label: "Stacks and providers",
              link: "/core-concepts/stacks-and-providers/",
            },
          ],
        },
        {
          label: "Configuration",
          items: [
            { label: "klyro.yaml reference", link: "/configuration/klyro-yaml/" },
            { label: "Secrets handling", link: "/configuration/secrets/" },
          ],
        },
        {
          label: "Integrations",
          items: [{ label: "Providers", link: "/integrations/providers/" }],
        },
        {
          label: "CLI",
          items: [{ label: "Commands", link: "/cli/commands/" }],
        },
        {
          label: "Reference",
          items: [
            { label: "Limitations", link: "/reference/limitations/" },
            { label: "Upgrading", link: "/reference/upgrading/" },
          ],
        },
        {
          label: "Contributing",
          items: [
            {
              label: "Architecture overview",
              link: "/contributing/architecture-overview/",
            },
            { label: "Releasing", link: "/contributing/releasing/" },
            { label: "Getting help", link: "/contributing/getting-help/" },
          ],
        },
      ],
    }),
    sitemap(),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
