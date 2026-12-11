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

type PngPreview = {
  bytes: Uint8Array;
  url: string;
  width: number;
  height: number;
};

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing UI element: #${id}`);
  return element as T;
}

const selectionText = getElement<HTMLParagraphElement>('selection');
const comparison = getElement<HTMLElement>('comparison');
const pngPreview = getElement<HTMLImageElement>('png-preview');
const pngPlaceholder = getElement<HTMLElement>('png-placeholder');
const pngSize = getElement<HTMLParagraphElement>('png-size');
const webpPreview = getElement<HTMLImageElement>('webp-preview');
const webpPlaceholder = getElement<HTMLElement>('webp-placeholder');
const webpSize = getElement<HTMLParagraphElement>('webp-size');
const quality = getElement<HTMLInputElement>('quality');
const qualityValue = getElement<HTMLOutputElement>('quality-value');
const scaleInputs = document.querySelectorAll<HTMLInputElement>('input[name="scale"]');
scaleInputs.forEach((input) => { input.checked = input.value === '2'; });
const generate = getElement<HTMLButtonElement>('generate');
const copy = getElement<HTMLButtonElement>('copy');
const result = getElement<HTMLDivElement>('result');
const dimensions = getElement<HTMLParagraphElement>('dimensions');
const size = getElement<HTMLParagraphElement>('size');
const length = getElement<HTMLParagraphElement>('length');
const dataDetails = getElement<HTMLDetailsElement>('data-details');
const dataUrl = getElement<HTMLTextAreaElement>('data-url');
const status = getElement<HTMLParagraphElement>('status');
const openZoom = getElement<HTMLButtonElement>('open-zoom');
const closeZoom = getElement<HTMLButtonElement>('close-zoom');
const zoomDialog = getElement<HTMLDialogElement>('zoom-dialog');
const zoomPng = getElement<HTMLButtonElement>('zoom-png');
const zoomWebp = getElement<HTMLButtonElement>('zoom-webp');
const zoomImage = getElement<HTMLImageElement>('zoom-image');

const post = (message: PluginMessage): void => parent.postMessage({ pluginMessage: message }, '*');
let selected: SelectionNode | null = null;
let revision = 0;
let nextRequestId = 0;
let pngRequestId: number | null = null;
let png: PngPreview | null = null;
let generation = 0;
let activeConversion: { generation: number } | null = null;
let hasGenerated = false;

function setStatus(message: string, error = false): void {
  status.textContent = message;
  status.dataset.error = String(error);
}

function updateControls(): void {
  generate.disabled = !png || pngRequestId !== null || activeConversion !== null;
  generate.textContent = activeConversion?.generation === generation ? '生成中…' : hasGenerated ? 'WebPを再生成' : 'WebPを生成';
  copy.disabled = !dataUrl.value || activeConversion !== null;
  openZoom.disabled = !png;
  zoomWebp.disabled = !dataUrl.value;
}

function showZoomImage(kind: 'png' | 'webp'): void {
  if (!png || (kind === 'webp' && !dataUrl.value)) return;
  zoomImage.src = kind === 'png' ? png.url : dataUrl.value;
  zoomImage.alt = kind === 'png' ? '元画像のPNG、100%表示' : '変換後のWebP、100%表示';
  zoomPng.setAttribute('aria-pressed', String(kind === 'png'));
  zoomWebp.setAttribute('aria-pressed', String(kind === 'webp'));
}

function clearWebp(): void {
  generation += 1;
  dataUrl.value = '';
  webpPreview.removeAttribute('src');
  webpPreview.hidden = true;
  webpPlaceholder.hidden = false;
  webpPlaceholder.textContent = '未生成';
  webpSize.textContent = '';
  dimensions.textContent = '';
  size.textContent = '';
  length.textContent = '';
  result.hidden = true;
  if (zoomDialog.open) showZoomImage('png');
  updateControls();
}

function clearPng(): void {
  pngRequestId = null;
  if (zoomDialog.open) zoomDialog.close();
  zoomImage.removeAttribute('src');
  if (png) URL.revokeObjectURL(png.url);
  png = null;
  pngPreview.removeAttribute('src');
  pngPreview.hidden = true;
  pngPlaceholder.hidden = false;
  pngPlaceholder.textContent = 'PNGを取得中…';
  pngSize.textContent = '';
  clearWebp();
}

function currentScale(): 1 | 2 {
  return document.querySelector<HTMLInputElement>('input[name="scale"]:checked')?.value === '2' ? 2 : 1;
}

function requestPng(): void {
  if (!selected?.exportable) return;
  pngRequestId = ++nextRequestId;
  setStatus('元画像のPNGを取得中です。');
  updateControls();
  post({ type: 'export', requestId: pngRequestId, nodeId: selected.id, revision, scale: currentScale() });
}

function formatDimension(value: number): string {
  return Number(value.toFixed(2)).toString();
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('PNG画像を読み込めませんでした。'));
    image.src = url;
  });
  return image;
}

