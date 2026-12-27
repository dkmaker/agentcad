import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { licenseText } from "../scripts/licenses.mjs";

function thirdPartyLicenses(): Plugin {
  return {
    name: "third-party-licenses",
    generateBundle() {
      const files = [...this.getModuleIds()].filter((id) => id.startsWith("/")).map((id) => id.replace(/\?.*$/, ""));
      this.emitFile({ type: "asset", fileName: "THIRD_PARTY_LICENSES.txt", source: licenseText(files) });
    },
  };
}

export default defineConfig({
  plugins: [react(), thirdPartyLicenses()],
  base: "./",
  build: {
    outDir: "../addon/AgentCAD/web",
    emptyOutDir: true,
    target: "safari17",
    // The page is loaded from disk, so its size does not matter.
    chunkSizeWarningLimit: 2000,
  },
});
