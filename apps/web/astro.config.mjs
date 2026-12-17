// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import preact from "@astrojs/preact";

// No `site` is set: the site URL is not decided yet, and the chooser works
// from relative paths only. One constant to change when it is.
export default defineConfig({
  integrations: [
    starlight({
      title: "rigstead",
      description: "A home for your self-hosted agents.",
      logo: { src: "./src/assets/logo.svg" },
      customCss: ["./src/styles/custom.css"],
      disable404Route: true,
      expressiveCode: {
        themes: ["vitesse-light", "vitesse-dark"],
        styleOverrides: { borderRadius: "10px", codeFontSize: "0.875rem" },
      },
      sidebar: [
        { label: "Quickstart", link: "/quickstart/" },
        { label: "Hermes", link: "/hermes/" },
        { label: "OpenCode", link: "/opencode/" },
        { label: "Coolify", link: "/coolify/" },
        { label: "Commands", link: "/commands/" },
        { label: "rigstead.yaml reference", link: "/reference/" },
        { label: "How it works", link: "/how-it-works/" },
      ],
    }),
    preact(),
  ],
});
