import {appendFile, readFile} from 'node:fs/promises';
import {Readable, Writable} from 'node:stream';
import {agent, methods, ndJsonStream, RequestError} from '@agentclientprotocol/sdk';

const [trace, capability, failure = '', detail = ''] = process.argv.slice(2);
const {agent: native, client: host} = methods;
const record = (method, fields = {}) => appendFile(trace, JSON.stringify({method, ...fields}) + '\n');
const readTrace = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
const choices = ['first', 'second'].map(value => ({name: value, value}));
const config = currentValue => ({
  configOptions: [{id:'model', name:'Model', type:'select', category:'model', currentValue, options:choices}],
});
const codes = {deny: -32000, internal: -32603, cancel: -32800};
let sessionId;
let model = 'first';

async function fail(phase) {
  const [where, reason] = failure.split('-');
  if (where !== phase) return;
  if (reason === 'stop') return new Promise(() => {});
  if (detail === 'verbose') {
    await new Promise((resolve, reject) => {
      process.stderr.write('fixture setup stderr\n', error => error ? reject(error) : resolve());
    });
  }
  throw new RequestError(codes[reason], detail === 'verbose' ? 'z'.repeat(50_000) : 'fixture RPC error');
}

async function restore(method, id) {
  await record(method, {sessionId:id});
  if (failure === 'busy') throw new RequestError(-32145, 'session busy', {sessionId:id});
  if (failure === 'unavailable') throw RequestError.methodNotFound(native.session[method]);
  sessionId = id;
  if (failure.startsWith('new-')) return {configOptions:[{...config(model).configOptions[0], options:choices.slice(0, 1)}]};
  return config(model);
}

agent()
  .onRequest(native.initialize, async () => {
    await record('initialize');
    await fail('init');
    return {protocolVersion:1, agentCapabilities:{
      loadSession:capability === 'load',
      sessionCapabilities:{
        ...(capability !== 'fresh' && capability !== 'resume-no-close' && {close:{}}),
        ...(['resume', 'resume-no-close'].includes(capability) && {resume:{}}),
      },
    }};
  })
  .onRequest(native.session.new, async () => {
    sessionId = 'S' + (1 + (await readTrace()).filter(row => row.method === 'new').length);
    await record('new', {sessionId});
    await fail('new');
    return {sessionId, ...config(model)};
  })
  .onRequest(native.session.resume, ({params}) => restore('resume', params.sessionId))
  .onRequest(native.session.load, ({params}) => restore('load', params.sessionId))
  .onRequest(native.session.setConfigOption, async ({params}) => {
    await record('set', {sessionId:params.sessionId, value:params.value});
    await fail('set');
    model = params.value;
    return config(model);
  })
  .onRequest(native.session.close, async ({params}) => {
    await record('close', {sessionId:params.sessionId});
    if (detail === 'close-refused') throw RequestError.internalError();
    return {};
  })
  .onRequest(native.session.prompt, async ({params, client}) => {
    await record('prompt', {sessionId:params.sessionId, model, text:params.prompt[0].text});
    const text = JSON.stringify({finalAssessment:{overall:'complete', answer:'completed ' + params.sessionId}});
    await client.notify(host.session.update, {
      sessionId:params.sessionId, update:{sessionUpdate:'agent_message_chunk', content:{type:'text', text}},
    });
    return {stopReason:'end_turn'};
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
