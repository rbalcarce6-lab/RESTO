import {useEffect,useState,useCallback} from 'react';
import {QRCodeSVG} from 'qrcode.react';
import {sb} from './supabase.js';
import {photo} from './photo.js';
import {printQr,brandPalette,monogram,qrNameSize} from './print.js';
import {tableUrl,isLocalUrl} from './publicUrl.js';
import {useConfirm,Confirm} from './Confirm.jsx';
const money=c=>'$ '+(c/100).toLocaleString('es-AR');
const PL={mp:'Mercado Pago',qr:'QR',card:'Tarjeta',cash:'Efectivo'};
const ROLES={owner:'Dueño',cashier:'Caja',kitchen:'Cocina',chef:'Jefe de cocina',waiter:'Mozo'};
const ERR={
 no_autorizado:'No tenés permiso para hacer esa acción.',
 saldo_pendiente:'La mesa tiene saldo pendiente. Solo el dueño puede cerrarla.',
 pago_no_pendiente:'Ese pago ya fue confirmado o anulado.',
 pago_inexistente:'Ese pago ya no existe.',
 mesa_inexistente:'La mesa no existe.',
 estado_invalido:'Ese pedido ya cambió de estado. Actualizá la pantalla.',
 caja_cerrada:'La caja está cerrada. Abrila desde la pestaña Caja para habilitar mesas y cobros en efectivo.',
 caja_ya_abierta:'Ya hay una caja abierta en este local.',
 caja_no_abierta:'La caja ya está cerrada.',
 caja_inexistente:'La caja no existe o fue eliminada.',
 monto_invalido:'El monto no es válido.',
 tipo_invalido:'El tipo de movimiento no es válido.',
 descripcion_invalida:'Escribí una descripción de al menos 2 caracteres.',
 rango_invalido:'El rango de fechas no es válido (máximo 1 año).'
};
const msg=e=>ERR[e.message]||e.message;
const hhmm=iso=>{const d=new Date(iso);return isNaN(d)?'':d.toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'})};

export default function Tables({local,role,onOpenCaja}){
 const cf=useConfirm();
 const canCash=role==='owner'||role==='cashier';
 const [tbs,setTbs]=useState([]),[ses,setSes]=useState([]),[loc,setLoc]=useState(null),[qr,setQr]=useState(null),[err,setErr]=useState(''),[cash,setCash]=useState(null);
 const load=useCallback(async()=>{
  const [a,b,c,d]=await Promise.all([
   sb.from('tables').select('id,number').eq('local_id',local).order('number'),
   sb.from('table_sessions').select('id,table_id,call_at,bill_at,orders(id,status,total_cents,order_items(name,qty)),payments(*)').eq('local_id',local).eq('status','open'),
   sb.from('locals').select('slug,name,brand_color,logo_path').eq('id',local).single(),
   canCash?sb.rpc('cash_overview',{p_local:local}):Promise.resolve({data:null,error:null})]);
  const error=a.error||b.error||c.error||d.error;
  if(error)return setErr(msg(error));
  setTbs(a.data||[]);setSes(b.data||[]);setLoc(c.data);setCash(d.data||null)},[local,canCash]);
 useEffect(()=>{
  load();
  const expire=async()=>{const {error}=await sb.rpc('expire_stale_sessions',{p_local:local});if(error)setErr(msg(error));load()};
  expire();const ex=setInterval(expire,600000);const ch=sb.channel('t-'+local);
  const tables=['orders','payments','table_sessions'];
  if(canCash)tables.push('cash_sessions','cash_movements');
  tables.forEach(t=>ch.on('postgres_changes',{event:'*',schema:'public',table:t,filter:`local_id=eq.${local}`},load));
  ch.subscribe();const p=setInterval(load,30000);
  return()=>{sb.removeChannel(ch);clearInterval(p);clearInterval(ex)}},[local,load,canCash]);
 const call=async(fn,args)=>{const {error}=await sb.rpc(fn,args);setErr(error?msg(error):'');load()};
 const closeTable=async s=>{
  const t=tbs.find(x=>x.id===s.table_id);
  const ok=await cf.ask({eyebrow:'Mesas y caja',title:t?`¿Cerrar la mesa ${t.number}?`:'¿Cerrar la mesa?',message:'Se cierra la sesión de la mesa. Asegurate de que la cuenta esté saldada.',confirmLabel:'Cerrar mesa',tone:'accent'});
  if(ok)call('close_session',{p_session:s.id})};
 const attention=ses.filter(x=>x.call_at||x.bill_at);
 const cashBlocked=canCash&&!!cash&&cash.uses_cash&&!cash.open;
 return <div className="tables-page">
  <div className="page-head">
   <div>
    <span className="overline">Salón</span>
    <h1>Mesas y caja</h1>
    <p>Se actualiza automáticamente · {ROLES[role]||role}</p>
   </div>
   <div className="page-tools"><button onClick={load}>Actualizar</button></div>
  </div>
  {err&&<p className="err">{err}</p>}
  {canCash&&cash&&<div className={`cash-banner ${cash.open?'open':'closed'}`}>
   <div>
    {cash.open
     ?<><b>Caja abierta</b><span> · desde {hhmm(cash.open.opened_at)} · Efectivo esperado: <b>{money(cash.open.expected_cents)}</b></span></>
     :<><b>Caja cerrada</b><span> · {cash.uses_cash?'Abrí la caja para habilitar las mesas y los cobros en efectivo.':'La caja todavía no está activada. Abrila para controlar el turno, las mesas y los cobros.'}</span></>}
   </div>
   {onOpenCaja&&<button onClick={onOpenCaja}>{cash.open?'Ver caja':'Ir a caja'}</button>}
  </div>}
  {attention.length>0&&<div className="warn">🔔 Mesas que piden atención: {attention.map(x=>tbs.find(t=>t.id===x.table_id)?.number).join(', ')}</div>}
  <div className="tables-grid">
   {tbs.map(t=>{
    const s=ses.find(x=>x.table_id===t.id),canCash=role==='owner'||role==='cashier';
    const total=s?(s.orders||[]).filter(o=>o.status!=='cancelled').reduce((a,o)=>a+o.total_cents,0):0;
    const paid=s?(s.payments||[]).filter(p=>p.status==='paid').reduce((a,p)=>a+p.amount_cents,0):0;
    const pend=s?(s.payments||[]).filter(p=>p.status==='pending'):[];
    const pendingOrders=s?(s.orders||[]).filter(o=>o.status==='pending'):[];
    const readyOrders=s?(s.orders||[]).filter(o=>o.status==='ready'):[];
    const canApprove=role==='owner'||role==='cashier',canDeliver=role==='owner'||role==='waiter';
    const orderText=o=>(o.order_items||[]).map(x=>`${x.qty}× ${x.name}`).join(', ');
    return <article className={`table-card ${s?'open':'closed'}`} key={t.id}>
     <div className="table-top">
      <div><span className="table-label">Mesa</span><strong className="table-number">{t.number}</strong></div>
      <span className={`chip ${s?'chip-open':'chip-closed'}`}>{s?'Abierta':'Cerrada'}</span>
     </div>
     {s
      ?<div className="table-balance">Saldo pendiente<b>{money(total-paid)}</b></div>
      :<p className="mu" style={{margin:0}}>Lista para abrir.</p>}
     {s&&(s.call_at||s.bill_at)&&<div className="attention">
      {s.call_at&&<button onClick={()=>call('clear_call',{p_session:s.id,p_kind:'waiter'})}>🔔 Llama al mozo · Atendido</button>}
      {s.bill_at&&<button onClick={()=>call('clear_call',{p_session:s.id,p_kind:'bill'})}>🧾 Pide la cuenta · Atendido</button>}
     </div>}
     {pendingOrders.length>0&&<div className="table-orders">
      <span className="table-orders-title">Por aprobar</span>
      {pendingOrders.map(o=><div className="table-order" key={o.id}>
       <span className="table-order-tx">{orderText(o)} · <b>{money(o.total_cents)}</b></span>
       <span className="table-order-actions">
        {canApprove
         ?<><button className="ok" onClick={()=>call('set_order_status',{p_order:o.id,p_status:'new'})}>Aprobar</button>
          <button className="danger" onClick={()=>call('set_order_status',{p_order:o.id,p_status:'cancelled'})}>Rechazar</button></>
         :<span className="mu">Esperando aprobación de caja</span>}
       </span>
      </div>)}
     </div>}
     {readyOrders.length>0&&<div className="table-orders ready">
      <span className="table-orders-title">Listos para entregar</span>
      {readyOrders.map(o=><div className="table-order" key={o.id}>
       <span className="table-order-tx">{orderText(o)} · <b>{money(o.total_cents)}</b></span>
       <span className="table-order-actions">
        {canDeliver
         ?<button className="ok" onClick={()=>call('set_order_status',{p_order:o.id,p_status:'delivered'})}>Entregado</button>
         :<span className="mu">Pedile al mozo</span>}
       </span>
      </div>)}
     </div>}
     {pend.length>0&&<div className="pending">
      {pend.map(p=><div className="pending-row" key={p.id}>
       <span>{PL[p.method]||p.method} · <b>{money(p.amount_cents)}</b>{p.provider==='mercadopago'&&<span className="chip" style={{marginLeft:6}}>online</span>}</span>
       <span className="pending-actions">
        {p.method==='mp'
         ? canCash?<button className="ok" onClick={()=>call('confirm_payment',{p_payment:p.id,p_ref:null})}>Confirmar manual</button>:<span className="mu">Esperando MP…</span>
         : canCash
          ? (p.method==='cash'&&cashBlocked
             ?<span className="mu">Caja cerrada</span>
             :<button className="ok" onClick={()=>call('confirm_payment',{p_payment:p.id,p_ref:null})}>Confirmar</button>)
          :<span className="mu">Pedile a caja</span>}
        {canCash&&<button className="danger" onClick={()=>call('void_payment',{p_payment:p.id})}>Anular</button>}
       </span>
      </div>)}
     </div>}
     <div className="table-actions">
      {!s&&<button className="pri" disabled={cashBlocked} title={cashBlocked?'Abrí la caja primero':undefined} onClick={()=>call('open_table',{p_table:t.id})}>Abrir mesa</button>}
      {s&&<button onClick={()=>closeTable(s)}>Cerrar mesa</button>}
      <button className="ghost" onClick={()=>setQr(t.id)}>QR</button>
     </div>
    </article>})}
  </div>
  {qr&&loc&&(()=>{
   const t=tbs.find(x=>x.id===qr);if(!t)return null;
   const url=tableUrl(loc.slug,t.number);
   const pal=brandPalette(loc.brand_color);
   const logoUrl=loc.logo_path?photo(loc.logo_path):'';
   return <div className="qr-modal" role="dialog" aria-modal="true" aria-label={`QR de la mesa ${t.number}`} onClick={e=>{if(e.target===e.currentTarget)setQr(null)}}>
    <div className="qr-box">
     <div className="qrp" style={{'--brand':pal.color,'--brand-line':pal.line,'--brand-soft':pal.soft}}>
      <div className="qrp-head">
       <div className="qrp-logo">{logoUrl?<img src={logoUrl} alt=""/>:<span className="qrp-mono">{monogram(loc.name)}</span>}</div>
       <div className="qrp-kicker">Menú digital</div>
       <div className={`qrp-name ${qrNameSize(loc.name)}`}>{loc.name}</div>
      </div>
      <div className="qrp-table"><span>Mesa</span><b>{t.number}</b></div>
      <div id={`qr-${t.id}`} className="qrp-qr"><QRCodeSVG value={url} size={200} marginSize={4}/></div>
      <div className="qrp-scan">Escaneá para ver la carta y pedir</div>
      <div className="qrp-sub">Carta y pedidos desde tu celular</div>
      <div className="qrp-foot">
       <div className="qrp-orn"><i/></div>
       <div className="qrp-url">{url}</div>
      </div>
     </div>
     {isLocalUrl(url)&&<p className="qr-hint">Para escanear desde el celular, abrí el panel desde la IP de esta computadora en la red Wi-Fi (por ejemplo <b>http://192.168.x.x:5173/staff</b>).</p>}
     <div className="qr-actions">
      <button className="pri" onClick={()=>printQr({svg:document.getElementById(`qr-${t.id}`)?.innerHTML||'',url,table:t.number,localName:loc.name,logoUrl,brandColor:loc.brand_color})}>Imprimir QR</button>
      <button className="ghost" onClick={()=>setQr(null)}>Cerrar</button>
     </div>
    </div>
   </div>;
  })()}
  <Confirm {...cf.dialog}/>
 </div>;
}
