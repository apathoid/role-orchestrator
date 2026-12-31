import { open, link, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { recoveryMessage, terminalText } from './presentation.js';
import { renderMarkdownAnswer } from './cli-markdown.js';
import { createTerminalMargin, terminalMarginColumns } from './cli-layout.js';
import { terminalColor } from './cli-styling.js';
import { HostError, hostError, newRequestId, operationView } from './commands.js';

/** @import {Command} from './commands.js' */
/** @import {Operation} from '../core/operation.js' */

export const help = `Usage: role-orchestrator COMMAND [OPTIONS]

  run [TEXT]              Submit text or read it from stdin
  resume ID [TEXT]        Recover or continue an operation
  inspect ID              Show status, attempts and budget
  cancel ID               Cancel an operation
  settings                Show available logical user settings
  skills                  List discovered Agent Skills shortcuts
  diagnose                Check local configuration and launch paths
  acp                     Serve ACP v1 over stdio
  trace ID                Show redacted operation journal
  export-diagnostics ID   Write a redacted journal to --output PATH

Common: --config FILE, --state-dir DIR, --format text|json, --help
Run: --cwd DIR, --profile ID, --skill ID (repeatable), --stdin, --request-id ID, --presentation compact|detailed|debug
Resume: --question ID, --profile ID, --stdin, --request-id ID, --presentation compact|detailed|debug
Run and explicit resume: --reasoning-effort ID, --collaboration-mode ID, --approval-mode ID, --agent-skill NAME_OR_ABSOLUTE_PATH, --attachment PATH (repeatable; reference only)
Settings: --profile ID
`;

const common = {
  config: { type: 'string' }, 'state-dir': { type: 'string' }, format: { type: 'string' }, help: { type: 'boolean', short: 'h' },
};
const continuation = { presentation: { type: 'string' }, stdin: { type: 'boolean' }, 'request-id': { type: 'string' } };
const selections={profile:{type:'string'},'reasoning-effort':{type:'string'},'collaboration-mode':{type:'string'},'approval-mode':{type:'string'},'agent-skill':{type:'string'}};
const flags = {
  run: { ...continuation, ...selections, attachment:{type:'string',multiple:true}, cwd: { type: 'string' }, skill: { type: 'string', multiple: true } },
  resume: { ...continuation, ...selections, attachment:{type:'string',multiple:true}, question: { type: 'string' } },
  settings:{profile:{type:'string'}}, skills:{}, inspect: {}, cancel: {}, diagnose: {}, trace: {}, 'export-diagnostics': { output: { type: 'string' } },
};

/** @param {string[]} argv @param {string} cwd */
export function parseCli(argv, cwd) {
  const [action, ...args] = argv;
  if (!action || action === '--help' || action === '-h') return { kind: /** @type {const} */ ('help') };
  if (!Object.hasOwn(flags, action)) throw new HostError('INVALID_ARGUMENT', 'Unknown command: ' + action);
  const commandName = /** @type {Command['action']} */ (action);
  const { values: parsedValues, positionals } = parseArgs({
    args, allowPositionals: true,
    options: /** @type {import('node:util').ParseArgsConfig['options']} */ ({ ...common, ...flags[commandName] }),
  });
  const values = /** @type {Record<string, string | boolean | (string | boolean)[] | undefined>} */ (parsedValues);
  if (values.help) return { kind: /** @type {const} */ ('help') };
  const format = values.format ?? 'text';
  if (format !== 'text' && format !== 'json') throw new HostError('INVALID_ARGUMENT', 'Expected --format text or json');
  const presentation = values.presentation;
  if (presentation !== undefined && presentation !== 'compact' && presentation !== 'detailed' && presentation !== 'debug') {
    throw new HostError('INVALID_ARGUMENT', 'Expected --presentation compact, detailed or debug');
  }
  const needsId = commandName !== 'run' && commandName !== 'diagnose' && commandName !== 'settings' && commandName !== 'skills';
  const operationId = needsId ? positionals.shift() : undefined;
  if (needsId && !operationId?.trim()) throw new HostError('INVALID_ARGUMENT', 'An operation id is required');
  const acceptsText = commandName === 'run' || commandName === 'resume';
  if (positionals.length && (!acceptsText || values.stdin)) throw new HostError('INVALID_ARGUMENT', 'Unexpected positional arguments');
  const output = typeof values.output === 'string' && values.output ? resolve(cwd, values.output) : undefined;
  if (commandName === 'export-diagnostics' && !output) throw new HostError('INVALID_ARGUMENT', '--output is required');
  if (values['request-id'] === '' || values.question === '' || values.cwd === '' || values['state-dir'] === '') {
    throw new HostError('INVALID_ARGUMENT', 'Empty option value');
  }
  for(const key of Object.keys(selections))if(typeof values[key]==='string'&&!String(values[key]).trim())throw new HostError('INVALID_ARGUMENT','Empty --'+key);
  const userSettings={
    ...(typeof values['reasoning-effort']==='string'&&{reasoningEffort:values['reasoning-effort']}),
    ...(typeof values['collaboration-mode']==='string'&&{collaborationMode:values['collaboration-mode']}),
    ...(typeof values['approval-mode']==='string'&&{approvalMode:values['approval-mode']}),
  };
  const attachmentPaths=Array.isArray(values.attachment)?values.attachment.map(value=>{if(typeof value!=='string'||!value.trim())throw new HostError('INVALID_ARGUMENT','Empty attachment path');return resolve(cwd,value);}):undefined;
  if(commandName==='resume'&&!positionals.length&&!values.stdin&&!attachmentPaths?.length&&(values.profile!==undefined||values['agent-skill']!==undefined||Object.keys(userSettings).length))throw new HostError('INVALID_ARGUMENT','User settings require an explicit continuation');
  /** @type {Command} */
  const command = {
    action: commandName, operationId, requestId: typeof values['request-id'] === 'string' ? values['request-id'] : newRequestId(),
    text: positionals.length ? positionals.join(' ') : undefined,
    cwd: commandName === 'run' ? resolve(cwd, typeof values.cwd === 'string' ? values.cwd : '.') : undefined,
    ...(typeof values.profile==='string'&&{controllerProfile:values.profile}),
    ...(attachmentPaths?.length&&{attachmentPaths}),
    ...(typeof values['agent-skill']==='string'&&{agentSkillSelection:values['agent-skill']}),
    ...(Object.keys(userSettings).length&&{userSettings}),
    questionId: typeof values.question === 'string' ? values.question : undefined,
  };
  return {
    kind: /** @type {const} */ ('command'), command, format, output, presentation: /** @type {import('./presentation.js').PresentationMode | undefined} */ (presentation),
    stdin: values.stdin === true || (commandName === 'run' && command.text === undefined && !attachmentPaths?.length),
    config: typeof values.config === 'string' ? resolve(cwd, values.config) : undefined,
    stateDirectory: typeof values['state-dir'] === 'string' ? resolve(cwd, values['state-dir']) : undefined,
    launch: {
      ...(Array.isArray(values.skill) && { preferredSkills: /** @type {string[]} */ (values.skill) }),
    },
  };
}

/**
 * Publish a complete diagnostic export at a previously unused path.
 * A failed write never exposes a partial final file, and hard linking is
 * exclusive rather than overwriting an existing destination.
 * @param {string} output
 * @param {unknown} value
 * @param {(handle: import('node:fs/promises').FileHandle, content: string) => Promise<void>} [write]
 */
export async function writeDiagnosticExport(output, value, write = (handle, content) => handle.writeFile(content)) {
  const temporary = join(dirname(output), '.' + basename(output) + '.partial-' + randomUUID());
  /** @type {import('node:fs/promises').FileHandle | undefined} */
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await write(handle, JSON.stringify(value, null, 2) + '\n');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await link(temporary, output);
  } finally {
    try { await handle?.close(); }
    finally {
      await unlink(temporary).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
  }
}

/** @typedef {Extract<ReturnType<typeof parseCli>, {kind: 'command'}>} CliInvocation */

/** @param {NodeJS.ReadableStream} input */
async function readInput(input) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of input) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > 1_048_576) throw new HostError('INVALID_ARGUMENT', 'stdin exceeds 1 MiB');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * @param {string[]} args
 * @param {{cwd: string, stdin: NodeJS.ReadableStream, stdout: NodeJS.WritableStream, stderr: NodeJS.WritableStream}} io
 * @param {(invocation: CliInvocation) => Promise<unknown>} execute
 * @param {()=>void} [afterHuman] optional presentation callback after authoritative stdout write
 */
