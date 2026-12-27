import { Console } from 'node:console';
import { Readable, Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { ndJsonStream } from '@agentclientprotocol/sdk';
import { createAcpRelay } from '../hosts/acp-relay.js';
import { serveAcp } from '../hosts/acp.js';
import { dispatchCommand, hostError, HostError } from '../hosts/commands.js';
import { openControl } from '../hosts/local-control.js';
import { cliConfiguration, executionControlRef } from './cli-config.js';
import { controlStreams } from '../hosts/control-streams.js';
import { userContentFrameBytes, maximumUserContentMaxBytes } from '../application/user-content.js';
import { renderOrderedTurn } from '../adapters/acp/input.js';
import { openRuntime } from './runtime.js';
import { operationDirectory, readInitialOperationId } from '../adapters/state/operation-store.js';

/** @param {string[]} args */
export async function runAcpStdio(args) {
  try {
    const { values } = parseArgs({ args, options: { config: { type: 'string' }, 'state-dir': { type: 'string' }, help: { type: 'boolean' }, presentation: { type: 'string' }, 'progress-display': { type: 'string' }, 'relay-client-tools': { type: 'boolean' }, 'relay-client-extension': { type: 'string', multiple: true } } });
    if (values.help) {
      process.stdout.write('Usage: role-orchestrator acp [--config FILE] [--state-dir DIR] [--relay-client-tools] [--relay-client-extension METHOD] [--presentation compact|detailed|debug] [--progress-display inline|notices]\n');
      return 0;
    }
    const mode = values.presentation ?? 'compact';
    if (mode !== 'compact' && mode !== 'detailed' && mode !== 'debug') throw new HostError('INVALID_ARGUMENT','Expected --presentation compact, detailed or debug');
    const progressDisplay=values['progress-display']??'inline';
    if(progressDisplay!=='inline'&&progressDisplay!=='notices')throw new HostError('INVALID_ARGUMENT','Expected --progress-display inline or notices');
    // In this executable mode stdout is reserved for protocol frames.
    globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });
    const options = await cliConfiguration(values.config, values['state-dir']);
    /** @type {ReturnType<typeof serveAcp> | undefined} */
    let host;
    const relay = createAcpRelay(id => host?.route(id), values['relay-client-extension']);
    /** @type {Awaited<ReturnType<typeof openControl>> | undefined} */
    let owner;
    const runtime = await openRuntime({
      ...options, permissions: { handleRequest: relay.handleRequest },
      operationOwnership:{
        acquired:async id=>{try{await owner?.bindOperation(id);}catch{process.stderr.write('CONTROL_UNAVAILABLE: Operation descriptor could not be published\n');}},
        released:async id=>{try{await owner?.unbindOperation(id);}catch{/* stale address is not ownership */}},
      },
      interactions: { available: relay.supportsInput, handleRequest: relay.handleInteraction },
      acp: {
        ...(values['relay-client-tools'] && { bridge: relay.bridge, bridgeCapabilities: relay.bridgeCapabilities }),
        ...(values['relay-client-extension']?.length && { extensionRelay: relay.extensionRelay }),
      },
    });
    /** @type {Promise<void> | undefined} */
    let stopping;
    function shutdown() {
      return stopping ??= (async () => {
        try { await runtime.close(); } finally { await owner?.close(); }
      })();
    }
    try {
      owner = await openControl(runtime.directory, executionControlRef(options.configuration, options.configurationDirectory), (command,_accepted,stillOwned) => {
        if (command.action === 'run' || command.action === 'resume') {
          throw new HostError('CONTROL_ACP_SESSION_REQUIRED', 'Use the owning ACP session to submit or continue work');
        }
        return dispatchCommand(runtime.api, command,undefined,stillOwned??true);
      }, undefined, controlStreams(() => runtime.api),{directoryForOperation:id=>operationDirectory(runtime.directory,id),initialOperation:id=>readInitialOperationId(runtime.directory,id)}).catch(error => {
        if (!['EPERM', 'EAFNOSUPPORT', 'ENOSYS'].includes(error?.code)) throw error;
        return undefined;
      });
      // A frame must reach request identity/admission before the current
      // decoded input limit can apply. Retain the former highest supported
      // receive ceiling independently of the configured admission budget.
      // This is a finite wire limit, not a universal JSON expansion bound.
      host = serveAcp(runtime.api, runtime.directory,
        ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin), { maxMessageBytes: userContentFrameBytes(maximumUserContentMaxBytes) }), mode, progressDisplay,
        async (operationId,turn,signal,onOmitted)=>{
          const read=await runtime.api.historicalUserPayloadReader(operationId);
          const positions=new Map(turn.content.map((item,index)=>[item,index]));
          return renderOrderedTurn(turn,(ref,item)=>{
            const index=positions.get(/** @type {typeof turn.content[number]} */ (item))??-1;
            return item&&'kind' in item?read(turn.requestId,index,ref,item.kind):Promise.resolve(undefined);
          },undefined,signal,onOmitted);
        },await runtime.api.inputCapabilities());
      const { connection } = host;
      /** @param {NodeJS.Signals} signal */
      const interrupt = signal => {
        runtime.lifecycle('acp.signal_received',signal);
        connection.close();
        void shutdown().catch(() => {});
      };
      process.once('SIGINT', interrupt);
      process.once('SIGTERM', interrupt);
      try {
        try {
          await connection.closed;
        } finally {
          runtime.lifecycle('acp.transport_closed','DISCONNECTED');
          // A Turn may be waiting for a provider that only stops on
          // cancellation. Initiate the same shutdown as a signal before
          // waiting for its completion. Journal publication is independent
          // of the runtime Store and can drain accepted records concurrently.
          const results=await Promise.allSettled([shutdown(),host.drain()]);
          const failure=results.find(result=>result.status==='rejected');
          if(failure?.status==='rejected')throw failure.reason;
        }
      } finally {
        process.removeListener('SIGINT', interrupt);
        process.removeListener('SIGTERM', interrupt);
      }
    } finally { await shutdown(); }
    return 0;
  } catch (error) {
    const issue = hostError(error);
    process.stderr.write(issue.code + ': ' + issue.message + '\n');
    return 1;
  }
}
