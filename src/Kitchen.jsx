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
 const [autoPrint,setAutoPrint]=useState(()=>{try{return localStorage.getItem('k:auto')==='1'}catch{return false}});
 const autoRef=useRef(autoPrint);
 useEffect(()=>{autoRef.current=autoPrint;try{localStorage.setItem('k:auto',autoPrint?'1':'0')}catch{}},[autoPrint]);
 const load=useCallback(async()=>{
  const {data,error}=await sb.from('orders').select('id,status,note,created_at,tables(number),order_items(name,qty)')
   .eq('local_id',local).in('status',['new','preparing','ready']).order('created_at');
  if(error)return setErr(msg(error));
  if(!data)return;
  const fresh=data.filter(o=>o.status==='new'&&seen.current&&!seen.current.has(o.id));
  if(fresh.length)beep();
  if(fresh.length&&autoRef.current){
   try{fresh.forEach(o=>printKitchenTicket({order:o,localName}))}
   catch(e){console.error('No se pudo imprimir la comanda',e)}
  }
  seen.current=new Set(data.map(o=>o.id));setRows(data)},[local,localName]);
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
 return <>
  {!live&&<div className="warn">Sin conexión en tiempo real: la pantalla se actualiza cada 20 s.</div>}
  {err&&<p className="err">{err}</p>}
  <div className="row" style={{flexWrap:'wrap',justifyContent:'flex-start',gap:8}}>
   <button onClick={()=>{unlock();beep()}}>🔔 Activar sonido</button>
   <label className="chip" style={{display:'inline-flex',alignItems:'center',gap:6,cursor:'pointer'}}>
    <input type="checkbox" style={{width:'auto'}} checked={autoPrint} onChange={e=>setAutoPrint(e.target.checked)}/> Imprimir comandas nuevas
   </label>
   <button onClick={()=>printKitchenTicket({order:{id:'demo',created_at:new Date().toISOString(),tables:{number:1},order_items:[{name:'Prueba de impresión',qty:1}],note:'Si ves este ticket, la impresora funciona.'},localName})}>Probar impresora</button>
  </div>
  <div className="cols" style={{marginTop:12}}>{COLS.map(([k,t])=>{const l=rows.filter(o=>o.status===k);
   return <div key={k}><h2>{t} <span className="chip">{l.length}</span></h2>
    {l.map(o=>{const mn=Math.floor((Date.now()-new Date(o.created_at))/6e4);
     return <div className={'card '+(mn>15?'late':'')} key={o.id}>
      <div className="row"><b>Mesa {o.tables?.number}</b><span className="chip">{mn} min</span></div>
      <div>{(o.order_items||[]).map((x,i)=><div key={i}>{x.qty}× {x.name}</div>)}</div>
      {o.note&&<div className="mu">Nota: {o.note}</div>}
      <div className="row" style={{marginTop:8,flexWrap:'wrap',gap:6}}>
       <button className="pri" onClick={()=>go(o.id,NEXT[k][0])}>{NEXT[k][1]}</button>
       <button onClick={()=>printKitchenTicket({order:o,localName})}>Imprimir</button>
       <button onClick={()=>confirm('¿Anular este pedido?')&&go(o.id,'cancelled')}>Anular</button></div>
     </div>})||null}
    {!l.length&&<div className="mu">—</div>}</div>})}</div></>;
}
