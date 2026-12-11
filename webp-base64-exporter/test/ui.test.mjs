import assert from 'node:assert/strict';
import { Blob } from 'node:buffer';
import fs from 'node:fs';
import test from 'node:test';
import { setTimeout } from 'node:timers';
import { URL } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

function setup(screenWidth = 1440, reducedMotion = false) {
  const source = fs.readFileSync(new URL('../src/ui/main.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const elements = new Map();
  const messages = [];
  const revoked = [];
  const delayedLoads = [];
  const downloads = [];
  const qualities = [];
  const timers = new Map();
  const frames = new Map();
  let nextTimer = 0;
  let nextFrame = 0;
  let delayNextLoad = false;
  let nextUrl = 0;

  function element(id) {
    if (!elements.has(id)) {
      const listeners = new Map();
      elements.set(id, {
        id, value: '', textContent: '', hidden: false, disabled: false, open: false, dataset: {}, style: {},
        classList: {
          values: new Set(),
          add(name) { this.values.add(name); },
          remove(name) { this.values.delete(name); },
          contains(name) { return this.values.has(name); },
        },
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
  element('zoom-viewport').clientWidth = 40;
  element('zoom-viewport').clientHeight = 20;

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
    body: { appendChild() {} },
    createElement: (tag) => tag === 'a' ? {
      click() { downloads.push({ href: this.href, filename: this.download }); },
      remove() {},
    } : ({
      width: 0,
      height: 0,
      getContext: () => ({ drawImage() {} }),
      toDataURL: (_type, value) => {
        qualities.push(value);
        return 'data:image/webp;base64,AAAA';
      },
    }),
    execCommand: () => false,
  };
  const windowListeners = new Map();
  const window = {
    screen: { availWidth: screenWidth },
    matchMedia: () => ({ matches: reducedMotion }),
    addEventListener(type, callback) { windowListeners.set(type, callback); },
    requestAnimationFrame(callback) { const id = ++nextFrame; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  vm.runInNewContext(code, {
    document, window, Image: ImageMock, Blob, Uint8Array, navigator: {}, exports: {},
    setTimeout(callback) { const id = ++nextTimer; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); },
    parent: { postMessage: (message) => messages.push(message.pluginMessage) },
    URL: {
      createObjectURL: () => `blob:test-${++nextUrl}`,
      revokeObjectURL: (url) => revoked.push(url),
    },
  });
  return {
    element, messages, revoked, downloads, qualities, scale1, scale2,
    send(message) { window.onmessage({ data: { pluginMessage: message } }); },
    resize() { windowListeners.get('resize')(); },
    runFrame() {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback());
    },
    runTimers() {
      const callbacks = [...timers.values()];
      timers.clear();
      callbacks.forEach((callback) => callback());
    },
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

test('automatically regenerates WebP after quality changes without requesting another PNG', async () => {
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
  ui.runTimers();
  assert.equal(ui.element('zoom-dialog').open, false);

  await ui.element('generate').dispatch('click');
  assert.equal(ui.messages.filter((message) => message.type === 'export').length, 1);
  assert.equal(ui.element('data-url').value, 'data:image/webp;base64,AAAA');
  assert.equal(ui.element('copy').disabled, false);
  assert.equal(ui.element('download').disabled, false);

  ui.element('quality').value = '20';
  ui.element('quality').dispatch('input');
  assert.equal(ui.element('png-preview').hidden, false);
  assert.equal(ui.element('data-url').value, '');
  assert.equal(ui.element('copy').disabled, true);
  assert.equal(ui.element('download').disabled, true);
  assert.equal(ui.element('generate').textContent, 'WebPを再生成');
  ui.element('quality').value = '30';
  ui.element('quality').dispatch('input');
  ui.runTimers();
  await tick();
  assert.deepEqual(ui.qualities, [0.8, 0.3]);
  assert.equal(ui.element('data-url').value, 'data:image/webp;base64,AAAA');
  assert.equal(ui.element('download').disabled, false);
  assert.equal(ui.messages.filter((message) => message.type === 'export').length, 1);
});

test('downloads the generated WebP and disables download when the selection changes', async () => {
  const ui = setup();
  const message = selection('A', 1);
  message.node.name = 'アイコン/画像';
  ui.send(message);
  assert.equal(ui.element('download').disabled, true);
  ui.send({ type: 'png', requestId: ui.messages.at(-1).requestId, bytes: new Uint8Array([1]) });
  await tick();
  await ui.element('generate').dispatch('click');
  ui.element('download').dispatch('click');
  assert.deepEqual(ui.downloads, [{ href: 'data:image/webp;base64,AAAA', filename: 'アイコン_画像.webp' }]);

  ui.send(selection('B', 2));
  assert.equal(ui.element('download').disabled, true);
  ui.element('download').dispatch('click');
  assert.equal(ui.downloads.length, 1);
});

test('comparison switches display modes and restores the window on close or selection change', async () => {
  const ui = setup(700);
  ui.send(selection('A', 1));
  ui.send({ type: 'png', requestId: ui.messages.at(-1).requestId, bytes: new Uint8Array([1]) });
  await tick();
  ui.element('open-zoom').dispatch('click');
  assert.equal(ui.messages.at(-1).type, 'comparison');
  assert.equal(ui.messages.at(-1).open, true);
  assert.equal(ui.messages.at(-1).width, 620);
  assert.equal(ui.element('zoom-dialog').classList.contains('is-opening'), true);
  ui.runFrame();
  assert.equal(ui.element('zoom-dialog').classList.contains('is-opening'), true);
  ui.runFrame();
  assert.equal(ui.element('zoom-dialog').classList.contains('is-opening'), false);
  assert.equal(ui.element('zoom-viewport').dataset.mode, 'fit');
  assert.equal(ui.element('zoom-value').value, '50%');
  assert.equal(ui.element('zoom-fit-value').textContent, '全体表示: 50%');
  ui.element('zoom-viewport').clientWidth = 60;
  ui.element('zoom-viewport').clientHeight = 30;
  ui.resize();
  assert.equal(ui.element('zoom-value').value, '80%');
  assert.equal(ui.element('zoom-fit-value').textContent, '全体表示: 75%');
  ui.element('zoom-range').value = '100';
  ui.element('zoom-range').dispatch('input');
  assert.equal(ui.element('zoom-viewport').dataset.mode, 'custom');
  assert.equal(ui.element('zoom-image').style.width, '80px');
  assert.equal(ui.element('zoom-value').value, '100%');
  assert.equal(ui.element('zoom-range')['aria-valuetext'], '100%');
  ui.element('zoom-range').value = '10';
  ui.element('zoom-range').dispatch('input');
  assert.equal(ui.element('zoom-image').style.width, '8px');
  assert.equal(ui.element('zoom-fit-value').textContent, '');
  ui.element('zoom-fit').dispatch('click');
  assert.equal(ui.element('zoom-viewport').dataset.mode, 'fit');
  assert.equal(ui.element('zoom-image').style.width, '');
  assert.equal(ui.element('zoom-value').value, '80%');
  ui.element('close-zoom').dispatch('click');
  assert.equal(ui.messages.at(-1).open, false);
  assert.equal(ui.messages.at(-1).animate, true);
  assert.equal(ui.element('zoom-dialog').classList.contains('is-closing'), true);
  assert.equal(ui.element('zoom-dialog').open, true);
  ui.runTimers();
  assert.equal(ui.element('zoom-dialog').open, false);
  assert.equal(ui.element('zoom-dialog').classList.contains('is-closing'), false);

  ui.element('open-zoom').dispatch('click');
  ui.send(selection('B', 2));
  assert.equal(ui.messages.at(-2).type, 'comparison');
  assert.equal(ui.messages.at(-2).open, false);
  assert.equal(ui.messages.at(-1).type, 'export');
  assert.equal(ui.element('zoom-dialog').open, false);
});

test('fit can be below 10% while the manual range stays within its specified steps', async () => {
  const html = fs.readFileSync(new URL('../src/ui/ui.html', import.meta.url), 'utf8');
  assert.match(html, /id="zoom-range" type="range" min="10" max="100" step="10"/);
  const ui = setup();
  ui.element('zoom-viewport').clientWidth = 4;
  ui.element('zoom-viewport').clientHeight = 2;
  ui.send(selection('A', 1));
  ui.send({ type: 'png', requestId: ui.messages.at(-1).requestId, bytes: new Uint8Array([1]) });
  await tick();
  ui.element('open-zoom').dispatch('click');
  assert.equal(ui.element('zoom-range').value, '10');
  assert.equal(ui.element('zoom-fit-value').textContent, '全体表示: 5%');
  assert.equal(ui.element('zoom-viewport').dataset.mode, 'fit');
  ui.element('close-zoom').dispatch('click');
  ui.runFrame();
  assert.equal(ui.element('zoom-dialog').classList.contains('is-opening'), false);
  assert.equal(ui.element('zoom-dialog').classList.contains('is-closing'), true);
});

test('closes comparison immediately when reduced motion is enabled', async () => {
  const ui = setup(1440, true);
  ui.send(selection('A', 1));
  ui.send({ type: 'png', requestId: ui.messages.at(-1).requestId, bytes: new Uint8Array([1]) });
  await tick();
  ui.element('open-zoom').dispatch('click');
  assert.equal(ui.element('zoom-dialog').classList.contains('is-opening'), false);
  ui.element('close-zoom').dispatch('click');
  assert.equal(ui.messages.at(-1).animate, false);
  assert.equal(ui.element('zoom-dialog').open, false);
});

test('does not reopen comparison while closing if the selected layer changes', async () => {
  const ui = setup();
  ui.send(selection('A', 1));
  ui.send({ type: 'png', requestId: ui.messages.at(-1).requestId, bytes: new Uint8Array([1]) });
  await tick();
  ui.element('open-zoom').dispatch('click');
  ui.element('close-zoom').dispatch('click');
  ui.send(selection('A', 2));
  assert.equal(ui.messages.at(-1).type, 'export');
  ui.runTimers();
  assert.equal(ui.element('zoom-dialog').open, false);
});

test('keeps comparison open and updates WebP after the selected layer changes', async () => {
  const ui = setup();
  ui.send(selection('A', 1));
  ui.send({ type: 'png', requestId: ui.messages.at(-1).requestId, bytes: new Uint8Array([1]) });
  await tick();
  await ui.element('generate').dispatch('click');
  ui.element('open-zoom').dispatch('click');
  ui.element('zoom-webp').dispatch('click');
  ui.element('zoom-range').value = '100';
  ui.element('zoom-range').dispatch('input');
  ui.element('zoom-viewport').scrollLeft = 120;
  ui.element('zoom-viewport').scrollTop = 80;

  ui.send(selection('A', 2));
  const request = ui.messages.findLast((message) => message.type === 'export');
  assert.equal(ui.element('zoom-dialog').open, true);
  assert.equal(ui.element('zoom-viewport').dataset.mode, 'custom');
  assert.equal(ui.element('zoom-image').hidden, true);
  ui.element('zoom-viewport').scrollLeft = 0;
  ui.element('zoom-viewport').scrollTop = 0;
  assert.equal(ui.element('download').disabled, true);
  assert.equal(ui.messages.at(-1).open, true);
  ui.runTimers();
  ui.send({ type: 'png', requestId: request.requestId, bytes: new Uint8Array([2]) });
  await tick();
  assert.equal(ui.element('zoom-dialog').open, true);
  assert.equal(ui.element('zoom-image').hidden, false);
  assert.equal(ui.element('zoom-image').src, 'data:image/webp;base64,AAAA');
  assert.equal(ui.element('zoom-image').style.width, '80px');
  ui.element('zoom-image').dispatch('load');
  assert.equal(ui.element('zoom-viewport').scrollLeft, 120);
  assert.equal(ui.element('zoom-viewport').scrollTop, 80);
  assert.equal(ui.element('zoom-webp')['aria-pressed'], 'true');
  assert.deepEqual(ui.qualities, [0.8, 0.8]);
  assert.equal(ui.element('download').disabled, false);
});

test('reports PNG refresh failures in the open comparison and cancels regeneration', async () => {
  const ui = setup();
  ui.send(selection('A', 1));
  ui.send({ type: 'png', requestId: ui.messages.at(-1).requestId, bytes: new Uint8Array([1]) });
  await tick();
  await ui.element('generate').dispatch('click');
  ui.element('open-zoom').dispatch('click');
  ui.send(selection('A', 2));
  const request = ui.messages.findLast((message) => message.type === 'export');
  ui.send({ type: 'export-error', requestId: request.requestId, error: '書き出し不可' });
  await tick();
  ui.runTimers();
  assert.equal(ui.element('zoom-dialog').open, true);
  assert.match(ui.element('zoom-status').textContent, /書き出し不可/);
  assert.equal(ui.element('zoom-status').dataset.error, 'true');
  assert.deepEqual(ui.qualities, [0.8]);
});

test('regenerates using the latest quality after an in-flight conversion', async () => {
  const ui = setup();
  ui.send(selection('A', 1));
  ui.send({ type: 'png', requestId: ui.messages.at(-1).requestId, bytes: new Uint8Array([1]) });
  await tick();
  ui.delayNextImage();
  const conversion = ui.element('generate').dispatch('click');
  ui.element('quality').value = '30';
  ui.element('quality').dispatch('input');
  ui.runTimers();
  ui.finishImage();
  await conversion;
  await tick();
  assert.deepEqual(ui.qualities, [0.8, 0.3]);
  assert.equal(ui.element('copy').disabled, false);
  assert.equal(ui.element('webp-size').textContent.includes('30%'), true);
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
