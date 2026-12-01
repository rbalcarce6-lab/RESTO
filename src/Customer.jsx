import { useEffect, useRef, useState, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { sb } from './supabase.js';
const money = c => '$ ' + (c / 100).toLocaleString('es-AR');
const ls = { get: k => { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { } } };
const ST = { new: 'Recibido', preparing: 'Preparando', ready: 'Listo', delivered: 'Entregado' };
const PL = { qr: 'QR', card: 'Tarjeta', cash: 'Efectivo' };
const ERR = { mesa_cerrada: 'La mesa todavía no está abierta. Pedile al mozo que la habilite.', mesa_inexistente: 'No encontramos esta mesa.', limite_pedidos: 'Llegaste al límite de pedidos de esta mesa.', nada_para_pagar: 'No hay nada para pagar.' };
const msg = e => ERR[e.message] || (e.message?.startsWith('sin_stock') ? 'Se agotó: ' + e.message.split(':')[1] : 'No se pudo completar. Reintentá.');

export default function Customer() {
    const { slug, table } = useParams(), K = `m:${slug}:${table}`;
    const [sess, setSess] = useState(() => ls.get(K + ':s')), [menu, setMenu] = useState([]), [cart, setCart] = useState(() => ls.get(K + ':c') || {});
    const [view, setView] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), ck = useRef(ls.get(K + ':k'));

    const join = useCallback(async () => {
        const { data, error } = await sb.rpc('join_table', { p_slug: slug, p_table: +table });
        if (error) { setErr(msg(error)); return }
        setErr(''); ls.set(K + ':s', data); setSess(data)
    }, [slug, table]);
    const reset = () => { ls.set(K + ':s', null); ls.set(K + ':c', {}); setCart({}); setView(null); setSess(null) };
    const refresh = useCallback(async () => {
        if (!sess) return;
        const [v, m] = await Promise.all([sb.rpc('get_session', { p_token: sess.token }), sb.rpc('get_menu', { p_token: sess.token })]);
        if (v.error || v.data.status === 'closed') return reset();   // mesa cerrada o token inválido
        setView(v.data); if (!m.error) setMenu(m.data)
    }, [sess]);

    useEffect(() => { if (!sess) join() }, [sess]);
    const active = !!view && (view.orders.some(o => o.status === 'new' || o.status === 'preparing') || view.pending.length > 0);
    useEffect(() => {
        if (!sess) return; refresh();
        const t = setInterval(() => { if (!document.hidden) refresh() }, active ? 4000 : 15000);
        const v = () => { if (!document.hidden) refresh() }; document.addEventListener('visibilitychange', v);
        return () => { clearInterval(t); document.removeEventListener('visibilitychange', v) }
    }, [sess, active, refresh]);
    useEffect(() => ls.set(K + ':c', cart), [cart]);   // el carrito sobrevive a recargas

    const add = (id, d) => {
        ck.current = null; ls.set(K + ':k', null);
        setCart(c => { const q = Math.max(0, (c[id] || 0) + d), n = { ...c }; if (q) n[id] = q; else delete n[id]; return n })
    };
    const lines = menu.filter(i => cart[i.id]);
    const sub = lines.reduce((s, i) => s + i.price_cents * cart[i.id], 0);   // solo informativo: el total real lo calcula el servidor

    async function send() {
        if (!lines.length || busy) return; setBusy(true);
        ck.current = ck.current || (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10)); ls.set(K + ':k', ck.current);   // misma clave en reintentos y doble toque
        const { error } = await sb.rpc('create_order', { p_token: sess.token, p_client_key: ck.current, p_items: lines.map(i => ({ id: i.id, qty: cart[i.id] })), p_note: '' });
        setBusy(false);
        if (error) { setErr(msg(error)); return }   // el carrito NO se borra si falla
        ck.current = null; ls.set(K + ':k', null); setCart({}); setErr(''); refresh()
    }
    async function pay(m) { const { error } = await sb.rpc('request_payment', { p_token: sess.token, p_method: m }); setErr(error ? msg(error) : ''); refresh() }

    if (!sess) return <div className="pad"><h1>Pedidos</h1><p className={err ? 'err' : ''}>{err || 'Conectando…'}</p>{err && <button onClick={join}>Reintentar</button>}</div>;
    const due = view ? view.total_cents - view.paid_cents : 0, pend = view?.pending?.[0];
    return <div className="pad">
        <h1>{sess.local} · Mesa {sess.table}</h1>
        {err && <p className="err">{err}</p>}
        {menu.map(i => <div className="card item" key={i.id}>
            <div className="g"><b>{i.name}</b><div className="mu">{i.description}</div><b>{money(i.price_cents)}</b></div>
            {i.available ? <div className="qty"><button onClick={() => add(i.id, -1)}>−</button><span>{cart[i.id] || 0}</span><button onClick={() => add(i.id, 1)}>+</button></div> : <span className="chip">Agotado</span>}
        </div>)}
        {sub > 0 && <button className="big" disabled={busy} onClick={send}>{busy ? 'Enviando…' : `Enviar pedido · ${money(sub)}`}</button>}
        {view?.orders.length > 0 && <><h2>Tus pedidos</h2>{view.orders.map(o => <div className="card" key={o.id}>
            <div className="row"><b>{money(o.total_cents)}</b><span className="chip">{ST[o.status]}{o.eta_seconds != null && ` · ~${Math.max(1, Math.ceil(o.eta_seconds / 60))} min`}</span></div>
            <div className="mu">{(o.items || []).map(x => `${x.qty}× ${x.name}`).join(' · ')}</div></div>)}</>}
        {due > 0 && <><h2>Cuenta: {money(due)}</h2>{pend
            ? <p className="card">Pago pendiente ({PL[pend.method]}): {money(pend.amount_cents)}. Un mozo lo confirma en tu mesa o en caja.</p>
            : <div className="pay">{Object.entries(PL).map(([k, v]) => <button key={k} onClick={() => pay(k)}>{v}</button>)}</div>}</>}
        {view && due <= 0 && view.total_cents > 0 && <p className="card">¡Cuenta saldada! Gracias por tu visita.</p>}
    </div>;
}
