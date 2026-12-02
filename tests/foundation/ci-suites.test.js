import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { parse, stringify } from 'yaml';
import { checkRegressionSuites } from '../../scripts/check-ci-suites.mjs';

const workflow = await readFile(new URL('../../.github/workflows/regression.yml', import.meta.url), 'utf8');
const { scripts } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
const command = 'nix develop --no-update-lock-file --command npm run test:contracts';
const mutate = change => {
  const document = parse(workflow);
  const job = document.jobs['provider-contracts'];
  const step = job.steps.find(item => item.run === command);
  assert.ok(step);
  change(job, step);
  return stringify(document);
};
test('C29-R: actual regression workflow declares every local suite exactly once', () => {
  assert.deepEqual(checkRegressionSuites(scripts.test, workflow),
    scripts.test.split(' && ').map(x => x.slice('npm run '.length)).sort());
});
test('C29-R: comment-only command reproduced the old false PASS but is rejected', () => {
  const changed = workflow.replace('run: ' + command, "run: echo 'test intentionally not executed' # --command npm run test:contracts");
  assert.notEqual(changed, workflow);
  const old = text => [...text.matchAll(/--command npm run (test:[a-z-]+)\b/g)].map(x => x[1]).sort();
  assert.deepEqual(old(changed), old(workflow));
  assert.throws(() => checkRegressionSuites(scripts.test, changed), /coverage differ/);
});
test('C29-R: absent suite, name-only and shell-comment-only are rejected', () => {
  for (const change of [
    (job, step) => job.steps.splice(job.steps.indexOf(step), 1),
    (job, step) => { step.name = command; step.run = 'echo skipped'; },
    (job, step) => { step.run = '# ' + command + '\necho skipped'; },
    (job, step) => { step.run = "cat <<'EOF'\n" + command + '\nEOF'; },
    (job, step) => { step.run = 'exit 0\n' + command; },
  ]) assert.throws(() => checkRegressionSuites(scripts.test, mutate(change)), /coverage differ|unsupported regression command/);
});
test('C29-R: duplicate suites and drift in either direction are rejected', () => {
  assert.throws(() => checkRegressionSuites(scripts.test, mutate((job, step) => job.steps.push({...step}))), /Duplicate suite/);
  assert.throws(() => checkRegressionSuites(scripts.test + ' && npm run test:new', workflow), /coverage differ/);
  assert.throws(() => checkRegressionSuites(scripts.test.replace(' && npm run test:contracts', ''), workflow), /coverage differ/);
  assert.throws(() => checkRegressionSuites(scripts.test + ' && npm run test:contracts', workflow), /Duplicate suite/);
});
test('C29-R: skipped, masked or multiplied mandatory suites and changed shell wrapper require review', () => {
  for (const change of [
    job => { job.if = false; }, job => { job.needs = 'other'; },
    job => { job['continue-on-error'] = true; }, job => { job.strategy = {matrix: {n: [1,2]}}; },
    (job, step) => { step.if = false; }, (job, step) => { step['continue-on-error'] = true; },
    (job, step) => { step.shell = 'echo {0}'; },
  ]) assert.throws(() => checkRegressionSuites(scripts.test, mutate(change)), /Review/);
  assert.throws(() => checkRegressionSuites(scripts.test, workflow.replace('exit "$status"', 'exit 0')), /unsupported regression command/);
});

test('C29-R2: matching aggregate and CI cannot both omit a mandatory suite', () => {
  for (const [suite, jobName] of [['contracts','provider-contracts'], ['core','foundation-core']]) {
    const local = scripts.test.split(' && ').filter(item => item !== 'npm run test:' + suite).join(' && ');
    const document = parse(workflow);
    const steps = document.jobs[jobName].steps;
    const index = steps.findIndex(step => step.run === 'nix develop --no-update-lock-file --command npm run test:' + suite);
    assert.ok(index >= 0);
    steps.splice(index, 1);
    const changed = stringify(document);
    assert.notEqual(local, scripts.test);
    assert.throws(() => checkRegressionSuites(local, changed),
      new RegExp('Missing mandatory regression suite: ' + suite));
  }
});
test('C29-R2: a matching additional suite is allowed; unilateral addition is rejected', () => {
  const local = scripts.test + ' && npm run test:new';
  const changed = mutate(job => job.steps.push({
    name: 'Additional regression',
    run: 'nix develop --no-update-lock-file --command npm run test:new',
  }));
  assert.deepEqual(checkRegressionSuites(local, changed),
    local.split(' && ').map(item => item.slice('npm run '.length)).sort());
  assert.throws(() => checkRegressionSuites(scripts.test, changed), /coverage differ/);
  assert.throws(() => checkRegressionSuites(local, workflow), /coverage differ/);
});
