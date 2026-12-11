export {};

type SelectionNode = {
  id: string;
  name: string;
  width: number;
  height: number;
  exportable: boolean;
};

type UiMessage =
  | { type: 'selection'; revision: number; count: number; node: SelectionNode | null }
  | { type: 'png'; requestId: number; bytes: Uint8Array }
  | { type: 'export-error'; requestId: number; error: string };

type PluginMessage =
  | { type: 'ready' }
  | { type: 'export'; requestId: number; nodeId: string; revision: number; scale: 1 | 2 };

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing UI element: #${id}`);
  return element as T;
}

const selectionText = getElement<HTMLParagraphElement>('selection');
const quality = getElement<HTMLInputElement>('quality');
const qualityValue = getElement<HTMLOutputElement>('quality-value');
const scale = getElement<HTMLSelectElement>('scale');
const generate = getElement<HTMLButtonElement>('generate');
const copy = getElement<HTMLButtonElement>('copy');
const result = getElement<HTMLDivElement>('result');
const preview = getElement<HTMLImageElement>('preview');
const size = getElement<HTMLParagraphElement>('size');
const length = getElement<HTMLParagraphElement>('length');
const dataDetails = getElement<HTMLDetailsElement>('data-details');
const dataUrl = getElement<HTMLTextAreaElement>('data-url');
const status = getElement<HTMLParagraphElement>('status');

const post = (message: PluginMessage): void => parent.postMessage({ pluginMessage: message }, '*');
let selected: SelectionNode | null = null;
let selectionCount = 0;
let revision = 0;
let generation = 0;
let nextRequestId = 0;
let activeRequest: { id: number; generation: number; quality: number } | null = null;

function setStatus(message: string, error = false): void {
  status.textContent = message;
  status.dataset.error = String(error);
}

function selectionStatus(): void {
  if (selectionCount === 0) setStatus('レイヤーを1件選択してください。', true);
  else if (selectionCount > 1) setStatus('複数のレイヤーが選択されています。1件だけ選択してください。', true);
  else if (!selected?.exportable) setStatus('このレイヤーは画像として書き出せません。', true);
  else if (activeRequest && activeRequest.generation !== generation) setStatus('選択または設定が変更されました。処理の完了後に再生成してください。');
  else setStatus('WebPを生成できます。');
}

function updateButtons(): void {
  generate.disabled = !selected?.exportable || activeRequest !== null;
  copy.disabled = !dataUrl.value || activeRequest !== null;
}

function clearResult(): void {
  generation += 1;
  dataUrl.value = '';
  preview.removeAttribute('src');
  size.textContent = '';
  length.textContent = '';
  result.hidden = true;
  updateButtons();
}

function formatDimension(value: number): string {
  return Number(value.toFixed(2)).toString();
}

async function convertToWebp(bytes: Uint8Array, imageQuality: number): Promise<string> {
  const blob = new Blob([Uint8Array.from(bytes).buffer], { type: 'image/png' });
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('PNG画像を読み込めませんでした。'));
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    if (!canvas.width || !canvas.height) throw new Error('画像のサイズが不正です。');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvasを初期化できませんでした。');
    context.drawImage(image, 0, 0);
    const output = canvas.toDataURL('image/webp', imageQuality);
    if (!output.startsWith('data:image/webp;base64,')) {
      throw new Error('この環境はWebP形式での出力に対応していません。');
    }
    return output;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function updateSelection(message: Extract<UiMessage, { type: 'selection' }>): void {
  clearResult();
  selectionCount = message.count;
  selected = message.node;
  revision = message.revision;
  if (selectionCount === 0) selectionText.textContent = '未選択';
  else if (selectionCount > 1) selectionText.textContent = `${selectionCount}件選択中`;
  else if (!selected) selectionText.textContent = '選択レイヤーのサイズを取得できません。';
  else selectionText.textContent = `${selected.name} — ${formatDimension(selected.width)} × ${formatDimension(selected.height)} px`;
  selectionStatus();
  updateButtons();
}

async function handleExport(message: Extract<UiMessage, { type: 'png' | 'export-error' }>): Promise<void> {
  const request = activeRequest;
  if (!request || request.id !== message.requestId) return;
  try {
    if (request.generation !== generation) return;
    if (message.type === 'export-error') throw new Error(message.error);
    const output = await convertToWebp(message.bytes, request.quality);
    if (request.generation !== generation) return;
    const base64 = output.slice('data:image/webp;base64,'.length);
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    const bytes = base64.length / 4 * 3 - padding;
    dataUrl.value = output;
    preview.src = output;
    size.textContent = `WebPファイルサイズ: ${bytes.toLocaleString()} bytes`;
    length.textContent = `Base64文字数: ${base64.length.toLocaleString()}`;
    result.hidden = false;
    setStatus('WebPを生成しました。');
  } catch (error) {
    if (request.generation === generation) {
      const detail = error instanceof Error ? error.message : String(error);
      setStatus(`変換に失敗しました: ${detail}`, true);
    }
  } finally {
    activeRequest = null;
    if (request.generation !== generation) selectionStatus();
    updateButtons();
  }
}

window.onmessage = (event: MessageEvent<{ pluginMessage: UiMessage }>) => {
  const message = event.data?.pluginMessage;
  if (!message) return;
  if (message.type === 'selection') updateSelection(message);
  else if (message.type === 'png' || message.type === 'export-error') void handleExport(message);
};

quality.addEventListener('input', () => {
  qualityValue.value = `${quality.value}%`;
  quality.setAttribute('aria-valuetext', qualityValue.value);
  clearResult();
  selectionStatus();
});

scale.addEventListener('change', () => {
  clearResult();
  selectionStatus();
});

generate.addEventListener('click', () => {
  if (!selected?.exportable || activeRequest) return;
  const scaleValue = Number(scale.value);
  const imageQuality = Number(quality.value) / 100;
  if ((scaleValue !== 1 && scaleValue !== 2) || !Number.isFinite(imageQuality) || imageQuality < 0.1 || imageQuality > 1) {
    setStatus('画質または解像度の設定が不正です。', true);
    return;
  }
  clearResult();
  activeRequest = { id: ++nextRequestId, generation, quality: imageQuality };
  updateButtons();
  setStatus('WebPを生成中です。');
  post({ type: 'export', requestId: activeRequest.id, nodeId: selected.id, revision, scale: scaleValue });
});

copy.addEventListener('click', async () => {
  const value = dataUrl.value;
  const currentGeneration = generation;
  if (!value) return;
  try {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(value);
      } catch (error) {
        if (generation !== currentGeneration) return;
        dataDetails.open = true;
        dataUrl.focus();
        dataUrl.select();
        if (!document.execCommand('copy')) throw error;
      }
    } else {
      dataDetails.open = true;
      dataUrl.focus();
      dataUrl.select();
      if (!document.execCommand('copy')) throw new Error('クリップボードにアクセスできません。');
    }
    if (generation === currentGeneration) setStatus('Data URLをコピーしました。');
  } catch (error) {
    if (generation === currentGeneration) {
      const detail = error instanceof Error ? error.message : String(error);
      setStatus(`コピーに失敗しました。Data URLを選択して手動でコピーしてください: ${detail}`, true);
    }
  }
});

post({ type: 'ready' });
