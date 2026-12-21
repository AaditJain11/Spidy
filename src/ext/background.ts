import { parseArxivId, parsePaperInput } from '../../shared/arxiv.ts';

function buildSpidyUrl(paperParam: string | null): string {
  if (paperParam) {
    return chrome.runtime.getURL(`index.html?paper=${encodeURIComponent(paperParam)}`);
  }
  return chrome.runtime.getURL('index.html');
}

function resolveParam(raw: string | undefined): string | null {
  if (!raw) return null;
  const parsed = parsePaperInput(raw);
  if (!parsed) return null;
  return parsed.kind === 'arxiv' ? parsed.parsed.full : parsed.url;
}

chrome.action.onClicked.addListener((tab) => {
  const param = resolveParam(tab.url);
  void chrome.tabs.create({ url: buildSpidyUrl(param) });
});

chrome.omnibox.onInputEntered.addListener((text, disposition) => {
  const param = resolveParam(text);
  const url = buildSpidyUrl(param);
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
