import {useEffect,useRef,useState,useCallback} from 'react';
import {sb} from './supabase.js';
const NEXT={new:['preparing','Empezar'],preparing:['ready','Marcar listo'],ready:['delivered','Entregado']};
const COLS=[['new','Nuevos'],['preparing','Preparando'],['ready','Listos']];
let ctx;const unlock=()=>{ctx=ctx||new AudioContext();ctx.resume()};
const beep=()=>{try{if(!ctx)return;const o=ctx.createOscillator();o.connect(ctx.destination);o.frequency.value=880;o.start();o.stop(ctx.currentTime+.25)}catch{}};

export default function Kitchen({local}){
 const [rows,setRows]=useState([]),[live,setLive]=useState(false),[,tick]=useState(0),seen=useRef(null);
 const load=useCallback(async()=>{
  const {data}=await sb.from('orders').select('id,status,note,created_at,tables(number),order_items(name,qty)')
   .eq('local_id',local).in('status',['new','preparing','ready']).order('created_at');
  if(!data)return;
  if(seen.current&&data.some(o=>o.status==='new'&&!seen.current.has(o.id)))beep();
  seen.current=new Set(data.map(o=>o.id));setRows(data)},[local]);
 useEffect(()=>{
  load();
  const ch=sb.channel('k-'+local).on('postgres_changes',{event:'*',schema:'public',table:'orders',filter:`local_id=eq.${local}`},load)
   .subscribe(s=>setLive(s==='SUBSCRIBED'));
  const p=setInterval(load,20000),t=setInterval(()=>tick(n=>n+1),30000);   // respaldo por si el tiempo real se cae
  let wl;const lock=async()=>{try{wl=await navigator.wakeLock?.request('screen')}catch{}};lock();
  const v=()=>{if(!document.hidden)lock()};document.addEventListener('visibilitychange',v);
  return()=>{sb.removeChannel(ch);clearInterval(p);clearInterval(t);document.removeEventListener('visibilitychange',v);wl?.release?.()}},[local,load]);
 const go=(id,st)=>sb.rpc('set_order_status',{p_order:id,p_status:st}).then(load);
 return <>
  {!live&&<div className="warn">Sin conexión en tiempo real: la pantalla se actualiza cada 20 s.</div>}
  <button onClick={()=>{unlock();beep()}}>🔔 Activar sonido</button>
  <div className="cols" style={{marginTop:12}}>{COLS.map(([k,t])=>{const l=rows.filter(o=>o.status===k);
   return <div key={k}><h2>{t} <span className="chip">{l.length}</span></h2>
    {l.map(o=>{const mn=Math.floor((Date.now()-new Date(o.created_at))/6e4);
     return <div className={'card '+(mn>15?'late':'')} key={o.id}>
      <div className="row"><b>Mesa {o.tables?.number}</b><span className="chip">{mn} min</span></div>
      <div>{(o.order_items||[]).map((x,i)=><div key={i}>{x.qty}× {x.name}</div>)}</div>
      {o.note&&<div className="mu">Nota: {o.note}</div>}
      <div className="row" style={{marginTop:8}}>
       <button className="pri" onClick={()=>go(o.id,NEXT[k][0])}>{NEXT[k][1]}</button>
       <button onClick={()=>confirm('¿Anular este pedido?')&&go(o.id,'cancelled')}>Anular</button></div>
     </div>})||null}
    {!l.length&&<div className="mu">—</div>}</div>})}</div></>;
}
