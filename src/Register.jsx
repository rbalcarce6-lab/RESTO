import {useEffect,useState} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {sb} from './supabase.js';

const AUTH_ERR={
 'Invalid login credentials':'Email o contraseña incorrectos.',
 'Email not confirmed':'Tenés que confirmar tu email antes de ingresar.',
 'User already registered':'Ese email ya tiene una cuenta. Iniciá sesión desde el panel o usá otro email.',
 'Password should be at least 6 characters':'La contraseña debe tener al menos 6 caracteres.',
 'Signup requires a valid password':'Escribí una contraseña válida.',
 'Unable to validate email address: invalid format':'Revisá el formato del email.',
 'Email rate limit exceeded':'Se enviaron demasiados correos. Esperá un momento e intentá de nuevo.'
};
const CREATE_ERR={
 slug_en_uso:'Ese identificador ya está en uso. Probá con otro.',
 slug_invalido:'El identificador debe tener entre 3 y 40 caracteres: minúsculas, números y guiones.',
 nombre_invalido:'Escribí un nombre de local válido.',
 flujo_invalido:'Elegí un flujo de cocina válido.',
 no_autenticado:'Tu sesión expiró. Volvé a iniciar sesión.'
};
const errMsg=e=>AUTH_ERR[e?.message]||CREATE_ERR[e?.message]||e?.message||'Ocurrió un error. Intentá de nuevo.';
const EMAIL_RE=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const toSlug=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40).replace(/-+$/g,'');
const cleanSlug=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[\s_]+/g,'-').replace(/[^a-z0-9-]/g,'').replace(/-{2,}/g,'-').slice(0,40);
const FLOW_LABEL={simple:'Simple',chef:'Con jefe de cocina',strict:'Estricto'};
const MODES=[
 {k:'simple',label:'Simple',hint:'Para empezar',desc:'Cocina prepara y marca “Listo”. El mozo confirma la entrega desde Cocina o desde Mesas y caja.'},
 {k:'chef',label:'Con jefe de cocina',desc:'Los cocineros preparan; el jefe de cocina (o el dueño) aprueba “Listo” antes de que el mozo lo entregue.'},
 {k:'strict',label:'Estricto',desc:'Caja o dueño aprueba cada pedido antes de que entre a cocina. Después el jefe de cocina aprueba “Listo” y el mozo entrega.'}
];
const STEPS=[['account','Tu cuenta'],['local','Tu restaurante'],['done','Listo']];

const CHECK=<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4.5 4.5L19 7"/></svg>;
const MAIL=<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/></svg>;

function Steps({step}){
 const idx=step==='confirm'?0:STEPS.findIndex(s=>s[0]===step);
 return <ol className="reg-steps" aria-label="Pasos">
  {STEPS.map(([k,label],i)=><li key={k} className={i<idx?'done':i===idx?'on':''} aria-current={i===idx?'step':undefined}>
   <i>{i<idx?CHECK:i+1}</i><span>{k==='account'&&step==='confirm'?'Confirmá tu email':label}</span>
  </li>)}
 </ol>;
}

