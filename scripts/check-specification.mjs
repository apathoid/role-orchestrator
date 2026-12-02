import assert from 'node:assert/strict';
import { readdir, readFile, access } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDocumentLinks } from './check-document-links.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
await access(resolve(root, 'development')).then(() => { throw new Error('Legacy development/ must not exist'); }, error => { if (error.code !== 'ENOENT') throw error; });
const read = async path => readFile(resolve(root, path), 'utf8');
const pkg = JSON.parse(await read('package.json'));
const lock = JSON.parse(await read('package-lock.json'));
assert.equal(pkg.name, 'role-orchestrator');
assert.equal(pkg.type, 'module');
assert.equal(pkg.engines.node, '^24.0.0');
assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies);
assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies);
assert.ok(Object.values(pkg.bin).every(path => !path.startsWith('development/')));

async function markdownFiles(directory) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (['node_modules', 'runs', 'fixtures', 'experiments'].includes(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) result.push(...await markdownFiles(path));
    else if (entry.name.endsWith('.md')) result.push(path);
  }
  return result;
}
const paths = [
  resolve(root, 'README.md'), resolve(root, 'AGENTS.md'),
  resolve(root, 'CHANGELOG.md'), resolve(root, 'CONTRIBUTING.md'),
  resolve(root, 'tests/ACCEPTANCE_MATRIX.md'),
  ...await markdownFiles(resolve(root, 'docs')),
  ...await markdownFiles(resolve(root, '.agents')),
  resolve(root, 'scripts/README.md'),
];
let linkCount = 0;
for (const path of paths) {
  const body = await readFile(path, 'utf8');
  assert.equal((body.match(/^\x60\x60\x60/gm) ?? []).length % 2, 0, 'Unclosed fence: ' + path);
  for (const match of body.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const target = match[1].split('#')[0];
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    const actual = resolve(dirname(path), target);
    await access(actual).catch(() => { throw new Error('Broken link: ' + relative(root,path) + ' -> ' + target); });
    linkCount++;
  }
  for (const match of body.matchAll(/\x60\x60\x60json\n([\s\S]*?)\n\x60\x60\x60/g)) JSON.parse(match[1]);
}
const activeLinks = await checkDocumentLinks(root, [
  ...pkg.files.filter(path => path.endsWith('.md')),
  'AGENTS.md', 'CONTRIBUTING.md', '.agents/REASONING.md',
  'docs/roadmap/README.md', 'docs/roadmap/STATUS.md',
  'docs/roadmap/IMPLEMENTATION_PLAN.md', 'docs/roadmap/NATIVE_ACCEPTANCE.md',
  'docs/roadmap/HISTORY.md', 'scripts/README.md',
]);
console.log('PASS active documentation: ' + activeLinks + ' local links and anchors');
const cluster = await read('docs/roadmap/C12_ACCEPTANCE_DELIVERY.md');
const subtasks = [...cluster.matchAll(/^### C12\.0\.(\d+) —/gm)].map(x => Number(x[1]));
const stages = [...cluster.matchAll(/^## C12\.(\d+) —/gm)].map(x => Number(x[1]));
assert.deepEqual(subtasks, [1,2,3,4,5,6,7,8], 'C12.0 substeps are contiguous');
assert.deepEqual(stages, [1,2,3,4,5,6,7,8,9], 'C12 stages are contiguous');
const matrix = await read('tests/ACCEPTANCE_MATRIX.md');
const product = await read('docs/PRODUCT.md');
const requirements = [...product.matchAll(/^\| (R\d+) \|/gm)].map(m => m[1]);
assert.deepEqual(requirements, Array.from({length: 33}, (_, i) => 'R' + String(i + 1).padStart(2, '0')), 'R01-R33 must be present and contiguous');
for (const id of requirements) {
  assert.ok(new RegExp('\\b' + id + '\\b').test(matrix), 'Unmapped requirement: ' + id);
  assert.ok(new RegExp('^\\| ' + id + ' \\| A\\d+', 'm').test(matrix), 'Missing R->A traceability row: ' + id);
}
const scenarios = [...matrix.matchAll(/^\| (A\d+) \|/gm)].map(m => m[1]);
assert.deepEqual(scenarios, Array.from({length: 179}, (_, i) => 'A' + String(i + 1).padStart(2, '0')), 'A01-A179 must be present and contiguous');
assert.equal(scenarios.length, new Set(scenarios).size, 'Duplicate acceptance identifiers');
const migration = [...matrix.matchAll(/^\| (M\d+) \|/gm)].map(m => m[1]);
assert.deepEqual(migration, ['M01','M02','M03','M04']);
for (const suite of ['foundation','core','contracts','integration','acceptance']) {
  const tests = (await readdir(resolve(root,'tests',suite))).filter(x=>/\.test\.(?:js|mjs)$/.test(x));
  assert.ok(tests.length > 0, 'Missing mandatory suite ' + suite);
}
// The root aggregate is a sequential composition of the same suite commands.
// CI executes those commands independently; adding an aggregate suite must also
// update regression.yml. Keep this check about engineering coverage, not runtime.
const aggregateSuites = pkg.scripts.test.split(' && ').map(command => {
  const match = /^npm run (test:[a-z-]+)$/.exec(command);
  assert.ok(match, 'Review CI equivalence for aggregate command: ' + command);
  return match[1];
});
const regressionWorkflow = await read('.github/workflows/regression.yml');
const ciSuites = [...regressionWorkflow.matchAll(/--command npm run (test:[a-z-]+)\b/g)].map(match => match[1]);
assert.deepEqual([...ciSuites].sort(), [...aggregateSuites].sort(), 'Root test and CI suite coverage differ');
console.log(JSON.stringify({markdownFiles:paths.length,localLinks:linkCount,
  requirements:requirements.length,acceptanceScenarios:scenarios.length,migrationCriteria:migration.length,
  runtimeTests:'NOT RUN: specification validation only'},null,2));
