import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin } from "vite";

/**
 * Third-party notices for what a build bundles: every npm package a chunk
 * holds a module of, or an asset (a font) comes from, with its license and
 * notice files as written, read from node_modules. The license of each must
 * travel with the build: `backend/notices` merges this list with the Go
 * modules' into what the binary carries, and the demo package ships its text.
 */

/** A package's license and notice files, as `backend/notices` reads them. */
export interface NoticePackage {
  name: string;
  version: string;
  ecosystem: "npm";
  license: string;
  files: { name: string; text: string }[];
}

/** The files a package's license and notices are in, at its root. */
export const NOTICE_FILE = /^(licen[cs]e|copying|notice|patents|unlicense)([-._].*)?$/i;

/** The root of the package a bundled file is in: past its last node_modules. */
function packageRoot(id: string): string | undefined {
  const file = id.split("?")[0].replaceAll("\\", "/");
  const at = file.lastIndexOf("/node_modules/");
  if (at < 0) return undefined;
  // The last node_modules segment: pnpm's .pnpm/<pkg>@<version>/node_modules/<name>.
  const dir = file.slice(0, at + "/node_modules/".length);
  const name = /^(?:@[^/]+\/)?[^/]+/.exec(file.slice(dir.length))?.[0];
  return name ? dir + name : undefined;
}

