import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

// base "./" lets the built site run from any sub-path (a portfolio sub-folder, GitHub Pages).
export default defineConfig({
  base: "./",
  plugins: [react()],
  // The tactic classifier's worker loads onnxruntime-web, which needs an ES module worker.
  worker: { format: "es" },
  // stats.html is the owner's view of the anonymous counts (src/stats/); it isn't linked from the site.
  build: {
    rolldownOptions: {
      input: { main: resolve(import.meta.dirname, "index.html"), stats: resolve(import.meta.dirname, "stats.html") },
      output: { chunkFileNames: "assets/shared-[hash].js" }, // what both pages load (React, the theme)
    },
  },
});
