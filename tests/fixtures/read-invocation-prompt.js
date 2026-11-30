import assert from 'node:assert/strict';

// Test consumers reconstruct the formerly flat projection without importing a
// renderer-side decoder. No production path reads a model prompt as input.
export function readInvocationPrompt(prompt) {
  const controllerMarker = '\n\nController Invocation (sectioned JSON):\n\n';
  const workerMarker = '\n\nInvocation (JSON):\n';
  // Historical comparator probes deliberately run older adapters.
  if (!prompt.includes(controllerMarker)) {
    assert.ok(prompt.includes(workerMarker));
    return JSON.parse(prompt.slice(prompt.indexOf(workerMarker) + workerMarker.length));
  }
  const start = prompt.indexOf(controllerMarker);
  assert.notEqual(start, -1);
  const sections = prompt.slice(start + controllerMarker.length).split('\n\n## ');
  // The archived C17–C26 renderer placed identity first. C27 keeps the
  // same section but places it after the unchanged instruction sequence.
  assert.ok(sections[0].startsWith('## '));
  sections[0] = sections[0].slice(3);
  function read(label, json = true) {
    const value = sections.shift();
    assert.ok(value?.startsWith(label + '\n'), 'Missing section: ' + label);
    const body = value.slice(label.length + 1);
    return json ? JSON.parse(body) : body;
  }
  const firstIdentity = sections[0].startsWith('Invocation identity\n') ? read('Invocation identity') : undefined;
  const task = read('Original objective and user constraints');
  const before = read('Role instructions before Decision reference');
  const reference = read(prompt.includes('\n\n## ControllerIntent reference\n')
    ? 'ControllerIntent reference' : 'Decision v1 reference', false);
  const {instructions: after, ...skills} = read('Remaining role instructions and materialized skills');
  const identity = firstIdentity ?? read('Invocation identity');
  const context = read('Orchestration context and history (RO-managed Catalog is not native capability inventory)');
  if (sections.length) context.push(read('Active technical correction'));
  assert.equal(sections.length, 0);
  return {...identity, ...task, instructions: [...before, reference, ...after], ...skills, context};
}
