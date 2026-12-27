// Collects the license texts of the npm packages that end up in a bundle.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** The MIT terms, for MIT packages that are published without their license file. */
const MIT_TERMS = readFileSync(join(import.meta.dirname, "../LICENSE"), "utf8").replace(/^[\s\S]*?(?=Permission is)/, "").trim();

/** Copyright line of such a package. Pi's is from the LICENSE in its repository. */
function copyright(manifest) {
  if (manifest.name.startsWith("@earendil-works/")) return "Copyright (c) 2026 Earendil Inc.";
  const author = typeof manifest.author === "string" ? manifest.author : manifest.author?.name;
  return author ? `Copyright (c) ${author}` : `Copyright (c) the authors of ${manifest.name}`;
}

/** The package folder a module file belongs to, or undefined for our own files. */
function packageDir(file) {
  const match = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(resolve(file));
  return match?.[1];
}

/** @param {Iterable<string>} files paths of the bundled modules */
export function licenseText(files) {
  const dirs = new Set([...files].map(packageDir).filter(Boolean));
  const entries = new Map();
  for (const dir of dirs) {
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const texts = readdirSync(dir)
      .filter((name) => /^(licen[cs]e|notice|copying)/i.test(name) && !/\.(js|ts|json)$/.test(name))
      .sort()
      .map((name) => join(dir, name))
      .filter((path) => existsSync(path))
      .map((path) => readFileSync(path, "utf8").trim());
    if (texts.length === 0) {
      if (manifest.license !== "MIT") throw new Error(`${manifest.name} has no license file`);
      texts.push(`${copyright(manifest)}\n\n${MIT_TERMS}`);
    }
    const title = `${manifest.name} ${manifest.version} (${manifest.license ?? "license not stated"})`;
    entries.set(title, texts.join("\n\n"));
  }
  const line = "=".repeat(80);
  return [...entries]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([title, body]) => `${line}\n${title}\n${line}\n\n${body}\n`)
    .join("\n");
}
