export {};

type SelectionNode = {
    id: string;
    name: string;
    width: number;
    height: number;
    exportable: boolean;
};

type UiMessage = { type: "selection"; revision: number; count: number; node: SelectionNode | null } | { type: "png"; requestId: number; bytes: Uint8Array } | { type: "export-error"; requestId: number; error: string };

type PluginMessage = { type: "ready" } | { type: "comparison"; open: boolean; nodeId: string; revision: number; width: number; animate: boolean } | { type: "export"; requestId: number; nodeId: string; revision: number; scale: 1 | 2 };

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

const selectionText = getElement<HTMLParagraphElement>("selection");
const comparison = getElement<HTMLElement>("comparison");
const pngPreview = getElement<HTMLImageElement>("png-preview");
const pngPlaceholder = getElement<HTMLElement>("png-placeholder");
const pngSize = getElement<HTMLParagraphElement>("png-size");
const webpPreview = getElement<HTMLImageElement>("webp-preview");
const webpPlaceholder = getElement<HTMLElement>("webp-placeholder");
const webpSize = getElement<HTMLParagraphElement>("webp-size");
const quality = getElement<HTMLInputElement>("quality");
const qualityValue = getElement<HTMLOutputElement>("quality-value");
const maxWidthInput = getElement<HTMLInputElement>("max-width");
const scaleInputs = document.querySelectorAll<HTMLInputElement>('input[name="scale"]');
scaleInputs.forEach((input) => {
    input.checked = input.value === "2";
});
const generate = getElement<HTMLButtonElement>("generate");
const copy = getElement<HTMLButtonElement>("copy");
const download = getElement<HTMLButtonElement>("download");
const result = getElement<HTMLDivElement>("result");
const dimensions = getElement<HTMLParagraphElement>("dimensions");
const size = getElement<HTMLParagraphElement>("size");
const length = getElement<HTMLParagraphElement>("length");
const dataDetails = getElement<HTMLDetailsElement>("data-details");
const dataUrl = getElement<HTMLTextAreaElement>("data-url");
const status = getElement<HTMLParagraphElement>("status");
const openZoom = getElement<HTMLButtonElement>("open-zoom");
const closeZoom = getElement<HTMLButtonElement>("close-zoom");
const zoomDialog = getElement<HTMLDialogElement>("zoom-dialog");
const zoomPng = getElement<HTMLButtonElement>("zoom-png");
const zoomWebp = getElement<HTMLButtonElement>("zoom-webp");
const zoomFit = getElement<HTMLButtonElement>("zoom-fit");
const zoomRange = getElement<HTMLInputElement>("zoom-range");
const zoomValue = getElement<HTMLOutputElement>("zoom-value");
const zoomFitValue = getElement<HTMLSpanElement>("zoom-fit-value");
const zoomViewport = getElement<HTMLDivElement>("zoom-viewport");
const zoomImage = getElement<HTMLImageElement>("zoom-image");
const zoomStatus = getElement<HTMLParagraphElement>("zoom-status");

const post = (message: PluginMessage): void => parent.postMessage({ pluginMessage: message }, "*");
let selected: SelectionNode | null = null;
let revision = 0;
let nextRequestId = 0;
let pngRequestId: number | null = null;
let png: PngPreview | null = null;
let generation = 0;
let activeConversion: { generation: number } | null = null;
let hasGenerated = false;
let autoGenerationPending = false;
let qualityTimer: ReturnType<typeof setTimeout> | null = null;
let zoomKind: "png" | "webp" = "png";
let zoomScroll: { left: number; top: number } | null = null;
let closeTimer: ReturnType<typeof setTimeout> | null = null;
let openingFrame: number | null = null;

function setStatus(message: string, error = false): void {
    status.textContent = message;
    status.dataset.error = String(error);
    zoomStatus.textContent = message;
    zoomStatus.dataset.error = String(error);
}

