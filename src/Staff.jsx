import {useEffect,useState} from 'react';
import {sb} from './supabase.js';
import Kitchen from './Kitchen.jsx';
import Tables from './Tables.jsx';
import Owner from './Owner.jsx';

const AUTH_ERR={
 'Invalid login credentials':'Email o contraseña incorrectos.',
 'Email not confirmed':'Tenés que confirmar tu email antes de ingresar.',
 'User already registered':'Ese email ya tiene una cuenta. Probá ingresar.',
 'Password should be at least 6 characters':'La contraseña debe tener al menos 6 caracteres.',
 'Signup requires a valid password':'Escribí una contraseña válida.'
};
const CREATE_ERR={
 slug_en_uso:'Ese identificador ya está en uso. Probá con otro.',
 slug_invalido:'El identificador debe tener entre 3 y 40 caracteres: minúsculas, números y guiones.',
 nombre_invalido:'Escribí un nombre de local válido.'
};
const errMsg=e=>AUTH_ERR[e.message]||CREATE_ERR[e.message]||e.message;
const tabFor=role=>role==='cashier'?'t':'k';

export default function Staff(){
 const [user,setUser]=useState(undefined),[mem,setMem]=useState(undefined),[mems,setMems]=useState([]);
 const [tab,setTab]=useState('k'),[err,setErr]=useState(''),[notice,setNotice]=useState('');
 const [newLocal,setNewLocal]=useState(false);
 const [recovery,setRecovery]=useState(false),[np,setNp]=useState(''),[np2,setNp2]=useState('');
 const [f,setF]=useState({e:'',p:'',n:'',s:'',t:10});
 const set=k=>e=>setF({...f,[k]:e.target.value});

 useEffect(()=>{
  sb.auth.getSession().then(({data})=>setUser(data.session?.user||null));
  const {data}=sb.auth.onAuthStateChange((event,s)=>{
   if(event==='PASSWORD_RECOVERY')setRecovery(true);
   if(event==='SIGNED_OUT')setRecovery(false);
   setUser(s?.user||null)});
  return()=>data.subscription.unsubscribe()},[]);

 const loadMem=async prefer=>{
  setMem(undefined);
  const {data,error}=await sb.from('staff').select('local_id,role,locals(name,slug)').order('role');
  if(error){setErr(errMsg(error));setMem(null);return}
  const rows=data||[];setMems(rows);
  const m=rows.find(x=>x.local_id===prefer)||rows.find(x=>x.role==='owner')||rows[0]||null;
  setMem(m);if(m)setTab(tabFor(m.role));
 };
 useEffect(()=>{if(user)loadMem();else{setMem(undefined);setMems([])}},[user]);

 const auth=async up=>{
  setErr('');setNotice('');
  const r=up
   ?await sb.auth.signUp({email:f.e,password:f.p})
   :await sb.auth.signInWithPassword({email:f.e,password:f.p});
  if(r.error)return setErr(errMsg(r.error));
  if(up&&!r.data.session)setNotice('Cuenta creada. Revisá tu email para confirmarla y después ingresá.');
 };
 const create=async()=>{
  setErr('');
  const {data,error}=await sb.rpc('create_local',{p_name:f.n,p_slug:f.s.trim().toLowerCase(),p_tables:+f.t});
  if(error)return setErr(errMsg(error));
  setNewLocal(false);
  await loadMem(data);
 };
 const forgot=async()=>{
  setErr('');setNotice('');
  if(!f.e.trim())return setErr('Escribí tu email para enviarte el enlace.');
  const {error}=await sb.auth.resetPasswordForEmail(f.e.trim(),{redirectTo:location.origin+'/staff'});
  if(error)return setErr(errMsg(error));
  setNotice('Te enviamos un email para restablecer la contraseña. Revisá también spam.');
 };
 const updatePass=async()=>{
  setErr('');
  if(np.length<6)return setErr('La contraseña debe tener al menos 6 caracteres.');
  if(np!==np2)return setErr('Las contraseñas no coinciden.');
  const {error}=await sb.auth.updateUser({password:np});
  if(error)return setErr(errMsg(error));
  setRecovery(false);setNp('');setNp2('');setNotice('Contraseña actualizada. Ya podés usar el panel.');
 };

 if(user===undefined)return <div className="pad">Cargando…</div>;
 if(recovery)return <div className="pad"><h1>Nueva contraseña</h1>
  <input type="password" autoComplete="new-password" placeholder="Nueva contraseña" value={np} onChange={e=>setNp(e.target.value)}/>
  <input type="password" autoComplete="new-password" placeholder="Repetir contraseña" value={np2} onChange={e=>setNp2(e.target.value)}/>
  {err&&<p className="err">{err}</p>}
  <button className="big" onClick={updatePass}>Guardar contraseña</button></div>;
 if(!user)return <div className="pad"><h1>Personal</h1>
  <input type="email" autoComplete="email" placeholder="Email" value={f.e} onChange={set('e')}/>
  <input type="password" autoComplete="current-password" placeholder="Contraseña" value={f.p} onChange={set('p')}/>
  {err&&<p className="err">{err}</p>}{notice&&<p className="mu">{notice}</p>}
  <div className="row"><button className="pri" onClick={()=>auth(false)}>Ingresar</button><button onClick={()=>auth(true)}>Crear cuenta</button></div>
  <button style={{border:0,background:'none',textDecoration:'underline',padding:0,marginTop:12}} onClick={forgot}>Olvidé mi contraseña</button></div>;

 if(mem===undefined)return <div className="pad">Cargando…</div>;
 if(!mem)return <div className="pad"><h1>Crear tu local</h1>
  <input placeholder="Nombre del local" value={f.n} onChange={set('n')}/>
  <input placeholder="Identificador (ej: mi-resto)" value={f.s} onChange={set('s')}/>
  <input type="number" min="1" max="200" placeholder="Cantidad de mesas" value={f.t} onChange={set('t')}/>
  {err&&<p className="err">{err}</p>}<button className="big" onClick={create}>Crear local</button></div>;

 const k=['owner','kitchen','waiter'].includes(mem.role),t=['owner','cashier','waiter'].includes(mem.role),o=mem.role==='owner';
 return <div className="pad">
  <div className="tabs">{k&&<button className={tab==='k'?'on':''} onClick={()=>setTab('k')}>Cocina</button>}
   {t&&<button className={tab==='t'?'on':''} onClick={()=>setTab('t')}>Mesas y caja</button>}
   {o&&<button className={tab==='o'?'on':''} onClick={()=>setTab('o')}>Dueño</button>}
   {o&&<button onClick={()=>{setF({...f,n:'',s:'',t:10});setNewLocal(true);setErr('')}}>+ Local</button>}
   <button onClick={()=>sb.auth.signOut()}>Salir</button></div>
  {newLocal&&<div className="card" style={{display:'grid',gap:6,marginBottom:12}}>
   <b>Nuevo local</b>
   <input placeholder="Nombre del local" value={f.n} onChange={set('n')}/>
   <input placeholder="Identificador (ej: sucursal-centro)" value={f.s} onChange={set('s')}/>
   <input type="number" min="1" max="200" placeholder="Cantidad de mesas" value={f.t} onChange={set('t')}/>
   <div className="row"><button className="pri" onClick={create}>Crear local</button><button onClick={()=>setNewLocal(false)}>Cancelar</button></div></div>}
  {mems.length>1&&<div className="card row" style={{marginBottom:12}}>
   <span className="mu">Local</span>
   <select value={mem.local_id} onChange={e=>{const m=mems.find(x=>x.local_id===e.target.value);if(m){setMem(m);setTab(tabFor(m.role))}}}>
    {mems.map(m=><option key={m.local_id} value={m.local_id}>{m.locals?.name||'Local'} · {m.role}</option>)}
   </select></div>}
  {err&&<p className="err">{err}</p>}{notice&&<p className="mu">{notice}</p>}
  {tab==='k'&&k&&<Kitchen local={mem.local_id} localName={mem.locals?.name}/>}
  {tab==='t'&&t&&<Tables local={mem.local_id} role={mem.role}/>}
  {tab==='o'&&o&&<Owner local={mem.local_id} me={user.id}/>}</div>;
}