async function convertToWebp(bytes: Uint8Array, imageQuality: number): Promise<string> {
  const blob = new Blob([Uint8Array.from(bytes).buffer], { type: 'image/png' });
  const url = URL.createObjectURL(blob);
  try {
    const image = await loadImage(url);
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
  clearPng();
  selected = message.node;
  revision = message.revision;
  hasGenerated = false;
  comparison.hidden = message.count !== 1 || !selected?.exportable;
  if (message.count === 0) {
    selectionText.textContent = 'レイヤーを1件選択してください';
    setStatus('レイヤーを1件選択してください');
  } else if (message.count > 1) {
    selectionText.textContent = `${message.count}件選択中`;
    setStatus('複数のレイヤーが選択されています。1件だけ選択してください。', true);
  } else if (!selected) {
    selectionText.textContent = '選択レイヤーのサイズを取得できません。';
    setStatus('このレイヤーは画像として書き出せません。', true);
  } else {
    selectionText.textContent = `${selected.name} — ${formatDimension(selected.width)} × ${formatDimension(selected.height)} px`;
    if (selected.exportable) requestPng();
    else setStatus('このレイヤーは画像として書き出せません。', true);
  }
  updateControls();
}

async function handlePng(message: Extract<UiMessage, { type: 'png' | 'export-error' }>): Promise<void> {
  if (message.requestId !== pngRequestId) return;
  let url: string | null = null;
  try {
    if (message.type === 'export-error') throw new Error(message.error);
    const bytes = Uint8Array.from(message.bytes);
    url = URL.createObjectURL(new Blob([bytes.buffer], { type: 'image/png' }));
    const image = await loadImage(url);
    if (message.requestId !== pngRequestId) return;
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('画像のサイズが不正です。');
    png = { bytes, url, width: image.naturalWidth, height: image.naturalHeight };
    url = null;
    pngPreview.src = png.url;
    pngPreview.hidden = false;
    pngPlaceholder.hidden = true;
    pngSize.textContent = `${png.bytes.byteLength.toLocaleString()} bytes`;
    setStatus(activeConversion ? '前の変換処理の完了を待っています。' : 'WebPを生成できます。');
  } catch (error) {
    if (message.requestId === pngRequestId) {
      const detail = error instanceof Error ? error.message : String(error);
      pngPlaceholder.textContent = '取得失敗';
      setStatus(`PNGの取得に失敗しました: ${detail} レイヤーを再選択するか、解像度を変更してください。`, true);
    }
  } finally {
    if (url) URL.revokeObjectURL(url);
    if (message.requestId === pngRequestId) {
      pngRequestId = null;
      updateControls();
    }
  }
}

window.onmessage = (event: MessageEvent<{ pluginMessage: UiMessage }>) => {
  const message = event.data?.pluginMessage;
  if (!message) return;
  if (message.type === 'selection') updateSelection(message);
  else if (message.type === 'png' || message.type === 'export-error') void handlePng(message);
};

quality.addEventListener('input', () => {
  qualityValue.value = `${quality.value}%`;
  quality.setAttribute('aria-valuetext', qualityValue.value);
  clearWebp();
  if (png) setStatus(activeConversion ? '設定が変更されました。処理の完了後に再生成してください。' : '画質を変更しました。WebPを生成してください。');
});

scaleInputs.forEach((input) => input.addEventListener('change', () => {
  if (!input.checked) return;
  clearPng();
  requestPng();
}));

generate.addEventListener('click', async () => {
  if (!png || activeConversion) return;
  const imageQuality = Number(quality.value) / 100;
  if (!Number.isFinite(imageQuality) || imageQuality < 0.1 || imageQuality > 1) {
    setStatus('画質の設定が不正です。', true);
    return;
  }
  clearWebp();
  const source = png;
  const conversion = { generation };
  activeConversion = conversion;
  webpPlaceholder.textContent = '生成中…';
  updateControls();
  setStatus('WebPを生成中です。');
  try {
    const output = await convertToWebp(source.bytes, imageQuality);
    if (conversion.generation !== generation) return;
    const base64 = output.slice('data:image/webp;base64,'.length);
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    const bytes = base64.length / 4 * 3 - padding;
    dataUrl.value = output;
    webpPreview.src = output;
    webpPreview.hidden = false;
    webpPlaceholder.hidden = true;
    webpSize.textContent = `${bytes.toLocaleString()} bytes · 画質 ${Math.round(imageQuality * 100)}%`;
    dimensions.textContent = `画像サイズ: ${source.width} × ${source.height} px`;
    size.textContent = `WebP: ${bytes.toLocaleString()} bytes`;
    length.textContent = `Base64: ${base64.length.toLocaleString()}文字`;
    result.hidden = false;
    hasGenerated = true;
    setStatus('WebPを生成しました。');
  } catch (error) {
    if (conversion.generation === generation) {
      const detail = error instanceof Error ? error.message : String(error);
      webpPlaceholder.textContent = '生成失敗';
      setStatus(`変換に失敗しました: ${detail}`, true);
    }
  } finally {
    activeConversion = null;
    if (conversion.generation !== generation && png && pngRequestId === null) setStatus('設定または選択が変更されました。WebPを生成してください。');
    updateControls();
  }
});

openZoom.addEventListener('click', () => {
  if (!png) return;
  showZoomImage('png');
  zoomDialog.showModal();
});
closeZoom.addEventListener('click', () => zoomDialog.close());
zoomDialog.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    zoomDialog.close();
  }
});
zoomPng.addEventListener('click', () => showZoomImage('png'));
zoomWebp.addEventListener('click', () => showZoomImage('webp'));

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
