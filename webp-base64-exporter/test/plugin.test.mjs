import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

function setup() {
  const source = fs.readFileSync(new URL('../src/plugin/main.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.None } }).outputText;
  const messages = [];
  const handlers = {};
  const figma = {
    currentPage: { selection: [] },
    showUI() {},
    on(name, callback) { handlers[name] = callback; },
    ui: { resize() {}, postMessage(message) { messages.push(message); } },
  };
  vm.runInNewContext(code, { figma, __html__: '', exports: {} });
  return { figma, handlers, messages };
}

function node(exportAsync) {
  return { id: '1:1', name: 'Layer', width: 20, height: 10, exportAsync };
}

test('reports selection and exports PNG at the requested scale', async () => {
  const { figma, messages } = setup();
  await figma.ui.onmessage({ type: 'ready' });
  assert.equal(messages.at(-1).count, 0);

  let settings;
  figma.currentPage.selection = [node(async (value) => {
    settings = value;
    return new Uint8Array([1, 2, 3]);
  })];
  await figma.ui.onmessage({ type: 'ready' });
  assert.equal(messages.at(-1).node.name, 'Layer');
  assert.equal(messages.at(-1).node.width, 20);
  await figma.ui.onmessage({ type: 'export', requestId: 1, nodeId: '1:1', revision: 0, scale: 2 });
  assert.equal(settings.format, 'PNG');
  assert.equal(settings.constraint.value, 2);
  assert.deepEqual([...messages.at(-1).bytes], [1, 2, 3]);

  figma.currentPage.selection = [node(), node()];
  await figma.ui.onmessage({ type: 'ready' });
  assert.equal(messages.at(-1).count, 2);
  await figma.ui.onmessage({ type: 'export', requestId: 2, nodeId: '1:1', revision: 0, scale: 1 });
  assert.equal(messages.at(-1).type, 'export-error');
});

test('reports unsupported nodes and export errors', async () => {
  const { figma, messages } = setup();
  figma.currentPage.selection = [{ id: '1:1', name: 'Unsupported', width: 1, height: 1 }];
  await figma.ui.onmessage({ type: 'ready' });
  assert.equal(messages.at(-1).node.exportable, false);
  await figma.ui.onmessage({ type: 'export', requestId: 1, nodeId: '1:1', revision: 0, scale: 1 });
  assert.equal(messages.at(-1).type, 'export-error');

  figma.currentPage.selection = [node(async () => { throw new Error('export failed'); })];
  await figma.ui.onmessage({ type: 'export', requestId: 2, nodeId: '1:1', revision: 0, scale: 1 });
  assert.match(messages.at(-1).error, /export failed/);
});

test('discards an export when selection changes during the request', async () => {
  const { figma, handlers, messages } = setup();
  let finish;
  figma.currentPage.selection = [node(() => new Promise((resolve) => { finish = resolve; }))];
  const pending = figma.ui.onmessage({ type: 'export', requestId: 1, nodeId: '1:1', revision: 0, scale: 1 });
  figma.currentPage.selection = [];
  handlers.selectionchange();
  finish(new Uint8Array([1]));
  await pending;
  assert.equal(messages.at(-1).type, 'export-error');
  assert.equal(messages.at(-1).requestId, 1);
});
