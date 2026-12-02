import assert from 'node:assert/strict';
import { parse } from 'yaml';

export const mandatoryRegressionSuites = Object.freeze(['foundation','core','contracts','integration','acceptance']);

const direct = /^nix develop --no-update-lock-file --command npm run (test:[a-z-]+)$/;

// Deliberately recognize only the actual unconditional shell forms used here:
// one direct command, or the integration logging wrapper with its original
// exit propagation. A different shell control flow needs explicit review;
// this is not a shell interpreter or proof that Actions executed a job.
const integrationWrapper = "set +e\nnix develop --no-update-lock-file --command npm run <suite> > \"$RUNNER_TEMP/orchestrator-integration.log\" 2>&1\nstatus=$?\nset -e\nif [ \"$status\" -ne 0 ]; then\n  echo \"Integration regressions failed with exit code $status; exact test failures follow:\"\n  grep -E '✖|test at tests/|AssertionError|TypeError|SyntaxError|error TS|assert\\.|at (file:|TestContext)' \"$RUNNER_TEMP/orchestrator-integration.log\" | head -n 160 | cut -c 1-500 || true\n  echo \"Final integration summary:\"\n  tail -n 55 \"$RUNNER_TEMP/orchestrator-integration.log\" | cut -c 1-500\n  exit \"$status\"\nfi\ntail -n 20 \"$RUNNER_TEMP/orchestrator-integration.log\"";

function suiteOf(run) {
  if (typeof run !== 'string') return undefined;
  const command = run.trim();
  const match = direct.exec(command);
  if (match) return match[1];
  const wrapped = /^nix develop --no-update-lock-file --command npm run (test:[a-z-]+) > "\$RUNNER_TEMP\/orchestrator-integration\.log" 2>&1$/m.exec(command);
  if (wrapped && command.replace(wrapped[1], '<suite>') === integrationWrapper) return wrapped[1];
  return undefined;
}

export function checkRegressionSuites(aggregate, workflowText) {
  const local = aggregate.split(' && ').map(command => {
    const match = /^npm run (test:[a-z-]+)$/.exec(command);
    assert.ok(match, 'Review CI equivalence for aggregate command: ' + command);
    return match[1];
  });
  assert.equal(new Set(local).size, local.length, 'Duplicate suite in local aggregate');
  const workflow = parse(workflowText);
  assert.ok(workflow?.jobs && typeof workflow.jobs === 'object', 'Missing regression jobs');
  const ci = [];
  for (const [name, job] of Object.entries(workflow.jobs)) {
    assert.ok(Array.isArray(job.steps), 'Review unsupported regression job: ' + name);
    for (const step of job.steps) {
      const suite = suiteOf(step.run);
      if (!suite) {
        assert.ok(typeof step.run !== 'string' || !/\bnpm\s+run\s+test:/.test(step.run),
          'Review unsupported regression command in ' + name + ': ' + (step.name ?? 'unnamed step'));
        continue;
      }
      // These conditions can skip, mask or multiply the declared mandatory
      // suite. No expression evaluation: fail explicitly on an unreviewed form.
      assert.ok(job.if === undefined && job.needs === undefined && job.strategy === undefined &&
        (job['continue-on-error'] === undefined || job['continue-on-error'] === false) &&
        step.if === undefined && (step['continue-on-error'] === undefined || step['continue-on-error'] === false),
        'Review conditional or nonmandatory suite: ' + name + '/' + suite);
      for (const runDefaults of [workflow.defaults?.run, job.defaults?.run, step]) {
        assert.ok(runDefaults?.shell === undefined && runDefaults?.['working-directory'] === undefined,
          'Review changed shell or cwd for suite: ' + name + '/' + suite);
      }
      ci.push(suite);
    }
  }
  assert.equal(new Set(ci).size, ci.length, 'Duplicate suite in regression CI');
  assert.deepEqual(ci.sort(), local.sort(), 'Root test and CI suite coverage differ');
  for (const suite of mandatoryRegressionSuites) {
    assert.ok(ci.includes('test:' + suite), 'Missing mandatory regression suite: ' + suite);
  }
  return ci;
}