function updateControls(): void {
    generate.disabled = !png || pngRequestId !== null || activeConversion !== null || autoGenerationPending;
    generate.textContent = activeConversion?.generation === generation ? "生成中…" : hasGenerated ? "WebPを再生成" : "WebPを生成";
    copy.disabled = !dataUrl.value || activeConversion !== null;
    download.disabled = !dataUrl.value || activeConversion !== null;
    openZoom.disabled = !png;
    zoomPng.disabled = !png;
    zoomWebp.disabled = !dataUrl.value;
    zoomFit.disabled = !png;
    zoomRange.disabled = !png;
}

function showZoomImage(kind: "png" | "webp"): void {
    zoomKind = kind;
    const src = kind === "png" ? png?.url : dataUrl.value;
    zoomImage.hidden = !src;
    if (src) zoomImage.src = src;
    else zoomImage.removeAttribute("src");
    zoomImage.alt = kind === "png" ? "元画像のPNG" : "変換後のWebP";
    zoomPng.setAttribute("aria-pressed", String(kind === "png"));
    zoomWebp.setAttribute("aria-pressed", String(kind === "webp"));
}

function updateZoomScale(): void {
    if (!png) return;
    if (zoomViewport.dataset.mode === "fit") {
        if (!zoomViewport.clientWidth || !zoomViewport.clientHeight) return;
        const fit = Math.min(1, zoomViewport.clientWidth / png.width, zoomViewport.clientHeight / png.height) * 100;
        const fitPercent = Math.floor(fit * 100) / 100;
        zoomRange.value = String(Math.max(10, Math.min(100, Math.round(fit / 10) * 10)));
        zoomFitValue.textContent = `全体表示: ${fitPercent}%`;
        zoomImage.style.width = "";
    } else {
        zoomFitValue.textContent = "";
        zoomImage.style.width = `${(png.width * Number(zoomRange.value)) / 100}px`;
    }
    zoomValue.value = `${zoomRange.value}%`;
    zoomRange.setAttribute("aria-valuetext", zoomValue.value);
}

function setZoomMode(mode: "fit" | "custom"): void {
    zoomViewport.dataset.mode = mode;
    zoomFit.setAttribute("aria-pressed", String(mode === "fit"));
    updateZoomScale();
}

function closeZoomDialog(immediate = false): void {
    if (!zoomDialog.open) return;
    if (openingFrame !== null) {
        window.cancelAnimationFrame(openingFrame);
        openingFrame = null;
    }
    zoomDialog.classList.remove("is-opening");
    if (closeTimer !== null) {
        if (!immediate) return;
        clearTimeout(closeTimer);
        closeTimer = null;
    }
    const animate = !immediate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (animate) {
        zoomDialog.classList.add("is-closing");
        closeTimer = setTimeout(() => {
            closeTimer = null;
            zoomDialog.close();
            zoomDialog.classList.remove("is-closing");
        }, 220);
    } else {
        zoomDialog.close();
        zoomDialog.classList.remove("is-closing");
    }
    zoomScroll = null;
    if (selected) post({ type: "comparison", open: false, nodeId: selected.id, revision, width: 400, animate });
}

function clearWebp(): void {
    generation += 1;
    dataUrl.value = "";
    webpPreview.removeAttribute("src");
    webpPreview.hidden = true;
    webpPlaceholder.hidden = false;
    webpPlaceholder.textContent = "未生成";
    webpSize.textContent = "";
    dimensions.textContent = "";
    size.textContent = "";
    length.textContent = "";
    result.hidden = true;
    if (zoomDialog.open) showZoomImage(zoomKind);
    updateControls();
}

function clearPng(keepComparison = false): void {
    pngRequestId = null;
    if (keepComparison && zoomDialog.open && !zoomImage.hidden) {
        zoomScroll = { left: zoomViewport.scrollLeft, top: zoomViewport.scrollTop };
    }
    if (!keepComparison) closeZoomDialog(true);
    zoomImage.removeAttribute("src");
    if (png) URL.revokeObjectURL(png.url);
    png = null;
    pngPreview.removeAttribute("src");
    pngPreview.hidden = true;
    pngPlaceholder.hidden = false;
    pngPlaceholder.textContent = "PNGを取得中…";
    pngSize.textContent = "";
    clearWebp();
}

