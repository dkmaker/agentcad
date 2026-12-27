// Puts the built addon, as users install it, in dist/agentcad.
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const target = join(root, "dist/agentcad");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

rmSync(target, { recursive: true, force: true });
cpSync(join(root, "addon/AgentCAD"), target, {
  recursive: true,
  filter: (path) => !path.endsWith("__pycache__"),
});
for (const name of ["README.md", "LICENSE"]) cpSync(join(root, name), join(target, name));

const manifest = join(target, "package.xml");
const date = new Date().toISOString().slice(0, 10);
writeFileSync(
  manifest,
  readFileSync(manifest, "utf8")
    .replace(/<version>.*<\/version>/, `<version>${version}</version>`)
    .replace(/<date>.*<\/date>/, `<date>${date}</date>`)
    .replace(/<!-- scripts.*-->\n/, ""),
);
console.log(`dist/agentcad ${version}`);
