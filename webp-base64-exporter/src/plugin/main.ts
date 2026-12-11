export {};

type PluginMessage =
  | { type: 'ready' }
  | { type: 'comparison'; open: boolean; nodeId: string; revision: number; width: number; animate: boolean }
  | { type: 'export'; requestId: number; nodeId: string; revision: number; scale: 1 | 2 };

let revision = 0;
let selectedRootId: string | null = null;
let comparisonWidth: number | null = null;
let resizeTimer: ReturnType<typeof setTimeout> | null = null;
const relatedNodeIds = new Set<string>();

figma.showUI(__html__, { width: 400, height: 370, themeColors: true });

function stopResizeAnimation(): void {
  if (resizeTimer !== null) clearTimeout(resizeTimer);
  resizeTimer = null;
}

function sendSelection(): void {
  const selection = figma.currentPage.selection;
  const node = selection.length === 1 ? selection[0] : null;
  if (node?.id !== selectedRootId) {
    stopResizeAnimation();
    comparisonWidth = null;
  }
  selectedRootId = node?.id ?? null;
  relatedNodeIds.clear();
  if (node) {
    let ancestor: BaseNode | null = node;
    while (ancestor) {
      relatedNodeIds.add(ancestor.id);
      ancestor = ancestor.parent;
    }
    const pending: SceneNode[] = [node];
    while (pending.length > 0) {
      const current = pending.pop();
      if (!current) continue;
      relatedNodeIds.add(current.id);
      if ('children' in current) {
        for (const child of current.children) pending.push(child);
      }
    }
  }
  figma.ui.resize(comparisonWidth ?? 400, node ? 700 : 370);
  figma.ui.postMessage({
    type: 'selection',
    revision,
    count: selection.length,
    node: node && 'width' in node && 'height' in node
      ? {
          id: node.id,
          name: node.name,
          width: node.width,
          height: node.height,
          exportable: 'exportAsync' in node && typeof node.exportAsync === 'function',
        }
      : null,
  });
}

figma.on('selectionchange', () => {
  revision += 1;
  sendSelection();
});

function handleNodeChanges(event: NodeChangeEvent): void {
  if (!selectedRootId) return;
  const affected = event.nodeChanges.some((change) => {
    if (relatedNodeIds.has(change.node.id)) return true;
    if (change.type === 'DELETE' || !('parent' in change.node)) return false;
    let node: BaseNode | null = change.node.parent;
    while (node) {
      if (node.id === selectedRootId) return true;
      node = node.parent;
    }
    return false;
  });
  if (affected) {
    revision += 1;
    sendSelection();
  }
}

let watchedPage = figma.currentPage;
watchedPage.on('nodechange', handleNodeChanges);
figma.on('currentpagechange', () => {
  watchedPage.off('nodechange', handleNodeChanges);
  watchedPage = figma.currentPage;
  watchedPage.on('nodechange', handleNodeChanges);
  revision += 1;
  sendSelection();
});
figma.on('stylechange', () => {
  if (figma.currentPage.selection.length !== 1) return;
  revision += 1;
  sendSelection();
});

figma.ui.onmessage = async (message: PluginMessage) => {
  if (message.type === 'ready') {
    sendSelection();
    return;
  }
  if (message.type === 'comparison') {
    const selection = figma.currentPage.selection;
    if (message.open && (selection.length !== 1 || selection[0].id !== message.nodeId || revision !== message.revision)) return;
    if (message.open && (!Number.isFinite(message.width) || message.width < 70 || message.width > 800)) return;
    stopResizeAnimation();
    if (!message.open && message.animate && comparisonWidth !== null && comparisonWidth !== 400) {
      const startWidth = comparisonWidth;
      let step = 0;
      const animate = (): void => {
        step += 1;
        const progress = step / 9;
        comparisonWidth = Math.round(startWidth + (400 - startWidth) * (1 - (1 - progress) ** 3));
        figma.ui.resize(comparisonWidth, figma.currentPage.selection.length === 1 ? 700 : 370);
        if (step < 9) resizeTimer = setTimeout(animate, 20);
        else {
          comparisonWidth = null;
          resizeTimer = null;
        }
      };
      resizeTimer = setTimeout(animate, 20);
      return;
    }
    comparisonWidth = message.open ? Math.round(message.width) : null;
    figma.ui.resize(comparisonWidth ?? 400, selection.length === 1 ? 700 : 370);
    return;
  }
  if (message.type !== 'export') return;

  const node = figma.currentPage.selection[0];
  if (
    figma.currentPage.selection.length !== 1 ||
    !node || node.id !== message.nodeId || revision !== message.revision ||
    !('exportAsync' in node) || typeof node.exportAsync !== 'function' ||
    (message.scale !== 1 && message.scale !== 2)
  ) {
    figma.ui.postMessage({ type: 'export-error', requestId: message.requestId, error: '選択レイヤーを確認して、もう一度お試しください。' });
    return;
  }

  try {
    const bytes = await node.exportAsync({
      format: 'PNG',
      constraint: { type: 'SCALE', value: message.scale },
    });
    if (revision !== message.revision || figma.currentPage.selection.length !== 1 || figma.currentPage.selection[0].id !== node.id) {
      figma.ui.postMessage({ type: 'export-error', requestId: message.requestId, error: '選択が変更されたため、書き出しを中止しました。' });
      return;
    }
    figma.ui.postMessage({ type: 'png', requestId: message.requestId, bytes });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    figma.ui.postMessage({ type: 'export-error', requestId: message.requestId, error: `PNGを書き出せませんでした: ${detail}` });
  }
};
