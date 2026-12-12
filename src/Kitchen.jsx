import {useEffect,useRef,useState,useCallback} from 'react';
import {sb} from './supabase.js';
import {printKitchenTicket} from './print.js';
const NEXT={new:['preparing','Empezar'],preparing:['ready','Marcar listo'],ready:['delivered','Entregado']};
const COLS=[['new','Nuevos'],['preparing','Preparando'],['ready','Listos']];
let ctx;const unlock=()=>{ctx=ctx||new AudioContext();ctx.resume()};
const beep=()=>{try{if(!ctx)return;const o=ctx.createOscillator();o.connect(ctx.destination);o.frequency.value=880;o.start();o.stop(ctx.currentTime+.25)}catch{}};

const ERR={no_autorizado:'No tenés permiso para cambiar este pedido.',estado_invalido:'Ese estado no es válido.'};
const msg=e=>ERR[e.message]||e.message;

export default function Kitchen({local,localName}){
 const [rows,setRows]=useState([]),[live,setLive]=useState(false),[err,setErr]=useState(''),[,tick]=useState(0),seen=useRef(null);
 const [printed,setPrinted]=useState({});
 const [autoPrint,setAutoPrint]=useState(()=>{try{return localStorage.getItem('k:auto')==='1'}catch{return false}});
 const autoRef=useRef(autoPrint);
 useEffect(()=>{autoRef.current=autoPrint;try{localStorage.setItem('k:auto',autoPrint?'1':'0')}catch{}},[autoPrint]);
 const load=useCallback(async()=>{
  const {data,error}=await sb.from('orders').select('id,status,note,created_at,tables(number),table_sessions(status),order_items(name,qty,removed)')
   .eq('local_id',local).in('status',['new','preparing','ready']).order('created_at');
  if(error)return setErr(msg(error));
  if(!data)return;
  const active=data.filter(o=>o.table_sessions?.status!=='closed');   // una mesa cerrada ya no se prepara
  const fresh=active.filter(o=>o.status==='new'&&seen.current&&!seen.current.has(o.id));
  if(fresh.length)beep();
  if(fresh.length&&autoRef.current){
   try{fresh.forEach(o=>printKitchenTicket({order:o,localName}))}
   catch(e){console.error('No se pudo imprimir la comanda',e)}
  }
  seen.current=new Set(active.map(o=>o.id));setRows(active)},[local,localName]);
 useEffect(()=>{
  load();
  const ch=sb.channel('k-'+local).on('postgres_changes',{event:'*',schema:'public',table:'orders',filter:`local_id=eq.${local}`},load)
   .subscribe(s=>setLive(s==='SUBSCRIBED'));
  const p=setInterval(load,20000),t=setInterval(()=>tick(n=>n+1),30000);   // respaldo por si el tiempo real se cae
  let wl;const lock=async()=>{try{wl=await navigator.wakeLock?.request('screen')}catch{}};lock();
  const v=()=>{if(!document.hidden)lock()};document.addEventListener('visibilitychange',v);
  return()=>{sb.removeChannel(ch);clearInterval(p);clearInterval(t);document.removeEventListener('visibilitychange',v);wl?.release?.()}},[local,load]);
 const go=async(id,st)=>{
  const {error}=await sb.rpc('set_order_status',{p_order:id,p_status:st});
  setErr(error?msg(error):'');load()};
 const print=o=>{
  printKitchenTicket({order:o,localName});
  setPrinted(p=>({...p,[o.id]:true}));
  setTimeout(()=>setPrinted(p=>({...p,[o.id]:false})),1600)};

 return <div className="kitchen">
  <div className="kitchen-head">
   <div>
    <span className="overline">Pantalla de cocina</span>
    <h1>{localName||'Cocina'}</h1>
   </div>
   <div className="kitchen-tools">
    <span className={`live ${live?'':'off'}`}><i/>{live?'En vivo':'Cada 20 s'}</span>
    <button onClick={()=>{unlock();beep()}}>🔔 Activar sonido</button>
    <button type="button" className={`print-toggle ${autoPrint?'on':''}`} aria-pressed={autoPrint} onClick={()=>setAutoPrint(v=>!v)}>
     <i aria-hidden="true"/>{autoPrint?'Imprimir comandas nuevas ✓':'Imprimir comandas nuevas'}
    </button>
    <button onClick={()=>printKitchenTicket({order:{id:'demo',created_at:new Date().toISOString(),tables:{number:1},order_items:[{name:'Prueba de impresión',qty:1}],note:'Si ves este ticket, la impresora funciona.'},localName})}>Probar impresora</button>
   </div>
  </div>
  {!live&&<div className="warn">Sin conexión en tiempo real: la pantalla se actualiza cada 20 s.</div>}
  {err&&<p className="err">{err}</p>}
  <div className="board">
   {COLS.map(([k,t])=>{
    const l=rows.filter(o=>o.status===k);
    return <section className={`kcolumn ${k}`} key={k}>
     <h2>{t} <span className="chip">{l.length}</span></h2>
     {l.map(o=>{
      const mn=Math.max(0,Math.floor((Date.now()-new Date(o.created_at))/6e4));
      return <div className={'order-card '+(mn>15?'late':'')} key={o.id}>
       <div className="order-top">
        <div><span className="order-label">Mesa</span><strong className="order-table">{o.tables?.number}</strong></div>
        <span className={'chip '+(mn>15?'chip-late':'')}>{mn} min</span>
       </div>
       <div className="order-items">{(o.order_items||[]).map((x,i)=><div className="oi" key={i}><span className="qn">{x.qty}×</span><div className="oi-tx"><span>{x.name}</span>{(x.removed||[]).length>0&&<div className="oi-removed">{x.removed.map(r=><span className="rm" key={r.id}>SIN {r.name}</span>)}</div>}</div></div>)}</div>
       {o.note&&<div className="order-note">Nota: {o.note}</div>}
       <div className="order-actions">
        <button className="pri" onClick={()=>go(o.id,NEXT[k][0])}>{NEXT[k][1]}</button>
        <button className={printed[o.id]?'ok':''} onClick={()=>print(o)}>{printed[o.id]?'Impreso ✓':'Imprimir'}</button>
        <button className="danger" onClick={()=>confirm('¿Anular este pedido?')&&go(o.id,'cancelled')}>Anular</button>
       </div>
      </div>})}
     {!l.length&&<div className="kempty">Sin pedidos</div>}
    </section>})}
  </div>
 </div>;
}
