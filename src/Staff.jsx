import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {sb} from './supabase.js';
import Kitchen from './Kitchen.jsx';
import Tables from './Tables.jsx';
import Caja from './Caja.jsx';
import Owner from './Owner.jsx';
import PinGate from './PinGate.jsx';
import {photo} from './photo.js';
import {CustomSelect} from './Pickers.jsx';

const STAFF_DOMAIN='@staff.irnnova.store';
const AUTH_ERR={
 'Invalid login credentials':'Usuario/email o contraseña incorrectos.',
 'Email not confirmed':'Tenés que confirmar tu email antes de ingresar.',
 'User already registered':'Ese email ya tiene una cuenta. Probá ingresar.',
 'Password should be at least 6 characters':'La contraseña debe tener al menos 6 caracteres.',
 'Signup requires a valid password':'Escribí una contraseña válida.'
};
const CREATE_ERR={
 slug_en_uso:'Ese identificador ya está en uso. Probá con otro.',
 slug_invalido:'El identificador debe tener entre 3 y 40 caracteres: minúsculas, números y guiones.',
 nombre_invalido:'Escribí un nombre de local válido.',
 flujo_invalido:'Elegí un flujo de cocina válido.'
};
const ROLES={owner:'Dueño',cashier:'Caja',kitchen:'Cocina',chef:'Jefe de cocina',waiter:'Mozo'};
const FLOWS={simple:'Simple',chef:'Con jefe de cocina',strict:'Estricto'};
const FLOW_OPTS=[
 {value:'simple',label:'Simple: cocina marca listo y el mozo entrega'},
 {value:'chef',label:'Con jefe de cocina: el jefe aprueba “Listo”'},
 {value:'strict',label:'Estricto: caja/dueño aprueba el pedido antes de cocina'}
];
const errMsg=e=>AUTH_ERR[e.message]||CREATE_ERR[e.message]||e.message;
const tabFor=role=>role==='cashier'?'t':'k';
const tabsFor=role=>role==='owner'?['k','t','c','o']:role==='cashier'?['t','c']:(role==='kitchen'||role==='chef')?['k']:['k','t'];

const AuthShell=({title,subtitle,children})=><div className="auth"><div className="auth-card">
 <span className="overline">Pedidos QR</span>
 <h1>{title}</h1>
 {subtitle&&<p className="mu">{subtitle}</p>}
 {children}
</div></div>;

