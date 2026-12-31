import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {createOperation, applyEvent} from '../../src/core/operation.js';
import {operationReply, historicalReply} from '../../src/hosts/acp-history.js';
import {runCli} from '../../src/hosts/cli.js';
import {request} from '../fixtures/core.js';

// Exercise the two Host boundaries against the same journalled technical wait.
// The lifecycle fixture independently proves which receipt selects each resource.
const cases = [
  ['controller_recovery_method_unavailable', /previous session is known/, /supports restoration and close/],
  ['controller_recovery_target_unavailable', /address is unavailable/, /independently authorized provider route/],
  ['controller_recovery_conflict', /evidence conflicts/, /independently authorized provider route/],
  ['controller_recovery_route_unavailable', /cannot be restored/, /previous owner is still detaching/],
];

for (const [resource, problem, action] of cases) {
  test('R15 CLI and ACP preserve the technical wait and explain ' + resource, async () => {
    const active = createOperation('operation', request(), 'authority',
      {maxConcurrentInvocations:1, maxInvocations:5}, 0);
    const reason = {code:'CONTROLLER_RESTORE_UNCONFIRMED', profileId:'primary', resource};
    const recorded = applyEvent(active, {operationId:'operation', eventId:'wait', receivedAt:1,
      kind:'operation.waiting', waiting:{kind:'technical', reason}});
    assert.equal(recorded.kind, 'applied');
    const waiting = recorded.state;
    const reply = operationReply(waiting);
    assert.equal(reply.stopReason, 'refusal');
    assert.match(reply.text, problem);
    assert.match(reply.text, action);
    assert.ok(reply.text.includes(resource));
    assert.deepEqual(historicalReply(waiting, active.request.requestId, 'wait')?.reply, reply);

    for (const format of ['text', 'json']) {
      const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough();
      let out = '', err = '';
      stdout.on('data', chunk => {out += chunk;});
      stderr.on('data', chunk => {err += chunk;});
      try {
        const exit = await runCli(['resume', 'operation', 'new input', '--format', format],
          {cwd:process.cwd(), stdin, stdout, stderr}, async () => waiting);
        assert.equal(exit, 1);
        assert.equal(err, '');
        if (format === 'text') {
          assert.ok(out.includes(resource));
          assert.match(out, problem);
          assert.match(out, action);
          assert.doesNotMatch(out, /reasoningLevel=|started.*native session/);
        } else {
          assert.deepEqual(JSON.parse(out).waiting.reason, reason);
        }
      } finally {
        stdin.destroy(); stdout.destroy(); stderr.destroy();
      }
    }
  });
}