/** Rolldown's and Vite's own helpers, which they add to a bundle under a virtual ID. */
function helperRoot(id: string, root: string): string | undefined {
  if (!id.startsWith("\0")) return undefined;
  const require = createRequire(path.join(root, "package.json"));
  const of = (pkg: string, from = require) => path.dirname(from.resolve(`${pkg}/package.json`));
  try {
    if (/^\0vite\//.test(id)) return of("vite");
    if (/^\0rolldown\//.test(id)) return of("rolldown", createRequire(path.join(of("vite"), "package.json")));
  } catch {
    // Not installed where expected: nothing of it to name.
  }
  return undefined;
}

function licenseOf(pkg: { license?: unknown; licenses?: unknown }): string {
  if (typeof pkg.license === "string") return pkg.license;
  if (pkg.license && typeof pkg.license === "object" && "type" in pkg.license) return String(pkg.license.type);
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map((l: { type?: string }) => l.type ?? "").filter(Boolean).join(" OR ");
  return "";
}

function authorOf(pkg: { author?: unknown }): string {
  const a = pkg.author;
  if (typeof a === "string") return a.replace(/\s*[<(].*$/, "");
  if (a && typeof a === "object" && "name" in a) return String(a.name);
  return "";
}

/**
 * MIT's text, for a package that says MIT but ships no license file: the
 * license asks for its notice in every copy, so it is written from the
 * package's author.
 */
const mitText = (holder: string) => `MIT License

Copyright (c) ${holder || "the authors"}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

function readPackage(root: string): NoticePackage {
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const license = licenseOf(pkg);
  const files = readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isFile() && NOTICE_FILE.test(e.name))
    .map((e) => ({ name: e.name, text: readFileSync(path.join(root, e.name), "utf8") }))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (files.length === 0 && license === "MIT") files.push({ name: "LICENSE (MIT, per package.json)", text: mitText(authorOf(pkg)) });
  return { name: pkg.name, version: pkg.version, ecosystem: "npm", license, files };
}

/**
 * The packages a stylesheet of the app's own imports by name (`@import
 * "tailwindcss"`): Tailwind inlines them, so no chunk or asset names them.
 */
function cssImports(code: string, root: string): string[] {
  const roots: string[] = [];
  for (const m of code.matchAll(/@(?:import|plugin)\s+(?:url\()?["']([^"'./][^"']*)["']/g)) {
    const name = /^(?:@[^/]+\/)?[^/]+/.exec(m[1])?.[0];
    if (!name) continue;
    const dir = path.join(root, "node_modules", name);
    if (existsSync(path.join(dir, "package.json"))) roots.push(realpathSync(dir));
  }
  return roots;
}

/**
 * The licenses a bundled package may be under: backend/notices/gen's
 * `allowed`, which says why (permissive, so they sit with Apache-2.0 and ee/'s
 * proprietary license alike; OFL-1.1 for fonts). Keep the two in step.
 */
export const ALLOWED = new Set(["0BSD", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "BSL-1.0", "CC0-1.0", "ISC", "MIT", "MIT-0", "OFL-1.1", "Unlicense", "Zlib"]);

/**
 * Whether a package.json's SPDX expression lets the package ship: `OR` takes
 * either side, `AND` needs both; an exception (`WITH`) or anything else
 * (`SEE LICENSE IN …`) needs a review first.
 */
export function allowedLicense(expr: string): boolean {
  const tokens = expr.match(/\(|\)|[^\s()]+/g) ?? [];
  let i = 0;
  const term = (): boolean => {
    const t = tokens[i++];
    if (t === "(") {
      const v = either();
      return tokens[i++] === ")" && v;
    }
    if (tokens[i] === "WITH") {
      i += 2;
      return false;
    }
    return t !== undefined && ALLOWED.has(t);
  };
  const both = (): boolean => {
    let v = term();
    while (tokens[i] === "AND") {
      i++;
      const r = term();
      v = v && r;
    }
    return v;
  };
  const either = (): boolean => {
    let v = both();
    while (tokens[i] === "OR") {
      i++;
      const r = both();
      v = v || r;
    }
    return v;
  };
  return tokens.length > 0 && either() && i === tokens.length;
}

/** The packages a bundle holds, by name and version, sorted. */
export function bundledPackages(ids: Iterable<string>, root: string, extraRoots: Iterable<string> = []): NoticePackage[] {
  const roots = new Set<string>(extraRoots);
  for (const id of ids) {
    const r = packageRoot(id) ?? helperRoot(id, root);
    if (r) roots.add(r);
  }
  const byKey = new Map<string, NoticePackage>();
  for (const r of roots) {
    const p = readPackage(r);
    byKey.set(`${p.name}@${p.version}`, p);
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** The list as text: each package, its license, then its files as written. */
export function noticesText(packages: NoticePackage[]): string {
  const rule = "=".repeat(80);
  const parts = packages.map((p) => {
    const head = `${rule}\n${p.name} ${p.version}${p.license ? ` (${p.license})` : ""}\n${rule}`;
    const files = p.files.length ? p.files.map((f) => `--- ${f.name}\n\n${f.text.trimEnd()}`).join("\n\n") : `It ships no license file; its package.json says ${p.license}.`;
    return `${head}\n\n${files}`;
  });
  return `Kubernetic includes the following third-party packages, each under its own\nlicense. Their copyright notices and license texts follow, as each ships them.\n\n${parts.join("\n\n")}\n`;
}

/**
 * Emits the notices of what the build bundles: `json` the list, which
 * `backend/notices` reads; `text` the same as text, for a package that ships
 * it beside the code. A package whose package.json names no license, or one
 * not ALLOWED, fails the build until it is reviewed.
 */
export function thirdPartyNotices(out: { json?: string; text?: string }): Plugin {
  let root = process.cwd();
  const fromCss = new Set<string>();
  return {
    name: "kp-third-party-notices",
    apply: "build",
    configResolved(config) {
      root = config.root;
    },
    buildStart() {
      fromCss.clear();
    },
    // As written, from the file: Tailwind's plugin has inlined the imports by now.
    transform(_, id) {
      const file = id.split("?")[0];
      if (file.endsWith(".css") && !file.includes("/node_modules/") && existsSync(file)) for (const r of cssImports(readFileSync(file, "utf8"), root)) fromCss.add(r);
      return null;
    },
    generateBundle(_, bundle) {
      const ids: string[] = [];
      for (const file of Object.values(bundle)) {
        if (file.type === "chunk") ids.push(...file.moduleIds);
        else ids.push(...(file.originalFileNames ?? []));
      }
      const packages = bundledPackages(ids, root, fromCss);
      const refused = packages.filter((p) => !allowedLicense(p.license));
      if (refused.length)
        this.error(`not under a license Kubernetic may ship (ALLOWED in vite.notices.ts): ${refused.map((p) => `${p.name}@${p.version} (${p.license || "none named"})`).join(", ")}`);
      if (out.json) this.emitFile({ type: "asset", fileName: out.json, source: JSON.stringify(packages) });
      if (out.text) this.emitFile({ type: "asset", fileName: out.text, source: noticesText(packages) });
    },
  };
}