function currentScale(): 1 | 2 {
    return document.querySelector<HTMLInputElement>('input[name="scale"]:checked')?.value === "2" ? 2 : 1;
}

function requestPng(): void {
    if (!selected?.exportable) return;
    pngRequestId = ++nextRequestId;
    setStatus("元画像のPNGを取得中です。");
    updateControls();
    post({ type: "export", requestId: pngRequestId, nodeId: selected.id, revision, scale: currentScale() });
}

function formatDimension(value: number): string {
    return Number(value.toFixed(2)).toString();
}

async function loadImage(url: string): Promise<HTMLImageElement> {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("PNG画像を読み込めませんでした。"));
        image.src = url;
    });
    return image;
}

async function convertToWebp(bytes: Uint8Array, imageQuality: number, maxWidth?: number): Promise<{ dataUrl: string; width: number; height: number }> {
    const blob = new Blob([Uint8Array.from(bytes).buffer], { type: "image/png" });
    const url = URL.createObjectURL(blob);

    try {
        const image = await loadImage(url);
        const { naturalWidth, naturalHeight } = image;
        if (!naturalWidth || !naturalHeight) throw new Error("画像のサイズが不正です。");

        const canvas = document.createElement("canvas");
        canvas.width = Math.min(naturalWidth, maxWidth ?? naturalWidth);
        canvas.height = Math.max(1, Math.round((naturalHeight * canvas.width) / naturalWidth));

        const context = canvas.getContext("2d");
        if (!context) throw new Error("Canvasを初期化できませんでした。");

        context.drawImage(image, 0, 0, canvas.width, canvas.height);

        const output = canvas.toDataURL("image/webp", imageQuality);
        if (!output.startsWith("data:image/webp;base64,")) {
            throw new Error("この環境はWebP形式での出力に対応していません。");
        }

        return { dataUrl: output, width: canvas.width, height: canvas.height };
    } finally {
        URL.revokeObjectURL(url);
    }
}

function updateSelection(message: Extract<UiMessage, { type: "selection" }>): void {
    const sameNode = !!selected && !!message.node && selected.id === message.node.id && selected.exportable && message.node.exportable && message.count === 1;
    const regenerate = sameNode && (hasGenerated || activeConversion?.generation === generation || autoGenerationPending);
    if (!sameNode) {
        cancelAutoGeneration();
        hasGenerated = false;
    }
    clearPng(sameNode);
    selected = message.node;
    revision = message.revision;
    comparison.hidden = message.count !== 1 || !selected?.exportable;
    if (message.count === 0) {
        selectionText.textContent = "レイヤーを選択してください";
        setStatus("");
    } else if (message.count > 1) {
        selectionText.textContent = `${message.count}件選択中`;
        setStatus("複数のレイヤーが選択されています。1件だけ選択してください。", true);
    } else if (!selected) {
        selectionText.textContent = "選択レイヤーのサイズを取得できません。";
        setStatus("このレイヤーは画像として書き出せません。", true);
    } else {
        selectionText.textContent = `${selected.name} — ${formatDimension(selected.width)} × ${formatDimension(selected.height)} px`;
        if (selected.exportable) requestPng();
        else setStatus("このレイヤーは画像として書き出せません。", true);
    }
    if (regenerate) queueAutoGeneration(0);
    if (sameNode && zoomDialog.open && closeTimer === null) resizeComparison();
    updateControls();
}