export async function runCli(args, io, execute, afterHuman) {
  try {
    const invocation = parseCli(args, io.cwd);
    if (invocation.kind === 'help') {
      io.stdout.write(help);
      return 0;
    }
    if (invocation.stdin) invocation.command.text = await readInput(io.stdin);
    if ((invocation.command.action === 'run' || invocation.command.text !== undefined) && !invocation.command.text?.trim() && !invocation.command.attachmentPaths?.length) {
      throw new HostError('INVALID_ARGUMENT', 'A nonempty request is required');
    }
    const result = await execute(invocation);
    if (invocation.output) {
      await writeDiagnosticExport(invocation.output, result);
      io.stdout.write(invocation.format === 'json' ? JSON.stringify({ output: invocation.output }) + '\n' : invocation.output + '\n');
      return 0;
    }
    if (result && typeof result === 'object' && 'request' in result && 'limits' in result && 'attempts' in result) {
      const view = operationView(/** @type {Operation} */ (result));
      if (invocation.format === 'text' && ['run', 'resume'].includes(invocation.command.action)) {
        const currentAnswer=view.status==='finished'?view.assessment?.answer:undefined;
        const recovery = view.waiting?.kind === 'technical' ? recoveryMessage(view.waiting.reason.resource) : undefined;
        const human = currentAnswer ?? (view.waiting?.kind === 'question' ? view.waiting.question
          : view.waiting?.kind === 'technical'
            ? (view.waiting.reason.profileId ? 'Error: ' : 'Waiting: ') + view.waiting.reason.code +
              (view.waiting.reason.profileId ? ' profile=' + view.waiting.reason.profileId +
                (view.waiting.reason.feature?' feature='+view.waiting.reason.feature+' option='+view.waiting.reason.featureOption+' cause='+view.waiting.reason.featureCause:
                recovery ? ' resource='+view.waiting.reason.resource+'\n'+recovery :
                view.waiting.reason.resource?.startsWith('user_content:') ? ' resource='+view.waiting.reason.resource :
                 ' reasoningLevel=' + (view.waiting.reason.reasoningLevel ?? '(default)') +
                ' available=' + (view.waiting.reason.availableLevels ?? []).join(',') +
                (view.waiting.reason.reasoningCause ? ' cause=' + view.waiting.reason.reasoningCause : '')) : '')
            : view.status);
        const tty='isTTY' in io.stdout && io.stdout.isTTY;
        const answer=typeof currentAnswer==='string';
        const formatted=tty?(answer?renderMarkdownAnswer(human,terminalColor(io.stdout)):terminalText(human)):human;
        // This last-mile layout applies only to an interactive terminal.
        // Redirected stdout, JSON, --output and the assessment stay byte-exact.
        const text=tty?createTerminalMargin().format(formatted+'\n',terminalMarginColumns(io.stdout)):
          formatted+'\n';
        if(afterHuman)io.stdout.write(text,error=>{if(!error)afterHuman();});
        else io.stdout.write(text);
      } else io.stdout.write(JSON.stringify(view, null, invocation.format === 'text' ? 2 : undefined) + '\n');
    } else io.stdout.write(JSON.stringify(result, null, invocation.format === 'text' ? 2 : undefined) + '\n');
    const failure = result && typeof result === 'object' && 'request' in result &&
      'limits' in result && 'attempts' in result
      ? operationView(/** @type {Operation} */ (result)).waiting : undefined;
    return failure?.kind === 'technical' && failure.reason.profileId ? 1 : 0;
  } catch (error) {
    const issue = hostError(error);
    io.stderr.write(issue.code + ': ' + issue.message + (issue.path ? ' (' + issue.path + ')' : '') + '\n');
    return issue.code === 'INVALID_ARGUMENT' || issue.code.startsWith('ERR_PARSE_ARGS') ? 2 : 1;
  }
}
