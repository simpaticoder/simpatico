import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { compileMarkdownModule } from "./litmd-modules.js";

const cache = new Map();

/**
 * Compile a named `@module` out of a litmd file and import it as an ES module.
 *
 * Node cannot `import` a `.md?module=<name>` URL directly, so we compile the
 * fence and import the result as a `data:` URL. `node:` builtins still resolve
 * there, so a module written for the reflector works here too — provided it
 * uses no bare specifiers (inject dependencies instead).
 *
 * @param {URL|string} mdUrl  file URL (or path) to the markdown source
 * @param {string} name       the `@module` name to compile
 * @returns {Promise<object>} the imported module namespace
 */
export async function importLitmdModule(mdUrl, name) {
  const url = mdUrl instanceof URL ? mdUrl : pathToFileURL(mdUrl);
  const key = `${url.href}#${name}`;

  if (cache.has(key)) return cache.get(key);

  const markdown = readFileSync(url, "utf8");
  const { code } = compileMarkdownModule(markdown, name, {
    sourcePath: url.href,
    sourceUrl: url.href,
    sourceContent: markdown,
  });

  const module = await import("data:text/javascript," + encodeURIComponent(code));
  cache.set(key, module);
  return module;
}
