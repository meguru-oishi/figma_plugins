import assert from 'node:assert/strict';
import { Blob } from 'node:buffer';
import fs from 'node:fs';
import test from 'node:test';
import { setTimeout } from 'node:timers';
import { URL } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

function setup() {
  const source = fs.readFileSync(new URL('../src/ui/main.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const elements = new Map();
  const messages = [];
  const revoked = [];
  const delayedLoads = [];
  let delayNextLoad = false;
  let nextUrl = 0;

  function element(id) {
    if (!elements.has(id)) {
      const listeners = new Map();
      elements.set(id, {
        id, value: '', textContent: '', hidden: false, disabled: false, open: false, dataset: {},
        addEventListener(type, callback) { listeners.set(type, callback); },
        dispatch(type, event) { return listeners.get(type)?.(event); },
        setAttribute(name, value) { this[name] = value; },
        removeAttribute(name) { delete this[name]; },
        focus() {},
        select() {},
        close() { this.open = false; },
        showModal() { this.open = true; },
      });
    }
    return elements.get(id);
  }

  const scale1 = element('scale-1');
  const scale2 = element('scale-2');
  scale1.value = '1';
  scale1.checked = true;
  scale2.value = '2';
  element('quality').value = '80';
  element('result').hidden = true;

  class ImageMock {
    naturalWidth = 80;
    naturalHeight = 40;
    set src(value) {
      this.url = value;
      if (delayNextLoad) {
        delayNextLoad = false;
        delayedLoads.push(() => this.onload());
      } else {
        Promise.resolve().then(() => this.onload());
      }
    }
  }

  const document = {
    getElementById: element,
    querySelectorAll: () => [scale1, scale2],
    querySelector: () => scale1.checked ? scale1 : scale2,
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({ drawImage() {} }),
      toDataURL: () => 'data:image/webp;base64,AAAA',
    }),
    execCommand: () => false,
  };
  const window = {};
  vm.runInNewContext(code, {
    document, window, Image: ImageMock, Blob, Uint8Array, navigator: {}, exports: {},
    parent: { postMessage: (message) => messages.push(message.pluginMessage) },
    URL: {
      createObjectURL: () => `blob:test-${++nextUrl}`,
      revokeObjectURL: (url) => revoked.push(url),
    },
  });
  return {
    element, messages, revoked, scale1, scale2,
    send(message) { window.onmessage({ data: { pluginMessage: message } }); },
    delayNextImage() { delayNextLoad = true; },
    finishImage() { delayedLoads.shift()(); },
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const selection = (id, revision) => ({
  type: 'selection', count: id ? 1 : 0, revision,
  node: id ? { id, name: id, width: 80, height: 40, exportable: true } : null,
});

test('shows one selection prompt when the selection is cleared', () => {
  const ui = setup();
  ui.send(selection('A', 1));
  ui.send(selection(null, 2));
  assert.equal(ui.element('selection').textContent, 'レイヤーを選択してください');
  assert.equal(ui.element('status').textContent, '');
});

test('reuses the preview PNG and invalidates only WebP when quality changes', async () => {
  const ui = setup();
  ui.send(selection('A', 1));
  const request = ui.messages.at(-1);
  assert.equal(request.type, 'export');
  assert.equal(ui.scale1.checked, false);
  assert.equal(ui.scale2.checked, true);
  assert.equal(request.scale, 2);
  ui.send({ type: 'png', requestId: request.requestId, bytes: new Uint8Array([1, 2, 3]) });
  await tick();
  assert.equal(ui.element('generate').disabled, false);
  assert.equal(ui.element('png-preview').hidden, false);
  ui.element('open-zoom').dispatch('click');
  assert.equal(ui.element('zoom-dialog').open, true);
  ui.element('zoom-dialog').dispatch('keydown', { key: 'Escape', preventDefault() {} });
  assert.equal(ui.element('zoom-dialog').open, false);

  await ui.element('generate').dispatch('click');
  assert.equal(ui.messages.filter((message) => message.type === 'export').length, 1);
  assert.equal(ui.element('data-url').value, 'data:image/webp;base64,AAAA');
  assert.equal(ui.element('copy').disabled, false);

  ui.element('quality').value = '20';
  ui.element('quality').dispatch('input');
  assert.equal(ui.element('png-preview').hidden, false);
  assert.equal(ui.element('data-url').value, '');
  assert.equal(ui.element('copy').disabled, true);
  assert.equal(ui.element('generate').textContent, 'WebPを再生成');
});

test('discards stale PNGs and requests a new scale', async () => {
  const ui = setup();
  ui.send(selection('A', 1));
  const first = ui.messages.at(-1);
  ui.scale1.checked = true;
  ui.scale2.checked = false;
  ui.scale1.dispatch('change');
  const second = ui.messages.at(-1);
  assert.equal(second.scale, 1);
  ui.send({ type: 'png', requestId: first.requestId, bytes: new Uint8Array([1]) });
  await tick();
  assert.equal(ui.element('generate').disabled, true);
  ui.send({ type: 'png', requestId: second.requestId, bytes: new Uint8Array([2]) });
  await tick();
  assert.equal(ui.element('generate').disabled, false);
  ui.send(selection(null, 2));
  assert.equal(ui.element('comparison').hidden, true);
  assert.equal(ui.element('generate').disabled, true);
  assert.ok(ui.revoked.length > 0);
});

test('discards an in-flight conversion after selection changes', async () => {
  const ui = setup();
  ui.send(selection('A', 1));
  ui.send({ type: 'png', requestId: ui.messages.at(-1).requestId, bytes: new Uint8Array([1]) });
  await tick();
  ui.delayNextImage();
  const conversion = ui.element('generate').dispatch('click');
  ui.send(selection('B', 2));
  const next = ui.messages.at(-1);
  ui.send({ type: 'png', requestId: next.requestId, bytes: new Uint8Array([2]) });
  await tick();
  assert.equal(ui.element('generate').disabled, true);
  ui.finishImage();
  await conversion;
  assert.equal(ui.element('data-url').value, '');
  assert.equal(ui.element('copy').disabled, true);
  assert.equal(ui.element('generate').disabled, false);
});

test('revokes a PNG that finishes decoding after selection changes', async () => {
  const ui = setup();
  ui.send(selection('A', 1));
  const first = ui.messages.at(-1);
  ui.delayNextImage();
  ui.send({ type: 'png', requestId: first.requestId, bytes: new Uint8Array([1]) });
  ui.send(selection('B', 2));
  const second = ui.messages.at(-1);
  ui.finishImage();
  await tick();
  assert.deepEqual(ui.revoked, ['blob:test-1']);
  assert.equal(ui.element('generate').disabled, true);
  ui.send({ type: 'png', requestId: second.requestId, bytes: new Uint8Array([2]) });
  await tick();
  assert.equal(ui.element('generate').disabled, false);
});
