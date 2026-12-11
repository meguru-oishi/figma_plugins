export {};

type PluginMessage =
  | { type: 'ready' }
  | { type: 'export'; requestId: number; nodeId: string; revision: number; scale: 1 | 2 };

let revision = 0;

figma.showUI(__html__, { width: 400, height: 370, themeColors: true });

function sendSelection(): void {
  const selection = figma.currentPage.selection;
  const node = selection.length === 1 ? selection[0] : null;
  figma.ui.resize(400, node ? 700 : 370);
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
  const selection = figma.currentPage.selection;
  if (selection.length !== 1) return;
  const selected = selection[0];
  const affected = event.nodeChanges.some((change) => {
    if (change.type === 'DELETE' || !('parent' in change.node)) return true;
    let node: BaseNode | null = change.node;
    while (node) {
      if (node.id === selected.id) return true;
      node = node.parent;
    }
    node = selected.parent;
    while (node) {
      if (node.id === change.id) return true;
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
