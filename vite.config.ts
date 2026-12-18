import { defineConfig } from "vite-plus";
import { penMarks } from "./src/pen-marks.ts";

export default defineConfig({
  appType: "mpa",
  build: {
    // Keep every asset a file, so the Content-Security-Policy needs no data: URLs.
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: ["index.html", "privacy.html", "404.html"],
      // Keep licence notices (GSAP's standard licence asks for them) in the built files.
      output: { comments: { legal: true, annotation: false, jsdoc: false } },
    },
  },
  plugins: [{ name: "pen-marks", transformIndexHtml: penMarks }],
  test: {
    include: ["src/**/*.test.ts"],
  },
  fmt: {
    ignorePatterns: ["src/images/**", "public/**"],
  },
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
});
