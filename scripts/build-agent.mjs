// Bundles the agent into one file in the addon.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { licenseText } from "./licenses.mjs";

const GOOGLE_CLIENT = /"[^"]*\.apps\.googleusercontent\.com"|"GOCSPX-[^"]*"/g;

/** Leaves out Pi's own Google sign-in client: Google approved it for Pi only, and AgentCAD does not offer Google. */
const withoutGoogleClient = {
  name: "without-google-client",
  setup({ onLoad }) {
    onLoad({ filter: /pi-coding-agent\/dist\/core\/client-identity\.js$/ }, ({ path }) => ({
      contents: readFileSync(path, "utf8").replace(GOOGLE_CLIENT, '""'),
    }));
  },
};

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const runtime = join(root, "addon/AgentCAD/runtime");
const { dependencies } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

rmSync(runtime, { recursive: true, force: true });
mkdirSync(runtime, { recursive: true });

const { metafile } = await build({
  absWorkingDir: root,
  entryPoints: ["agent/src/main.ts"],
  outfile: join(runtime, "agent.mjs"),
  bundle: true,
  minify: true,
  metafile: true,
  platform: "node",
  format: "esm",
  // The oldest Node.js the addon accepts, see addon/AgentCAD/agentcad/node.py.
  target: "node22.19",
  banner: { js: 'import{createRequire as __createRequire}from"node:module";const require=__createRequire(import.meta.url);' },
  logLevel: "warning",
  plugins: [withoutGoogleClient],
});
if (/googleusercontent|GOCSPX-/.test(readFileSync(join(runtime, "agent.mjs"), "utf8"))) {
  throw new Error("The bundle contains a Google sign-in client; see withoutGoogleClient.");
}

// Pi reads its name and version from the package.json next to its entry point.
writeFileSync(
  join(runtime, "package.json"),
  `${JSON.stringify({ name: "agentcad-runtime", version: dependencies["@earendil-works/pi-coding-agent"], type: "module" }, null, 2)}\n`,
);
const files = Object.keys(metafile.inputs).filter((path) => !path.startsWith("(disabled)"));
writeFileSync(join(runtime, "THIRD_PARTY_LICENSES.txt"), licenseText(files.map((path) => join(root, path))));