export default function Register(){
 const nav=useNavigate();
 const [boot,setBoot]=useState(true);
 const [user,setUser]=useState(null);
 const [step,setStep]=useState('account');
 const [acc,setAcc]=useState({e:'',p:'',p2:''});
 const [loc,setLoc]=useState({n:'',s:'',t:'10',mode:'simple'});
 const [slugTouched,setSlugTouched]=useState(false);
 const [err,setErr]=useState('');
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState('');
 const [created,setCreated]=useState(null);

 useEffect(()=>{
  let alive=true;
  sb.auth.getSession().then(({data})=>{
   if(!alive)return;
   const u=data.session?.user||null;
   setUser(u);setStep(u?'local':'account');setBoot(false);
  });
  const {data}=sb.auth.onAuthStateChange((event,s)=>{
   if(event==='SIGNED_OUT'){setUser(null);setStep('account')}
  });
  return ()=>{alive=false;data.subscription.unsubscribe()};
 },[]);

 const go=p=>{setErr('');setNotice('');setStep(p)};

 const createAccount=async e=>{
  e.preventDefault();setErr('');setNotice('');
  const email=acc.e.trim().toLowerCase();
  if(!EMAIL_RE.test(email))return setErr('Escribí un email válido.');
  if(acc.p.length<6)return setErr('La contraseña debe tener al menos 6 caracteres.');
  if(acc.p!==acc.p2)return setErr('Las contraseñas no coinciden.');
  setBusy(true);
  const {data,error}=await sb.auth.signUp({email,password:acc.p,options:{emailRedirectTo:location.origin+'/registro'}});
  setBusy(false);
  if(error)return setErr(error.message==='User already registered'?'Ese email ya tiene una cuenta. Iniciá sesión desde el panel o usá otro email.':errMsg(error));
  setAcc(a=>({...a,e:email,p:'',p2:''}));
  if(data.session){setUser(data.session.user);setStep('local');return}
  setNotice(`Te enviamos un correo a ${email} para confirmar tu cuenta. Abrí el enlace del mensaje y volvé a esta página para crear tu local.`);
  setStep('confirm');
 };

 const resend=async()=>{
  setErr('');setNotice('');
  const email=acc.e.trim().toLowerCase();
  if(!EMAIL_RE.test(email))return setErr('Escribí un email válido.');
  setBusy(true);
  const {error}=await sb.auth.resend({type:'signup',email,options:{emailRedirectTo:location.origin+'/registro'}});
  setBusy(false);
  if(error)return setErr(errMsg(error));
  setNotice('Te reenviamos el correo de confirmación. Revisá también la carpeta de spam.');
 };

 const setName=v=>{
  setLoc(s=>({...s,n:v,s:slugTouched?s.s:toSlug(v)}));
 };
 const setSlug=v=>{
  const c=cleanSlug(v);
  if(!c)setSlugTouched(false);
  else setSlugTouched(true);
  setLoc(s=>({...s,s:c}));
 };
 const blurSlug=()=>setLoc(s=>({...s,s:s.s.replace(/^-+|-+$/g,'')}));

 const createLocal=async e=>{
  e.preventDefault();setErr('');
  const name=loc.n.trim(),slug=loc.s.trim().replace(/^-+|-+$/g,''),tables=parseInt(loc.t,10);
  if(name.length<2)return setErr('Escribí el nombre de tu restaurante.');
  if(!/^[a-z0-9-]{3,40}$/.test(slug))return setErr('El identificador debe tener entre 3 y 40 caracteres: minúsculas, números y guiones.');
  if(!(tables>=1&&tables<=200))return setErr('Elegí una cantidad de mesas entre 1 y 200.');
  setBusy(true);
  const {data,error}=await sb.rpc('create_local',{p_name:name,p_slug:slug,p_tables:tables,p_kitchen_mode:loc.mode});
  setBusy(false);
  if(error){
   if(error.message==='no_autenticado'){setUser(null);setStep('account');return setErr('Tu sesión expiró. Volvé a crear tu cuenta o iniciá sesión.')}
   return setErr(errMsg(error));
  }
  setCreated({id:data,name,slug,tables,mode:loc.mode});
  setStep('done');
 };

 const switchAccount=async()=>{
  setErr('');setNotice('');
  await sb.auth.signOut();
  setUser(null);setAcc({e:'',p:'',p2:''});setSlugTouched(false);setLoc({n:'',s:'',t:'10',mode:'simple'});setStep('account');
 };

 if(boot)return <div className="auth"><div className="reg-card">
  <span className="overline">Pedidos QR</span><h1>Preparando todo…</h1>
 </div></div>;

 const email=user?.email||acc.e.trim().toLowerCase();
 const previewSlug=loc.s.replace(/^-+|-+$/g,'')||'tu-restaurante';

 return <div className="auth">
  <div className="reg-card">
   <div className="reg-top">
    <Link to="/" className="reg-back">← Volver al inicio</Link>
    <span className="overline">Pedidos QR · Nuevos restaurantes</span>
   </div>
   <Steps step={step}/>

   {step==='account'&&<>
    <h1>Registrá tu restaurante</h1>
    <p className="mu reg-sub">Creá tu cuenta y en pocos minutos vas a tener tu carta digital, tus mesas con QR y el panel para gestionar pedidos, cocina y caja.</p>
    <form className="stack" onSubmit={createAccount} noValidate>
     <label className="field"><span>Email</span>
      <input type="email" autoComplete="email" placeholder="dueño@turestaurante.com" value={acc.e} onChange={e=>setAcc({...acc,e:e.target.value})} disabled={busy}/>
     </label>
     <div className="reg-two">
      <label className="field"><span>Contraseña</span>
       <input type="password" autoComplete="new-password" placeholder="Mínimo 6 caracteres" value={acc.p} onChange={e=>setAcc({...acc,p:e.target.value})} disabled={busy}/>
      </label>
      <label className="field"><span>Repetir contraseña</span>
       <input type="password" autoComplete="new-password" placeholder="Otra vez" value={acc.p2} onChange={e=>setAcc({...acc,p2:e.target.value})} disabled={busy}/>
      </label>
     </div>
     {err&&<p className="err" role="alert">{err}</p>}
     <button className="big" type="submit" disabled={busy}>{busy?'Creando cuenta…':'Crear mi cuenta y seguir'}</button>
     <p className="mu reg-foot">¿Ya tenés cuenta? <Link to="/staff">Ingresá al panel</Link></p>
    </form>
   </>}

   {step==='confirm'&&<>
    <h1>Revisá tu email</h1>
    <p className="mu reg-sub">Te enviamos un enlace a <b>{acc.e.trim().toLowerCase()}</b> para confirmar tu cuenta. Cuando lo abras, volvés a esta página para crear tu restaurante.</p>
    <span className="reg-ic" aria-hidden="true">{MAIL}</span>
    {notice&&<p className="warn" role="status" style={{marginTop:14}}>{notice}</p>}
    {err&&<p className="err" role="alert" style={{marginTop:14}}>{err}</p>}
    <div className="stack">
     <button className="big" type="button" onClick={resend} disabled={busy}>{busy?'Reenviando…':'Reenviar correo de confirmación'}</button>
     <div className="row reg-row">
      <button type="button" onClick={()=>go('account')} disabled={busy}>Usar otro email</button>
      <Link className="reg-linkbtn" to="/staff">Ya confirmé, ingresar</Link>
     </div>
     <p className="mu reg-foot">Revisá también la carpeta de spam o promociones.</p>
    </div>
   </>}

   {step==='local'&&<>
    <h1>Armá tu restaurante</h1>
    <p className="mu reg-sub">Contanos cómo se llama tu local. Podés cambiar estos datos más adelante desde el panel.</p>
    {user&&<div className="reg-session">
     <span className="mu">Cuenta: <b>{email}</b></span>
     <div className="reg-session-actions">
      <Link to="/staff">Ir al panel</Link>
      <button type="button" className="ghost" onClick={switchAccount}>Usar otra cuenta</button>
     </div>
    </div>}
    <form className="stack" onSubmit={createLocal} noValidate>
     <label className="field"><span>Nombre del restaurante</span>
      <input placeholder="Ej: El Ombú" maxLength={80} value={loc.n} onChange={e=>setName(e.target.value)} disabled={busy} autoFocus/>
     </label>
     <label className="field"><span>Identificador para la dirección de tu carta</span>
      <input placeholder="mi-restaurante" maxLength={40} autoComplete="off" spellCheck="false" value={loc.s}
       onChange={e=>setSlug(e.target.value)} onBlur={blurSlug} disabled={busy}/>
     </label>
     <p className="mu reg-hint">La dirección de tu carta va a ser <code>{location.origin}/m/{previewSlug}/1</code> (el último número es la mesa). Usá minúsculas, números y guiones.</p>
     <label className="field"><span>Cantidad de mesas</span>
      <input type="number" inputMode="numeric" min="1" max="200" value={loc.t} onChange={e=>setLoc({...loc,t:e.target.value})} disabled={busy}/>
     </label>
     <div className="field" role="radiogroup" aria-label="Flujo de cocina">
      <span>Flujo de cocina</span>
      <div className="mode-opts">
       {MODES.map(m=><button type="button" key={m.k} role="radio" aria-checked={loc.mode===m.k} className={'mode-opt'+(loc.mode===m.k?' on':'')} onClick={()=>setLoc({...loc,mode:m.k})} disabled={busy}>
        <span className="mode-radio" aria-hidden="true"/><span className="mode-copy"><b>{m.label}{m.hint&&<em>{m.hint}</em>}</b><small>{m.desc}</small></span>
       </button>)}
      </div>
      <p className="mu reg-hint" style={{marginTop:2}}>Podés cambiarlo cuando quieras desde Dueño → Marca del local.</p>
     </div>
     {err&&<p className="err" role="alert">{err}</p>}
     <button className="big" type="submit" disabled={busy}>{busy?'Creando tu restaurante…':'Crear mi restaurante'}</button>
    </form>
   </>}

   {step==='done'&&created&&<>
    <span className="reg-done-ic" aria-hidden="true">{CHECK}</span>
    <h1>¡Listo, {created.name} ya está en marcha!</h1>
    <p className="mu reg-sub">Creamos tu local con {created.tables} {created.tables===1?'mesa':'mesas'} y el flujo de cocina <b>{FLOW_LABEL[created.mode]}</b>. Ya podés entrar al panel y cargar tu carta.</p>
    <div className="reg-summary">
     <div><span>Restaurante</span><b>{created.name}</b></div>
     <div><span>Identificador</span><b>{created.slug}</b></div>
     <div><span>Mesas</span><b>{created.tables}</b></div>
     <div><span>Cocina</span><b>{FLOW_LABEL[created.mode]}</b></div>
    </div>
    <div className="reg-next">
     <b>Próximos pasos</b>
     <ol>
      <li>Abrí la pestaña <b>Dueño</b>: la primera vez te vamos a pedir crear un <b>PIN de 4 a 6 números</b> para proteger la administración.</li>
      <li>En <b>Menú</b> agregá tus platos, precios, fotos y categorías.</li>
      <li>En <b>Mesas y caja</b> abrí una mesa e imprimí su QR para probar un pedido como cliente.</li>
     </ol>
    </div>
    <div className="stack">
     <button className="big" type="button" onClick={()=>nav('/staff')}>Ir a mi panel</button>
     <p className="mu reg-foot">La dirección de tu carta es <code>{location.origin}/m/{created.slug}/1</code> (cambiá el 1 por el número de mesa).</p>
    </div>
   </>}
  </div>
 </div>;
}