export default function Staff(){
 const [user,setUser]=useState(undefined),[mem,setMem]=useState(undefined),[mems,setMems]=useState([]);
 const [tab,setTab]=useState('k'),[ownerOk,setOwnerOk]=useState(false),[err,setErr]=useState(''),[notice,setNotice]=useState('');
 const [newLocal,setNewLocal]=useState(false);
 const [recovery,setRecovery]=useState(false),[np,setNp]=useState(''),[np2,setNp2]=useState('');
 const [f,setF]=useState({e:'',p:'',n:'',s:'',t:10,mode:'simple'});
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
  const {data,error}=await sb.from('staff').select('local_id,role,locals(name,slug,logo_path,kitchen_mode)').order('role');
  if(error){setErr(errMsg(error));setMem(null);return}
  const rows=data||[];setMems(rows);
  const m=rows.find(x=>x.local_id===prefer)||rows.find(x=>x.role==='owner')||rows[0]||null;
  setMem(m);if(m)setTab(prev=>tabsFor(m.role).includes(prev)?prev:tabFor(m.role));
 };
 const userId=user?.id;
 useEffect(()=>{if(userId)loadMem();else{setMem(undefined);setMems([])}},[userId]);

 const auth=async up=>{
  setErr('');setNotice('');
  const raw=f.e.trim();
  if(up&&!raw.includes('@'))return setErr('Para crear tu propia cuenta escribí un email. Si sos empleado, el dueño te crea el usuario y la contraseña.');
  const email=raw.includes('@')?raw:raw.toLowerCase()+STAFF_DOMAIN;
  const r=up
   ?await sb.auth.signUp({email,password:f.p})
   :await sb.auth.signInWithPassword({email,password:f.p});
  if(r.error)return setErr(errMsg(r.error));
  if(up&&!r.data.session)setNotice('Cuenta creada. Revisá tu email para confirmarla y después ingresá.');
 };
 const create=async()=>{
  setErr('');
  const {data,error}=await sb.rpc('create_local',{p_name:f.n,p_slug:f.s.trim().toLowerCase(),p_tables:+f.t,p_kitchen_mode:f.mode});
  if(error)return setErr(errMsg(error));
  setNewLocal(false);
  await loadMem(data);
 };
 const forgot=async()=>{
  setErr('');setNotice('');
  const raw=f.e.trim();
  if(!raw)return setErr('Escribí tu email para enviarte el enlace.');
  if(!raw.includes('@'))return setErr('Las cuentas creadas por el dueño no usan email. Pedile al dueño que te restablezca la contraseña.');
  const {error}=await sb.auth.resetPasswordForEmail(raw,{redirectTo:location.origin+'/staff'});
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

 if(user===undefined)return <AuthShell title="Cargando…"><p className="mu">Preparando tu panel.</p></AuthShell>;
 if(recovery)return <AuthShell title="Nueva contraseña" subtitle="Elegí una clave nueva para tu cuenta.">
  <div className="stack">
   <input type="password" autoComplete="new-password" placeholder="Nueva contraseña" value={np} onChange={e=>setNp(e.target.value)}/>
   <input type="password" autoComplete="new-password" placeholder="Repetir contraseña" value={np2} onChange={e=>setNp2(e.target.value)}/>
   {err&&<p className="err">{err}</p>}
   <button className="big" onClick={updatePass}>Guardar contraseña</button>
  </div>
 </AuthShell>;
 if(!user)return <AuthShell title="Personal" subtitle="Ingresá para administrar tu local.">
  <div className="stack">
   <input type="text" autoComplete="username" autoCapitalize="none" spellCheck="false" placeholder="Usuario o email" value={f.e} onChange={set('e')}/>
   <input type="password" autoComplete="current-password" placeholder="Contraseña" value={f.p} onChange={set('p')}/>
   <p className="mu login-hint">Si el dueño te creó la cuenta, entrá con tu usuario y contraseña. No hace falta email.</p>
   {err&&<p className="err">{err}</p>}{notice&&<p className="mu">{notice}</p>}
   <div className="row"><button className="pri" onClick={()=>auth(false)}>Ingresar</button><button onClick={()=>auth(true)}>Crear cuenta</button></div>
   <button className="ghost" onClick={forgot}>Olvidé mi contraseña</button>
   <div className="auth-sep"><span>¿Tenés un restaurante?</span></div>
   <Link className="auth-alt" to="/registro">Registrar mi restaurante</Link>
  </div>
 </AuthShell>;

 if(mem===undefined)return <AuthShell title="Cargando…"><p className="mu">Buscando tus locales.</p></AuthShell>;
 if(!mem)return <AuthShell title="Crear tu local" subtitle="Vamos a configurar tu primera sucursal.">
  <div className="stack">
   <input placeholder="Nombre del local" value={f.n} onChange={set('n')}/>
   <input placeholder="Identificador (ej: mi-resto)" value={f.s} onChange={set('s')}/>
   <input type="number" min="1" max="200" placeholder="Cantidad de mesas" value={f.t} onChange={set('t')}/>
   <div className="field"><span>Flujo de cocina</span>
    <CustomSelect value={f.mode} onChange={v=>setF(prev=>({...prev,mode:v}))} options={FLOW_OPTS} ariaLabel="Flujo de cocina" />
   </div>
   {err&&<p className="err">{err}</p>}
   <button className="big" onClick={create}>Crear local</button>
  </div>
 </AuthShell>;

 const k=['owner','kitchen','chef','waiter'].includes(mem.role),t=['owner','cashier','waiter'].includes(mem.role),canCash=mem.role==='owner'||mem.role==='cashier',o=mem.role==='owner';
 const currentName=mem.locals?.name||'Mi local';
 return <div className="app">
  <header className="topbar">
   <div className="brandmark">
    {mem.locals?.logo_path?<img className="mark mark-logo" src={photo(mem.locals.logo_path)} alt=""/>:<div className="mark">QR</div>}
    <div className="brand-copy"><strong>Pedidos QR</strong><span>{currentName} · {ROLES[mem.role]||mem.role}</span></div>
   </div>
   <nav className="tabs" aria-label="Secciones">
    {k&&<button className={tab==='k'?'on':''} onClick={()=>{setTab('k');setOwnerOk(false)}}>Cocina</button>}
    {t&&<button className={tab==='t'?'on':''} onClick={()=>{setTab('t');setOwnerOk(false)}}>Mesas y caja</button>}
    {canCash&&<button className={tab==='c'?'on':''} onClick={()=>{setTab('c');setOwnerOk(false)}}>Caja</button>}
    {o&&<button className={tab==='o'?'on':''} onClick={()=>setTab('o')}>Dueño</button>}
   </nav>
   <div className="top-actions">
    {mems.length>1&&<CustomSelect className="local-pick" ariaLabel="Local" value={mem.local_id}
     options={mems.map(m=>({value:m.local_id,label:`${m.locals?.name||'Local'} · ${ROLES[m.role]||m.role}`}))}
     onChange={id=>{const m=mems.find(x=>x.local_id===id);if(m){setMem(m);setOwnerOk(false);setTab(prev=>tabsFor(m.role).includes(prev)?prev:tabFor(m.role))}}}/>}
    {o&&(tab!=='o'||ownerOk)&&<button className="ghost" onClick={()=>{setF({...f,n:'',s:'',t:10,mode:'simple'});setNewLocal(true);setErr('')}}>+ Local</button>}
    <button className="ghost" onClick={()=>sb.auth.signOut()}>Salir</button>
   </div>
  </header>
  <main className="pad">
   {newLocal&&(tab!=='o'||ownerOk)&&<div className="card">
    <span className="overline">Nueva sucursal</span>
    <h2 style={{margin:'2px 0 12px'}}>Nuevo local</h2>
    <div className="stack" style={{marginTop:0}}>
     <input placeholder="Nombre del local" value={f.n} onChange={set('n')}/>
     <input placeholder="Identificador (ej: sucursal-centro)" value={f.s} onChange={set('s')}/>
     <input type="number" min="1" max="200" placeholder="Cantidad de mesas" value={f.t} onChange={set('t')}/>
     <div className="field"><span>Flujo de cocina</span>
      <CustomSelect value={f.mode} onChange={v=>setF(prev=>({...prev,mode:v}))} options={FLOW_OPTS} ariaLabel="Flujo de cocina" />
     </div>
     <div className="row"><button className="pri" onClick={create}>Crear local</button><button className="ghost" onClick={()=>setNewLocal(false)}>Cancelar</button></div>
    </div>
   </div>}
   {err&&<p className="err">{err}</p>}{notice&&<p className="mu">{notice}</p>}
   {tab==='k'&&k&&<Kitchen local={mem.local_id} localName={mem.locals?.name} role={mem.role}/>}
   {tab==='t'&&t&&<Tables local={mem.local_id} role={mem.role} onOpenCaja={()=>setTab('c')}/>}
   {tab==='c'&&canCash&&<Caja key={mem.local_id} local={mem.local_id} role={mem.role} localName={currentName}/>}
   {tab==='o'&&o&&<PinGate key={mem.local_id} user={user} onUnlockChange={setOwnerOk}><Owner local={mem.local_id} me={user.id}/></PinGate>}
  </main>
 </div>;
}
