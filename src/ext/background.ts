import { parseArxivId } from '../../shared/arxiv.ts';

function buildSpidyUrl(paperId: string | null): string {
  if (paperId) {
    return chrome.runtime.getURL(`index.html?paper=${encodeURIComponent(paperId)}`);
  }
  return chrome.runtime.getURL('index.html');
}

chrome.action.onClicked.addListener((tab) => {
  const parsed = tab.url ? parseArxivId(tab.url) : null;
  void chrome.tabs.create({ url: buildSpidyUrl(parsed ? parsed.full : null) });
});

chrome.omnibox.onInputEntered.addListener((text, disposition) => {
  const parsed = parseArxivId(text);
  const url = buildSpidyUrl(parsed ? parsed.full : null);
  if (disposition === 'currentTab') {
    void chrome.tabs.update({ url });
  } else {
    void chrome.tabs.create({ url });
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (
    msg &&
    typeof msg === 'object' &&
    'type' in msg &&
    (msg as { type: unknown }).type === 'OPEN_SPIDY'
  ) {
    const rawId = (msg as { paperId?: unknown }).paperId;
    const parsed = typeof rawId === 'string' ? parseArxivId(rawId) : null;
    void chrome.tabs.create({ url: buildSpidyUrl(parsed ? parsed.full : null) });
  }
});