async function handlePng(message: Extract<UiMessage, { type: "png" | "export-error" }>): Promise<void> {
    if (message.requestId !== pngRequestId) return;
    let url: string | null = null;
    try {
        if (message.type === "export-error") throw new Error(message.error);
        const bytes = Uint8Array.from(message.bytes);
        url = URL.createObjectURL(new Blob([bytes.buffer], { type: "image/png" }));
        const image = await loadImage(url);
        if (message.requestId !== pngRequestId) return;
        if (!image.naturalWidth || !image.naturalHeight) throw new Error("画像のサイズが不正です。");
        png = { bytes, url, width: image.naturalWidth, height: image.naturalHeight };
        updateZoomScale();
        url = null;
        pngPreview.src = png.url;
        pngPreview.hidden = false;
        pngPlaceholder.hidden = true;
        pngSize.textContent = `${png.bytes.byteLength.toLocaleString()} bytes`;
        if (zoomDialog.open) showZoomImage(zoomKind);
        setStatus(autoGenerationPending ? "WebPを更新中です。" : activeConversion ? "前の変換処理の完了を待っています。" : "WebPを生成できます。");
    } catch (error) {
        if (message.requestId === pngRequestId) {
            const detail = error instanceof Error ? error.message : String(error);
            cancelAutoGeneration();
            pngPlaceholder.textContent = "取得失敗";
            setStatus(`PNGの取得に失敗しました: ${detail} レイヤーを再選択するか、解像度を変更してください。`, true);
        }
    } finally {
        if (url) URL.revokeObjectURL(url);
        if (message.requestId === pngRequestId) {
            pngRequestId = null;
            updateControls();
            startAutoGeneration();
        }
    }
}

window.onmessage = (event: MessageEvent<{ pluginMessage: UiMessage }>) => {
    const message = event.data?.pluginMessage;
    if (!message) return;
    if (message.type === "selection") updateSelection(message);
    else if (message.type === "png" || message.type === "export-error") void handlePng(message);
};

quality.addEventListener("input", () => {
    qualityValue.value = `${quality.value}%`;
    quality.setAttribute("aria-valuetext", qualityValue.value);
    clearWebp();
    if (selected?.exportable && (png || pngRequestId !== null)) {
        queueAutoGeneration(250);
        setStatus("画質を変更しました。WebPを更新します。");
    }
});

maxWidthInput.addEventListener("input", () => {
    cancelAutoGeneration();
    clearWebp();

    if (!maxWidthInput.validity.valid) {
        maxWidthInput.setAttribute("aria-invalid", "true");
        setStatus("最大幅は1以上の整数で入力してください。", true);
        return;
    }

    maxWidthInput.removeAttribute("aria-invalid");

    if (selected?.exportable && (png || pngRequestId !== null)) {
        queueAutoGeneration(250);
        setStatus("最大幅を変更しました。WebPを更新します。");
    }
});

scaleInputs.forEach((input) =>
    input.addEventListener("change", () => {
        if (!input.checked) return;
        const regenerate = hasGenerated || activeConversion?.generation === generation || autoGenerationPending;
        clearPng();
        requestPng();
        if (regenerate) queueAutoGeneration(0);
    }),
);

function cancelAutoGeneration(): void {
    if (qualityTimer !== null) clearTimeout(qualityTimer);
    qualityTimer = null;
    autoGenerationPending = false;
}

function queueAutoGeneration(delay: number): void {
    if (qualityTimer !== null) clearTimeout(qualityTimer);
    autoGenerationPending = true;
    qualityTimer = setTimeout(() => {
        qualityTimer = null;
        startAutoGeneration();
    }, delay);
    updateControls();
}

function startAutoGeneration(): void {
    if (!autoGenerationPending || qualityTimer !== null || !png || pngRequestId !== null || activeConversion) return;
    autoGenerationPending = false;
    void generateWebp();
}

