import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

function createPage(selection = []) {
  const handlers = {};
  return {
    selection,
    handlers,
    on(name, callback) { handlers[name] = callback; },
    off(name, callback) {
      if (handlers[name] === callback) delete handlers[name];
    },
  };
}

function setup() {
  const source = fs.readFileSync(new URL('../src/plugin/main.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.None } }).outputText;
  const messages = [];
  const handlers = {};
  const figma = {
    currentPage: createPage(),
    showUI() {},
    on(name, callback) { handlers[name] = callback; },
    ui: { resize() {}, postMessage(message) { messages.push(message); } },
  };
  vm.runInNewContext(code, { figma, __html__: '', exports: {} });
  return { figma, handlers, messages };
}

function node(exportAsync, id = '1:1', parent = null) {
  return { id, type: 'RECTANGLE', name: 'Layer', width: 20, height: 10, parent, exportAsync };
}

function frame(id, parent = null) {
  return { ...node(undefined, id, parent), type: 'FRAME', children: [] };
}

function propertyChange(changedNode) {
  return { type: 'PROPERTY_CHANGE', node: changedNode, properties: ['name'] };
}

function deleted(id) {
  return { type: 'DELETE', node: { id, type: 'RECTANGLE', removed: true } };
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
  figma.currentPage.selection = [{ id: '1:1', name: 'Unsupported', width: 1, height: 1, parent: null }];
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

test('refreshes for selected, descendant and ancestor changes but not unrelated changes', async () => {
  const { figma, handlers, messages } = setup();
  const ancestor = frame('ancestor');
  const selected = frame('selected', ancestor);
  const child = node(undefined, 'child', selected);
  selected.children = [child];
  figma.currentPage.selection = [selected];
  await figma.ui.onmessage({ type: 'ready' });
  const emit = figma.currentPage.handlers.nodechange;

  for (const [index, changed] of [selected, child, ancestor].entries()) {
    emit({ nodeChanges: [propertyChange(changed)] });
    assert.equal(messages.at(-1).revision, index + 1);
  }
  const count = messages.length;
  emit({ nodeChanges: [propertyChange(node(undefined, 'other'))] });
  emit({ nodeChanges: [deleted('unrelated')] });
  assert.equal(messages.length, count);

  const newChild = node(undefined, 'new-child', selected);
  selected.children.push(newChild);
  emit({ nodeChanges: [{ type: 'CREATE', node: newChild }] });
  assert.equal(messages.at(-1).revision, 4);
  selected.children = [child];
  emit({ nodeChanges: [deleted('new-child')] });
  assert.equal(messages.at(-1).revision, 5);
  handlers.stylechange();
  assert.equal(messages.at(-1).revision, 6);
  await figma.ui.onmessage({ type: 'export', requestId: 3, nodeId: selected.id, revision: 5, scale: 1 });
  assert.equal(messages.at(-1).type, 'export-error');
});

test('invalidates removed descendants and selected nodes using the previous selection', async () => {
  const { figma, messages } = setup();
  const ancestor = frame('ancestor');
  const selected = frame('selected', ancestor);
  const child = node(undefined, 'child', selected);
  selected.children = [child];
  figma.currentPage.selection = [selected];
  await figma.ui.onmessage({ type: 'ready' });
  const emit = figma.currentPage.handlers.nodechange;

  selected.children = [];
  emit({ nodeChanges: [deleted('child')] });
  assert.equal(messages.at(-1).revision, 1);
  figma.currentPage.selection = [];
  emit({ nodeChanges: [deleted('selected')] });
  assert.equal(messages.at(-1).revision, 2);
  assert.equal(messages.at(-1).count, 0);

  figma.currentPage.selection = [selected];
  await figma.ui.onmessage({ type: 'ready' });
  figma.currentPage.selection = [];
  emit({ nodeChanges: [deleted('ancestor')] });
  assert.equal(messages.at(-1).revision, 3);
  assert.equal(messages.at(-1).count, 0);
});

test('updates page selection and rejects an in-flight export from the previous page', async () => {
  const { figma, handlers, messages } = setup();
  let finish;
  const previous = figma.currentPage;
  previous.selection = [node(() => new Promise((resolve) => { finish = resolve; }), 'old')];
  await figma.ui.onmessage({ type: 'ready' });
  const pending = figma.ui.onmessage({ type: 'export', requestId: 1, nodeId: 'old', revision: 0, scale: 1 });

  const selected = node(async () => new Uint8Array([2]), 'new');
  const next = createPage([selected]);
  figma.currentPage = next;
  handlers.currentpagechange();
  assert.equal(previous.handlers.nodechange, undefined);
  assert.equal(typeof next.handlers.nodechange, 'function');
  assert.equal(messages.at(-1).revision, 1);
  assert.equal(messages.at(-1).node.id, 'new');

  finish(new Uint8Array([1]));
  await pending;
  assert.equal(messages.at(-1).type, 'export-error');
  assert.equal(messages.at(-1).requestId, 1);
  await figma.ui.onmessage({ type: 'export', requestId: 2, nodeId: 'new', revision: 0, scale: 2 });
  assert.equal(messages.at(-1).type, 'export-error');
  assert.equal(messages.at(-1).requestId, 2);
  await figma.ui.onmessage({ type: 'export', requestId: 3, nodeId: 'new', revision: 1, scale: 2 });
  assert.equal(messages.at(-1).type, 'png');
  assert.equal(messages.at(-1).requestId, 3);
});
