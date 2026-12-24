import test from 'node:test';
import assert from 'node:assert/strict';
import { transientToolRefPrefix } from '../../src/core/observation.js';
import { final, setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

const tool = ordinal => ({
  ref:transientToolRefPrefix + ordinal,
  kind:'provider_tool',
  sourceId:'tool-' + ordinal,
  completeness:'complete',
  value:'body-' + ordinal,
});

for (const protectedFirst of [false,true]) {
  test('C36R4 rejects an entire rotation with one protected record, protected first=' + protectedFirst, async () => {
    const fixture = setup({
      async respond(invocation, _index, observe) {
        const first = observe(tool(1));
        const second = observe(tool(2));
        assert.ok(first && second);
        const publication = await invocation.publishFindings({
          findings:[{findingId:'protected-body',subject:'Capture',claim:'Retain accepted evidence',supports:[second]}],
        });
        assert.equal(publication.kind,'committed');
        const payloads = protectedFirst ? [second,first] : [first,second];
        assert.equal(invocation.captureObservation(tool(3),{descriptors:[],payloads}),undefined);
        assert.equal((await invocation.evidenceAccess.fetch(first)).kind,'value');
        assert.equal((await invocation.evidenceAccess.fetch(second)).kind,'value');
        // Rejection does not consume the transient ordinal.
        const accepted = invocation.captureObservation(tool(3),{descriptors:[],payloads:[first]});
        assert.ok(accepted);
        assert.equal((await invocation.evidenceAccess.fetch(first)).kind,'unavailable');
        assert.equal((await invocation.evidenceAccess.fetch(second)).kind,'value');
        assert.equal((await invocation.evidenceAccess.fetch(accepted)).kind,'value');
        return final(invocation);
      },
    });
    try {
      const state = await (await fixture.api.submit(request())).completion;
      assert.deepEqual(fixture.respondErrors,[]);
      assert.equal(state.status,'finished');
    } finally {
      await fixture.api.close();
    }
  });
}

test('C36R4 rejects a sparse rotation without removing earlier candidates', async () => {
  const fixture = setup({
    async respond(invocation, _index, observe) {
      const first = observe(tool(1));
      assert.ok(first);
      assert.equal(invocation.captureObservation(tool(2),{
        descriptors:[first],payloads:Array(1),
      }),undefined);
      assert.equal((await invocation.evidenceAccess.fetch(first)).kind,'value');
      assert.ok(invocation.captureObservation(tool(2),{descriptors:[first],payloads:[]}));
      return final(invocation);
    },
  });
  try {
    const state = await (await fixture.api.submit(request())).completion;
    assert.deepEqual(fixture.respondErrors,[]);
    assert.equal(state.status,'finished');
  } finally {
    await fixture.api.close();
  }
});
