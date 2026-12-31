import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { AtRule, Node, Plugin as PostcssPlugin, Rule } from "postcss";
import { defineConfig, type Plugin } from "vite";
import { thirdPartyNotices } from "./vite.notices.ts";

/**
 * The demo as a package (`src/embed.tsx`, published from `embed/`): one ES
 * module with React, the fake backend and the stylesheet in it, for another
 * page to import and mount into a box. `pnpm build:embed`.
 */

const BOX = ".kp-demo"; // BOX_CLASS in src/lib/frame.ts, whose themeSelector follows these prefixes

/**
 * Scopes every rule to the box, so the demo's stylesheet styles nothing on the
 * page around it, and outranks the page's own where both style the same element:
 * - `:root`, `:host`, `html` and `body` become the box itself;
 * - cascade layers are unwrapped, as unlayered rules on the page would beat any
 *   layered one of ours; what the layer order did, specificity does instead:
 *   theme, base and component rules take `.kp-demo`, utilities (and what was
 *   unlayered, which beat them) `.kp-demo:not(#kp)`, so they still win.
 */
function scopeToBox(): PostcssPlugin {
  const strong = `${BOX}:not(#kp)`;
  const ancestors = function* (node: Node) {
    for (let n = node.parent; n; n = n.parent) yield n as Node;
  };
  const isAt = (n: Node, name: RegExp): n is AtRule => n.type === "atrule" && name.test((n as AtRule).name);
  const layerOf = (rule: Rule) => {
    for (const n of ancestors(rule)) if (isAt(n, /^layer$/)) return n.params.trim();
    return undefined;
  };
  const inKeyframes = (rule: Rule) => [...ancestors(rule)].some((n) => isAt(n, /keyframes$/));
  const nested = (rule: Rule) => [...ancestors(rule)].some((n) => n.type === "rule");
  const scope = (selector: string, prefix: string) => {
    const s = selector.trim();
    const root = /^(:root|:host|html|body)(?=$|[\s.:[>~+])/.exec(s);
    if (root) return prefix + s.slice(root[0].length);
    return `${prefix} ${s}`;
  };
  return {
    postcssPlugin: "kp-scope-to-box",
    Once(css) {
      css.walkRules((rule) => {
        if (inKeyframes(rule) || nested(rule)) return;
        const layer = layerOf(rule);
        const prefix = layer === undefined || layer === "utilities" ? strong : BOX;
        rule.selectors = [...new Set(rule.selectors.map((s) => scope(s, prefix)))];
      });
      css.walkAtRules("layer", (at) => {
        if (at.nodes) at.replaceWith(at.nodes);
        else at.remove(); // the order statement: `@layer theme, base, …;`
      });
    },
  };
}

/**
 * First in the stylesheet: every element in the box starts from the browser's
 * defaults, whatever the page styles it with (its headings' colour, its links'
 * underline), since an element's own rule beats what it inherits from ours.
 * Ours all come after, at this specificity or more. Not SVG and media, whose
 * size and fill are attributes that reverting would drop. Not CodeMirror's
 * editor either: its themes are one-class rules (`.ͼo`, a token's `.ͼq`) in a
 * <style> it puts first in <head>, so this reset, as specific and later, would
 * revert them: no background, no highlighting.
 */
const RESET = `${BOX} :where(:not(svg, svg *, img, video, canvas, iframe, .cm-editor, .cm-editor *)){all:revert}`;

/** Moves the built stylesheet into the module, where `mount` adds it to the page: one file to import. */
function cssIntoModule(): Plugin {
  return {
    name: "kp-css-into-module",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      let css = RESET;
      for (const [name, file] of Object.entries(bundle)) {
        if (file.type === "asset" && name.endsWith(".css")) {
          css += String(file.source);
          delete bundle[name];
        }
      }
      for (const file of Object.values(bundle)) {
        if (file.type !== "chunk" || !file.code.includes("__KP_DEMO_CSS__")) continue;
        file.code = file.code.replaceAll("__KP_DEMO_CSS__", JSON.stringify(css));
      }
    },
  };
}

export default defineConfig({
  // The notices of what it bundles, as text: the package ships them beside LICENSE.
  plugins: [react(), tailwindcss(), cssIntoModule(), thirdPartyNotices({ text: "THIRD_PARTY_NOTICES" })],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
  // A library leaves process.env to its consumer; this one ships a production React inside.
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  css: { postcss: { plugins: [scopeToBox()] } },
  build: {
    outDir: "embed/dist",
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: { entry: "src/embed.tsx", formats: ["es"], fileName: () => "index.js" },
    // Minified whatever the format, and in one file: nothing for the importing page's bundler to resolve.
    minify: true,
    rolldownOptions: { output: { codeSplitting: false, minify: true } },
  },
});
