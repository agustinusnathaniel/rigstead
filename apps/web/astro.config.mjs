// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import preact from "@astrojs/preact";
import starlightLinksValidator from "starlight-links-validator";
import starlightLlmsTxt from "starlight-llms-txt";
import starlightPageActions from "starlight-page-actions";
import starlightSidebarSwipe from "starlight-sidebar-swipe";

const repository = "https://github.com/agustinusnathaniel/rigstead";

export default defineConfig({
  // The one place to change when the site gets its own domain.
  site: "https://klyro-bz4.pages.dev",
  integrations: [
    starlight({
      title: "rigstead",
      // src/pages/404.astro replaces it.
      disable404Route: true,
      description: "A home for your self-hosted agents.",
      logo: { src: "./src/assets/logo.svg" },
      head: [
        {
          tag: "meta",
          attrs: {
            name: "viewport",
            content: "width=device-width, initial-scale=1, viewport-fit=cover",
          },
        },
        {
          tag: "meta",
          attrs: {
            name: "theme-color",
            media: "(prefers-color-scheme: light)",
            content: "#f8f9f8",
          },
        },
        {
          tag: "meta",
          attrs: { name: "theme-color", media: "(prefers-color-scheme: dark)", content: "#101112" },
        },
      ],
      customCss: ["./src/styles/custom.css"],
      components: {
        PageTitle: "./src/components/page-title.astro",
        SiteTitle: "./src/components/site-title.astro",
      },
      social: [{ icon: "github", label: "GitHub", href: repository }],
      expressiveCode: {
        themes: ["vitesse-light", "vitesse-dark"],
        styleOverrides: { borderRadius: "10px", codeFontSize: "0.875rem" },
      },
      plugins: [
        // The validator only knows pages made from Markdown, and "/" is src/pages/index.astro.
        starlightLinksValidator({ exclude: ["/"] }),
        starlightLlmsTxt({
          projectName: "rigstead",
          description:
            "rigstead is a command line tool that sets up, runs and updates self-hosted AI agents (Hermes and OpenCode) with Docker or Coolify.",
          details:
            "Start with `npx rigstead@latest create`. rigstead owns everything outside the agent. Models, providers, chat channels and memory are set with the agent's own commands. Every documentation page is also available as Markdown: replace the trailing slash with `.md`.",
          optionalLinks: [
            { label: "Source code", url: repository },
            { label: "rigstead on npm", url: "https://www.npmjs.com/package/rigstead" },
          ],
        }),
        starlightPageActions({
          prompt:
            "Read {url} and help me set up and run a self-hosted agent with the rigstead command line tool.",
          share: true,
        }),
        starlightSidebarSwipe(),
      ],
      sidebar: [
        {
          label: "Start here",
          items: [
            { label: "Choose your setup", link: "/" },
            { label: "Quickstart", link: "/quickstart/" },
            { label: "How it works", link: "/how-it-works/" },
          ],
        },
        {
          label: "Agents",
          items: [
            { label: "Hermes", link: "/hermes/" },
            { label: "OpenCode", link: "/opencode/" },
          ],
        },
        {
          label: "Deploy",
          items: [{ label: "Coolify", link: "/coolify/" }],
        },
        {
          label: "Reference",
          items: [
            { label: "Commands", link: "/commands/" },
            { label: "rigstead.yaml", link: "/reference/" },
            { label: "Releases", link: `${repository}/releases` },
          ],
        },
      ],
    }),
    preact(),
  ],
});
