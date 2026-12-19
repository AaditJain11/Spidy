import { parseArxivId } from '../../shared/arxiv.ts';

function init(): void {
  const parsed = parseArxivId(window.location.href);
  if (!parsed) return;
  if (document.getElementById('spidy-open-btn')) return;

  const btn = document.createElement('button');
  btn.id = 'spidy-open-btn';
  btn.type = 'button';
  btn.textContent = 'Crawl with Spidy';
  Object.assign(btn.style, {
    position: 'fixed',
    right: '18px',
    bottom: '18px',
    zIndex: '99999',
    padding: '9px 14px',
    borderRadius: '6px',
    border: '1px solid #5c3c26',
    background: '#6f4a30',
    color: '#ffffff',
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    fontSize: '13px',
    fontWeight: '600',
    cursor: 'pointer',
    boxShadow: '0 4px 12px rgba(29, 27, 23, 0.22)',
  });

  btn.addEventListener('mouseenter', () => {
    btn.style.background = '#5c3c26';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.background = '#6f4a30';
  });
  btn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'OPEN_SPIDY', paperId: parsed.full });
  });

  document.body.appendChild(btn);
}

init();
