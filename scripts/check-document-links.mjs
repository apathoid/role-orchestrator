import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Validate repository-local Markdown links, not network availability or prose.
function outsideFences(body) {
  let fence = null;
  return body.split('\n').filter(line => {
    const marker = /^\s*(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      return false;
    }
    return !fence;
  });
}
function anchors(body) {
  const result = new Set(), usedHeadings = new Set(), counts = new Map();
  for (const line of outsideFences(body)) {
    for (const match of line.matchAll(/<a\s+(?:name|id)="([^"]+)"\s*><\/a>/g)) result.add(match[1]);
    const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)?.[1];
    if (!heading) continue;
    const slug = heading.toLowerCase().replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').replace(/ /g, '-');
    let count = counts.get(slug) ?? 0;
    let unique = count ? slug + '-' + count : slug;
    while (usedHeadings.has(unique)) unique = slug + '-' + (++count);
    usedHeadings.add(unique);
    result.add(unique);
    counts.set(slug, count + 1);
  }
  return result;
}
// Ignore Markdown-looking examples in inline code. Keep code span contents
// out of link matching, while allowing a code span in an actual link label.
function withoutInlineCode(line) {
  return line.replace(/(?<!\x60)(\x60+)(?!\x60)([^\n]*?)(?<!\x60)\1(?!\x60)/g, span => ' '.repeat(span.length));
}
export async function checkDocumentLinks(root, paths) {
  const cache = new Map();
  let links = 0;
  for (const path of paths) {
    for (const line of outsideFences(await readFile(resolve(root, path), 'utf8'))) {
      for (const match of withoutInlineCode(line).matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
        const hash = match[1].indexOf('#');
        const target = hash === -1 ? match[1] : match[1].slice(0, hash);
        const fragment = hash === -1 ? undefined : match[1].slice(hash + 1);
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
        const actual = target ? resolve(root, dirname(path), decodeURIComponent(target)) : resolve(root, path);
        const inside = relative(root, actual);
        assert.ok(!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep), 'Link escapes root: ' + path + ' -> ' + match[1]);
        const info = await stat(actual).catch(() => { throw new Error('Broken link: ' + path + ' -> ' + match[1]); });
        if (fragment && info.isFile() && actual.endsWith('.md')) {
          if (!cache.has(actual)) cache.set(actual, anchors(await readFile(actual, 'utf8')));
          assert.ok(cache.get(actual).has(decodeURIComponent(fragment)), 'Broken anchor: ' + path + ' -> ' + match[1]);
        }
        links++;
      }
    }
  }
  return links;
}
export async function checkInstalledDocuments(root) {
  const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
  const paths = pkg.files.filter(path => path.endsWith('.md'));
  const links = await checkDocumentLinks(root, paths);
  console.log('PASS installed documentation: ' + paths.length + ' files, ' + links + ' local links');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.ok(process.argv[2], 'Expected installed package root');
  await checkInstalledDocuments(resolve(process.argv[2]));
}