async function generateWebp(): Promise<void> {
    if (!png || activeConversion) return;
    const imageQuality = Number(quality.value) / 100;
    if (!Number.isFinite(imageQuality) || imageQuality < 0.1 || imageQuality > 1) {
        setStatus("画質の設定が不正です。", true);
        updateControls();
        return;
    }

    if (!maxWidthInput.validity.valid) {
        maxWidthInput.setAttribute("aria-invalid", "true");
        setStatus("最大幅は1以上の整数で入力してください。", true);
        updateControls();
        return;
    }

    const maxWidth = maxWidthInput.value === "" ? undefined : maxWidthInput.valueAsNumber;

    clearWebp();
    const source = png;
    const conversion = { generation };
    activeConversion = conversion;
    webpPlaceholder.textContent = "生成中…";
    updateControls();
    setStatus("WebPを生成中です。");
    try {
        const { dataUrl: output, width, height } = await convertToWebp(source.bytes, imageQuality, maxWidth);
        if (conversion.generation !== generation) return;
        const base64 = output.slice("data:image/webp;base64,".length);
        const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
        const bytes = (base64.length / 4) * 3 - padding;
        dataUrl.value = output;
        webpPreview.src = output;
        webpPreview.hidden = false;
        webpPlaceholder.hidden = true;
        webpSize.textContent = `${bytes.toLocaleString()} bytes · 画質 ${Math.round(imageQuality * 100)}%`;
        dimensions.textContent = `画像サイズ: ${width} × ${height} px`;
        size.textContent = `WebP: ${bytes.toLocaleString()} bytes`;
        length.textContent = `Base64: ${base64.length.toLocaleString()}文字`;
        result.hidden = false;
        hasGenerated = true;
        if (zoomDialog.open) showZoomImage(zoomKind);
        setStatus("WebPを生成しました。");
    } catch (error) {
        if (conversion.generation === generation) {
            const detail = error instanceof Error ? error.message : String(error);
            webpPlaceholder.textContent = "生成失敗";
            setStatus(`変換に失敗しました: ${detail}`, true);
        }
    } finally {
        activeConversion = null;
        updateControls();
        startAutoGeneration();
    }
}

generate.addEventListener("click", () => {
    cancelAutoGeneration();
    return generateWebp();
});

function resizeComparison(): void {
    if (!selected) return;
    const screenWidth = window.screen.availWidth;
    const width = screenWidth > 0 ? Math.max(70, Math.min(800, screenWidth - 80)) : 800;
    post({ type: "comparison", open: true, nodeId: selected.id, revision, width, animate: false });
}

openZoom.addEventListener("click", () => {
    if (!png || !selected) return;
    showZoomImage("png");
    const animate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (animate) zoomDialog.classList.add("is-opening");
    zoomDialog.showModal();
    setZoomMode("fit");
    resizeComparison();
    if (animate) {
        openingFrame = window.requestAnimationFrame(() => {
            openingFrame = null;
            zoomDialog.classList.remove("is-opening");
        });
    }
});
closeZoom.addEventListener("click", () => closeZoomDialog());
zoomDialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
        event.preventDefault();
        closeZoomDialog();
    }
});
zoomPng.addEventListener("click", () => showZoomImage("png"));
zoomWebp.addEventListener("click", () => showZoomImage("webp"));
zoomFit.addEventListener("click", () => setZoomMode("fit"));
zoomRange.addEventListener("input", () => setZoomMode("custom"));
window.addEventListener("resize", () => {
    if (zoomDialog.open && zoomViewport.dataset.mode === "fit") updateZoomScale();
});
zoomImage.addEventListener("load", () => {
    if (!zoomScroll || zoomImage.hidden) return;
    zoomViewport.scrollLeft = zoomScroll.left;
    zoomViewport.scrollTop = zoomScroll.top;
    zoomScroll = null;
});

download.addEventListener("click", () => {
    if (!dataUrl.value || !selected || activeConversion) return;
    const filename =
        Array.from(selected.name, (char) => (char.charCodeAt(0) < 32 ? "_" : char))
            .join("")
            .replace(/[\\/:*?"<>|]/g, "_")
            .trim()
            .replace(/[. ]+$/g, "") || "image";
    const anchor = document.createElement("a");
    try {
        anchor.href = dataUrl.value;
        anchor.download = `${filename}.webp`;
        document.body.appendChild(anchor);
        anchor.click();
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        setStatus(`ダウンロードに失敗しました: ${detail}`, true);
    } finally {
        anchor.remove();
    }
});

copy.addEventListener("click", async () => {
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
                if (!document.execCommand("copy")) throw error;
            }
        } else {
            dataDetails.open = true;
            dataUrl.focus();
            dataUrl.select();
            if (!document.execCommand("copy")) throw new Error("クリップボードにアクセスできません。");
        }
        if (generation === currentGeneration) setStatus("Data URLをコピーしました。");
    } catch (error) {
        if (generation === currentGeneration) {
            const detail = error instanceof Error ? error.message : String(error);
            setStatus(`コピーに失敗しました。Data URLを選択して手動でコピーしてください: ${detail}`, true);
        }
    }
});

post({ type: "ready" });
