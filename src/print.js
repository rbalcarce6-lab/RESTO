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

function printHtml(body, extraCss = '', title = 'Imprimir', head = '') {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:100mm;height:150mm;border:0;opacity:0;pointer-events:none;';
  document.body.appendChild(frame);

  const win = frame.contentWindow;
  const doc = win?.document;
  if (!doc) { frame.remove(); return; }

  doc.open();
  doc.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(title)}</title>${head}<style>${BASE}${extraCss}</style></head><body>${body}</body></html>`);
  doc.close();

  // Espera a que carguen las imágenes (logo) y las fuentes antes de abrir la impresión,
  // con un tope de tiempo para no bloquear si algo falla.
  const waitAssets = () => {
    const tasks = [];
    try { if (doc.fonts?.ready) tasks.push(doc.fonts.ready.catch(() => {})); } catch { /* sin FontFaceSet */ }
    for (const img of Array.from(doc.images || [])) {
      if (img.complete) continue;
      tasks.push(new Promise(res => {
        img.addEventListener('load', res, { once: true });
        img.addEventListener('error', res, { once: true });
      }));
    }
    if (!tasks.length) return Promise.resolve();
    return Promise.race([Promise.all(tasks), new Promise(res => setTimeout(res, 2500))]);
  };

  waitAssets().then(() => setTimeout(() => {
    try {
      win?.focus();
      win?.print();
    } catch { /* el navegador puede bloquear la impresión */ }
    setTimeout(() => frame.remove(), 60000);
  }, 80));
}

const FALLBACK_BRAND = '#1f2937';
function parseColor(color) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map(x => x + x).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

// Paleta derivada del color de marca del local, para la vista previa y la impresión.
export function brandPalette(color) {
  const [r, g, b] = parseColor(color) || parseColor(FALLBACK_BRAND);
  const hex = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  return {
    color: hex,
    rgb: `${r},${g},${b}`,
    soft: `rgba(${r},${g},${b},.09)`,
    line: `rgba(${r},${g},${b},.24)`
  };
}

// Monograma para el QR cuando el local todavía no subió logo.
export function monogram(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'QR';
  if (words.length === 1) return words[0].slice(0, 2).toLocaleUpperCase('es');
  return (words[0][0] + words[1][0]).toLocaleUpperCase('es');
}

// Achica el nombre en la tarjeta si es muy largo.
export function qrNameSize(name) {
  const n = String(name || '').trim().length;
  return n > 26 ? 'sm' : n > 16 ? 'md' : '';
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

const QR_CARD_CSS = `
@page{size:100mm 150mm;margin:0}
html,body{width:100mm;height:150mm;overflow:hidden}
body{font-family:'DM Sans','Segoe UI',Arial,sans-serif;font-size:3.2mm;line-height:1.35;color:#241f1a;background:#fbf7f0}
.qcard{width:100mm;height:150mm;padding:5mm 6mm 4.8mm;background:#fbf7f0;display:flex;flex-direction:column;align-items:center;position:relative;page-break-inside:avoid;break-inside:avoid}
.qcard-head{width:100%;flex:none;background:var(--brand);color:#fff;border-radius:4.5mm;padding:4mm 4mm 4.2mm;text-align:center;position:relative;overflow:hidden}
.qcard-head:before{content:"";position:absolute;width:34mm;height:34mm;border-radius:50%;background:rgba(255,255,255,.08);top:-18mm;left:-10mm}
.qcard-head:after{content:"";position:absolute;width:26mm;height:26mm;border-radius:50%;background:rgba(255,255,255,.07);bottom:-15mm;right:-7mm}
.qcard-logo{position:relative;z-index:1;width:18mm;height:18mm;margin:0 auto;border-radius:50%;background:#fff;overflow:hidden;display:flex;align-items:center;justify-content:center;box-shadow:0 1mm 3mm rgba(0,0,0,.2)}
.qcard-logo img{display:block;width:100%;height:100%;object-fit:contain;padding:1.3mm}
.qcard-mono{font-family:'Cormorant Garamond',Georgia,serif;font-weight:700;font-size:9.2mm;line-height:1;color:var(--brand);letter-spacing:.01em}
.qcard-kicker{position:relative;z-index:1;margin-top:2.2mm;font-size:2.25mm;font-weight:700;letter-spacing:.32em;text-transform:uppercase;opacity:.85;line-height:1}
.qcard-name{position:relative;z-index:1;margin-top:1.1mm;font-family:'Cormorant Garamond',Georgia,serif;font-weight:700;font-size:7.4mm;line-height:1.02;letter-spacing:.005em}
.qcard-name.md{font-size:6.2mm}
.qcard-name.sm{font-size:5.3mm}
.qcard-table{position:relative;z-index:2;flex:none;margin-top:-4.2mm;display:inline-flex;align-items:baseline;gap:2mm;padding:1.4mm 5.5mm 1.6mm;background:#fff;border:.35mm solid var(--brand-line);border-radius:99mm;box-shadow:0 .8mm 2.2mm rgba(0,0,0,.12)}
.qcard-table span{font-size:2.35mm;font-weight:700;letter-spacing:.22em;text-transform:uppercase;color:var(--brand)}
.qcard-table b{font-family:'Cormorant Garamond',Georgia,serif;font-size:6.6mm;line-height:1;font-weight:700;color:#241f1a}
.qcard-qr{flex:none;margin-top:3.5mm;padding:2.8mm;background:#fff;border:.35mm solid var(--brand-line);border-radius:4.5mm;box-shadow:0 1.2mm 4mm rgba(36,31,26,.10)}
.qcard-qr svg{width:48mm;height:48mm;display:block;shape-rendering:crispEdges}
.qcard-scan{flex:none;margin-top:3.4mm;font-size:4.05mm;font-weight:700;line-height:1.2;color:#241f1a;text-align:center}
.qcard-sub{flex:none;margin-top:.8mm;font-size:2.85mm;line-height:1.25;color:#6b6257;text-align:center;letter-spacing:.02em}
.qcard-foot{flex:none;margin-top:auto;width:100%;display:flex;flex-direction:column;align-items:center;gap:2.1mm;padding-top:2.5mm}
.qcard-orn{display:flex;align-items:center;width:100%}
.qcard-orn:before,.qcard-orn:after{content:"";flex:1;height:.25mm;background:var(--brand-line)}
.qcard-orn i{display:block;width:1.5mm;height:1.5mm;margin:0 2.2mm;background:var(--brand);transform:rotate(45deg);border-radius:.3mm;opacity:.8}
.qcard-url{max-width:100%;font-size:2.8mm;line-height:1.25;font-weight:500;color:#5b5349;background:rgba(36,31,26,.05);border-radius:2mm;padding:1.4mm 2.8mm;word-break:break-all;text-align:center}
`;

const QR_CARD_HEAD = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=DM+Sans:wght@400;500;700&display=swap" rel="stylesheet">';

export function printQr({ svg, url, table, localName, logoUrl = '', brandColor = '' }) {
  const pal = brandPalette(brandColor);
  const name = String(localName || '').trim() || 'Menú';
  const logo = logoUrl
    ? `<img src="${esc(logoUrl)}" alt="">`
    : `<span class="qcard-mono">${esc(monogram(name))}</span>`;
  const body = `<div class="qcard" style="--brand:${pal.color};--brand-rgb:${pal.rgb};--brand-soft:${pal.soft};--brand-line:${pal.line}">
    <div class="qcard-head">
      <div class="qcard-logo">${logo}</div>
      <div class="qcard-kicker">Menú digital</div>
      <div class="qcard-name ${qrNameSize(name)}">${esc(name)}</div>
    </div>
    <div class="qcard-table"><span>Mesa</span><b>${esc(table)}</b></div>
    <div class="qcard-qr">${svg}</div>
    <div class="qcard-scan">Escaneá para ver la carta y pedir</div>
    <div class="qcard-sub">Carta y pedidos desde tu celular</div>
    <div class="qcard-foot">
      <div class="qcard-orn"><i></i></div>
      <div class="qcard-url">${esc(url)}</div>
    </div>
  </div>`;
  printHtml(body, QR_CARD_CSS, `QR mesa ${table} · ${name}`, QR_CARD_HEAD);
}
