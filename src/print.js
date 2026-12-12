const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const BASE = `
@page{size:80mm auto;margin:4mm}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:#000}
body{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.35;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.t{width:72mm;margin:0 auto}
.c{text-align:center}.b{font-weight:700}.m{font-size:11px}.lg{font-size:18px}
.hr{border-top:1px dashed #000;margin:6px 0}
.row{display:flex;justify-content:space-between;gap:8px}
.it{display:flex;gap:6px;margin:4px 0;font-size:13px}
.q{font-weight:700;min-width:24px}
.note{border:1px solid #000;padding:4px;margin-top:6px;font-weight:700;white-space:pre-wrap}
.rm{display:inline-block;border:1px solid #000;padding:1px 4px;margin-top:2px;font-weight:700;font-size:12px;letter-spacing:.02em}
.big{font-size:24px;font-weight:700}
`;

function printHtml(body, extraCss = '', title = 'Imprimir') {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:80mm;height:100mm;border:0;opacity:0;pointer-events:none;';
  document.body.appendChild(frame);

  const doc = frame.contentWindow?.document;
  if (!doc) { frame.remove(); return; }

  doc.open();
  doc.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${BASE}${extraCss}</style></head><body>${body}</body></html>`);
  doc.close();

  setTimeout(() => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch { /* el navegador puede bloquear la impresión */ }
    setTimeout(() => frame.remove(), 60000);
  }, 120);
}

const fmtTime = iso => {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
};
const fmtDate = iso => {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString('es-AR');
};

export function printKitchenTicket({ order, localName }) {
  const table = order?.tables?.number ?? order?.table_number ?? '';
  const items = order?.order_items || order?.items || [];
  const totalItems = items.reduce((s, i) => s + (Number(i.qty) || 0), 0);
  const short = String(order?.id || '').slice(0, 6).toUpperCase();
  const created = order?.created_at || new Date().toISOString();

  const body = `<div class="t">
    <div class="c">
      <div class="lg b">${esc(localName || 'Cocina')}</div>
      <div class="m">COMANDA DE COCINA</div>
    </div>
    <div class="hr"></div>
    <div class="row b"><span class="big">MESA ${esc(table)}</span><span>${esc(fmtTime(created))}</span></div>
    <div class="row m"><span>Pedido ${esc(short)}</span><span>${totalItems} ${totalItems === 1 ? 'ítem' : 'ítems'}</span></div>
    <div class="hr"></div>
    ${items.map(i => `<div class="it"><span class="q">${esc(i.qty)}×</span><div><span>${esc(i.name)}</span>${(i.removed || []).length ? `<div class="rm">SIN ${(i.removed || []).map(r => esc(r.name)).join(' · ')}</div>` : ''}</div></div>`).join('')}
    ${order?.note ? `<div class="note">NOTA: ${esc(order.note)}</div>` : ''}
    <div class="hr"></div>
    <div class="c m">${esc(fmtDate(created))}</div>
  </div>`;

  printHtml(body, '', `Comanda mesa ${table}`);
}

export function printQr({ svg, url, table, localName }) {
  const body = `<div class="t c">
    <div class="lg b">${esc(localName || '')}</div>
    <div class="b">Mesa ${esc(table)}</div>
    <div class="qr" style="margin:4mm 0">${svg}</div>
    <div class="b">Escaneá para ver el menú y pedir</div>
    <div class="m" style="margin-top:2mm;word-break:break-all">${esc(url)}</div>
  </div>`;
  printHtml(body, '.qr svg{width:60mm;height:60mm}', `QR mesa ${table}`);
}
