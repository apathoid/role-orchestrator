import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDocumentLinks, checkInstalledDocuments } from '../../scripts/check-document-links.mjs';

async function fixture(fn) {
  const root = await mkdtemp(join(tmpdir(), 'ro-c29-links-'));
  try {
    await mkdir(join(root, 'docs'));
    await writeFile(join(root, 'docs', 'guide.md'), [
      '# Current heading!', '<a name="старый-раздел"></a>', '## Repeat',
      '## Repeat-1', '## Repeat', '## Repeat', '## \x60API\x60 and **settings**',
    ].join('\n'));
    await writeFile(join(root, 'docs', 'space name.md'), '# Unicode Я');
    const write = body => writeFile(join(root, 'README.md'), body);
    await fn(root, write);
  } finally { await rm(root, {recursive:true, force:true}); }
}
test('C29-R: actual Markdown subset resolves local, same-document, legacy, encoded and colliding heading links', () => fixture(async (root, write) => {
  await write([
    '# Local heading', '[file](docs/guide.md)', '[heading](docs/guide.md#current-heading)',
    '[same](#local-heading)', '[legacy](docs/guide.md#старый-раздел)',
    '[encoded](docs/space%20name.md#unicode-%D1%8F)',
    '[first](docs/guide.md#repeat)', '[explicit suffix](docs/guide.md#repeat-1)',
    '[duplicate](docs/guide.md#repeat-2)', '[next duplicate](docs/guide.md#repeat-3)',
    '[\x60API\x60](docs/guide.md#api-and-settings)',
    '[external](https://example.invalid/no-file)',
    '\x60[example](absent.md)\x60', '\x60\x60[example](absent.md) with a \x60 tick\x60\x60', '\x60\x60\x60md', '[example](absent.md)', '\x60\x60\x60',
  ].join('\n'));
  assert.equal(await checkDocumentLinks(root, ['README.md']), 10);
}));
test('C29-R: broken local files, fragments, encoded paths and root escapes are refused', () => fixture(async (root, write) => {
  for (const [href, reason] of [
    ['absent.md', /Broken link/], ['docs/guide.md#absent', /Broken anchor/],
    ['docs/guide.md#repeat#absent', /Broken anchor/],
    ['docs/guide.md#repeat-4', /Broken anchor/], ['../outside.md', /Link escapes root/],
    ['%2e%2e/outside.md', /Link escapes root/], ['docs/%ZZ.md', URIError],
  ]) {
    await write('[bad](' + href + ')');
    await assert.rejects(checkDocumentLinks(root, ['README.md']), reason);
  }
}));
test('C29-R: installed package cannot silently link to missing repository-only docs', () => fixture(async (root, write) => {
  await write('[guide](docs/guide.md)');
  await writeFile(join(root, 'package.json'), JSON.stringify({files:['README.md','docs/guide.md']}));
  await checkInstalledDocuments(root);
  await writeFile(join(root, 'docs', 'guide.md'), '[history](roadmap/STATUS.md)');
  await assert.rejects(checkInstalledDocuments(root), /Broken link/);
}));
