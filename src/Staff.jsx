import {useEffect,useState} from 'react';
import {sb} from './supabase.js';
import Kitchen from './Kitchen.jsx';
import Tables from './Tables.jsx';

export default function Staff(){
 const [user,setUser]=useState(undefined),[mem,setMem]=useState(undefined),[tab,setTab]=useState('k'),[err,setErr]=useState('');
 const [f,setF]=useState({e:'',p:'',n:'',s:'',t:10});
 const set=k=>e=>setF({...f,[k]:e.target.value});
 useEffect(()=>{
  sb.auth.getSession().then(({data})=>setUser(data.session?.user||null));
  const {data}=sb.auth.onAuthStateChange((_,s)=>setUser(s?.user||null));
  return()=>data.subscription.unsubscribe()},[]);
 const loadMem=()=>sb.from('staff').select('local_id,role').then(({data})=>{
  const m=data?.[0]||null;setMem(m);if(m)setTab(m.role==='cashier'?'t':'k')});
 useEffect(()=>{if(user)loadMem();else setMem(undefined)},[user]);

 const auth=async up=>{
  const r=up?await sb.auth.signUp({email:f.e,password:f.p}):await sb.auth.signInWithPassword({email:f.e,password:f.p});
  setErr(r.error?r.error.message:'')};
 const create=async()=>{
  const {error}=await sb.rpc('create_local',{p_name:f.n,p_slug:f.s,p_tables:+f.t});
  if(error)setErr(error.message);else{setErr('');loadMem()}};

 if(user===undefined)return <div className="pad">Cargando…</div>;
 if(!user)return <div className="pad"><h1>Personal</h1>
  <input placeholder="Email" value={f.e} onChange={set('e')}/><input type="password" placeholder="Contraseña" value={f.p} onChange={set('p')}/>
  {err&&<p className="err">{err}</p>}
  <div className="row"><button className="pri" onClick={()=>auth(false)}>Ingresar</button><button onClick={()=>auth(true)}>Crear cuenta</button></div></div>;
 if(mem===undefined)return <div className="pad">Cargando…</div>;
 if(!mem)return <div className="pad"><h1>Crear tu local</h1>
  <input placeholder="Nombre del local" value={f.n} onChange={set('n')}/>
  <input placeholder="Identificador (ej: mi-resto)" value={f.s} onChange={set('s')}/>
  <input type="number" placeholder="Cantidad de mesas" value={f.t} onChange={set('t')}/>
  {err&&<p className="err">{err}</p>}<button className="big" onClick={create}>Crear local</button></div>;
 const k=['owner','kitchen','waiter'].includes(mem.role),t=['owner','cashier','waiter'].includes(mem.role);
 return <div className="pad">
  <div className="tabs">{k&&<button className={tab==='k'?'on':''} onClick={()=>setTab('k')}>Cocina</button>}
   {t&&<button className={tab==='t'?'on':''} onClick={()=>setTab('t')}>Mesas y caja</button>}
   <button onClick={()=>sb.auth.signOut()}>Salir</button></div>
  {tab==='k'&&k&&<Kitchen local={mem.local_id}/>}{tab==='t'&&t&&<Tables local={mem.local_id}/>}</div>;
}
