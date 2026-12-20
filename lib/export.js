#!/usr/bin/env node
/**
 * Statically export a litmd `@module` as a standalone file.
 *
 * The dynamic path serves `page.md?module=name` on demand. This is the static
 * counterpart: read the markdown, compile the named resource, and write it to
 * a real file, so a litmd library can be published (npm, a `<script>`, a
 * stylesheet) without a running server.
 *
 *   node lib/export.js lab/rng.md rng > dist/rng.js
 *   node lib/export.js lab/rng.md rng dist/rng.js
 *   node lib/export.js --list lab/rng.md
 *
 * The `.md` is the source of truth; the exported file is an artifact.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, relative } from 'node:path';

import { extractModules, compileMarkdownModule } from './litmd-modules.js';

export function exportModule(filePath, name, { documentRoot = '' } = {}) {
  const markdown = readFileSync(filePath, 'utf8');
  const sourceUrl = `/__litmd__/${relative(documentRoot, filePath).split('\\').join('/')}`;
  const resource = compileMarkdownModule(markdown, name, {
    sourcePath: filePath,
    sourceUrl,
    sourceContent: markdown,
  });
  return resource;
}

function main(argv) {
  const [first, ...rest] = argv.slice(2);

  if (!first || first === '-h' || first === '--help') {
    process.stderr.write(
      'usage: export.js <file.md> <module> [outfile]\n' +
        '       export.js --list <file.md>\n',
    );
    process.exit(first ? 0 : 1);
  }

  if (first === '--list') {
    const modules = extractModules(readFileSync(rest[0], 'utf8'));
    for (const [name, m] of modules) process.stdout.write(`${name}\t${m.type}\n`);
    return;
  }

  const [name, outfile] = rest;
  if (!name) {
    process.stderr.write('export.js: missing <module> name\n');
    process.exit(1);
  }

  const { code } = exportModule(first, name);
  if (outfile) {
    writeFileSync(outfile, code);
    process.stderr.write(`wrote ${outfile} (litmd ${basename(first)} @module ${name})\n`);
  } else {
    process.stdout.write(code);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv);
