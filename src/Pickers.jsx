import {useCallback,useEffect,useId,useRef,useState} from 'react';

const cx=(...xs)=>xs.filter(Boolean).join(' ');
const pad2=n=>String(n).padStart(2,'0');
const ymd=d=>`${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`;
const parseYmd=s=>{
 const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s||''));
 if(!m)return null;
 const d=new Date(+m[1],+m[2]-1,+m[3],12);
 return d.getFullYear()===+m[1]&&d.getMonth()===+m[2]-1&&d.getDate()===+m[3]?d:null;
};
const fmtDay=s=>{const d=parseYmd(s);return d?`${pad2(d.getDate())}/${pad2(d.getMonth()+1)}/${d.getFullYear()}`:''};
const MONTHS=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const WEEKDAYS=['LU','MA','MI','JU','VI','SA','DO'];

const ChevronIcon=()=><svg className="pick-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>;
const CalendarIcon=()=><svg className="pick-cal" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 11h18"/></svg>;
const CheckIcon=()=><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>;
const ArrowIcon=({dir})=><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={dir==='prev'?'m15 6-6 6 6 6':'m9 6 6 6-6 6'}/></svg>;

function useDismiss(ref,onClose,active,restoreRef){
 useEffect(()=>{
  if(!active)return;
  const onDown=e=>{if(ref.current&&!ref.current.contains(e.target))onClose()};
  const onKey=e=>{
   if(e.key==='Escape'&&ref.current&&ref.current.contains(document.activeElement)){
    e.preventDefault();e.stopPropagation();onClose();restoreRef?.current?.focus();
   }
  };
  document.addEventListener('pointerdown',onDown);
  document.addEventListener('keydown',onKey,true);
  return()=>{document.removeEventListener('pointerdown',onDown);document.removeEventListener('keydown',onKey,true)};
 },[ref,onClose,active,restoreRef]);
}

export function CustomSelect({value,onChange,options,ariaLabel='Elegir opción',className=''}){
 const [open,setOpen]=useState(false);
 const [active,setActive]=useState(-1);
 const wrapRef=useRef(null),btnRef=useRef(null),listRef=useRef(null);
 const uid=useId();
 const close=useCallback(()=>{setOpen(false);setActive(-1)},[]);
 useDismiss(wrapRef,close,open,btnRef);

 const selectedIdx=Math.max(0,options.findIndex(o=>o.value===value));
 const selected=options[selectedIdx];

 useEffect(()=>{
  if(!open)return;
  const i=Math.max(0,options.findIndex(o=>o.value===value));
  setActive(i);
  const t=setTimeout(()=>listRef.current?.focus(),0);
  return()=>clearTimeout(t);
 },[open]); // eslint-disable-line react-hooks/exhaustive-deps

 useEffect(()=>{
  if(!open||active<0)return;
  document.getElementById(`${uid}-opt-${active}`)?.scrollIntoView({block:'nearest'});
 },[active,open,uid]);

 const choose=i=>{
  const o=options[i];
  if(o)onChange(o.value);
  close();
  btnRef.current?.focus();
 };
 const openAt=idx=>{setOpen(true);setActive(idx)};
 const onTriggerKey=e=>{
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();
   if(!open)openAt(selectedIdx);
  }else if(e.key==='Home'||e.key==='End'){
   e.preventDefault();
   openAt(e.key==='Home'?0:options.length-1);
  }
 };
 const onListKey=e=>{
  const n=options.length;
  if(!n)return;
  if(e.key==='ArrowDown'){e.preventDefault();setActive(a=>(a+1)%n)}
  else if(e.key==='ArrowUp'){e.preventDefault();setActive(a=>(a-1+n)%n)}
  else if(e.key==='Home'){e.preventDefault();setActive(0)}
  else if(e.key==='End'){e.preventDefault();setActive(n-1)}
  else if(e.key==='Enter'||e.key===' '){e.preventDefault();if(active>=0)choose(active)}
  else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();btnRef.current?.focus()}
  else if(e.key==='Tab'){close()}
 };

 return <div className={cx('pick',className,open&&'is-open')} ref={wrapRef}>
  <button type="button" ref={btnRef} className="pick-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} onClick={()=>{if(open)close();else openAt(selectedIdx)}} onKeyDown={onTriggerKey}>
   <span className="pick-val">{selected?.label}</span>
   <ChevronIcon/>
  </button>
  {open&&<ul className="pick-menu" role="listbox" tabIndex={-1} ref={listRef} aria-label={ariaLabel} aria-activedescendant={active>=0?`${uid}-opt-${active}`:undefined} onKeyDown={onListKey}>
   {options.map((o,i)=><li key={o.value} id={`${uid}-opt-${i}`} role="option" aria-selected={o.value===value} className={cx('pick-opt',o.value===value&&'is-sel',i===active&&'is-active')} onMouseEnter={()=>setActive(i)} onClick={()=>choose(i)}>
    <span>{o.label}</span>
    {o.value===value&&<CheckIcon/>}
   </li>)}
  </ul>}
 </div>;
}

export function DatePicker({value,onChange,today='',align='start',ariaLabel='Elegir fecha'}){
 const [open,setOpen]=useState(false);
 const wrapRef=useRef(null),btnRef=useRef(null);
 const close=useCallback(()=>setOpen(false),[]);
 useDismiss(wrapRef,close,open,btnRef);

 const todayKey=today||ymd(new Date());
 const initial=parseYmd(value)||parseYmd(todayKey)||new Date();
 const [view,setView]=useState({y:initial.getFullYear(),m:initial.getMonth()});

 const openCal=()=>{
  const b=parseYmd(value)||parseYmd(todayKey)||new Date();
  setView({y:b.getFullYear(),m:b.getMonth()});
  setOpen(true);
 };
 const move=delta=>setView(v=>{
  let m=v.m+delta,y=v.y;
  if(m<0){m=11;y--}else if(m>11){m=0;y++}
  return {y,m};
 });
 const pick=k=>{
  onChange(k);
  setOpen(false);
  btnRef.current?.focus();
 };
 const clear=()=>{
  onChange('');
  setOpen(false);
  btnRef.current?.focus();
 };

 const firstOffset=(new Date(view.y,view.m,1,12).getDay()+6)%7;
 const cells=[];
 for(let i=0;i<42;i++){
  const d=new Date(view.y,view.m,1-firstOffset+i,12);
  cells.push({key:ymd(d),day:d.getDate(),inMonth:d.getMonth()===view.m});
 }

 return <div className={cx('pick pick-date',open&&'is-open')} ref={wrapRef}>
  <button type="button" ref={btnRef} className="pick-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel} onClick={()=>{if(open)close();else openCal()}}>
   <span className={cx('pick-val',!value&&'is-empty')}>{value?fmtDay(value):'Elegir fecha'}</span>
   <CalendarIcon/>
  </button>
  {open&&<div className={cx('dp-pop',align==='end'&&'is-end')} role="dialog" aria-label={ariaLabel}>
   <div className="dp-head">
    <button type="button" className="dp-nav" onClick={()=>move(-1)} aria-label="Mes anterior"><ArrowIcon dir="prev"/></button>
    <b className="dp-title">{MONTHS[view.m]} {view.y}</b>
    <button type="button" className="dp-nav" onClick={()=>move(1)} aria-label="Mes siguiente"><ArrowIcon dir="next"/></button>
   </div>
   <div className="dp-week" aria-hidden="true">{WEEKDAYS.map(w=><span key={w}>{w}</span>)}</div>
   <div className="dp-grid">
    {cells.map(c=>{
     const isSel=c.key===value;
     const isToday=c.key===todayKey;
     return <button type="button" key={c.key} className={cx('dp-day',!c.inMonth&&'is-out',isToday&&'is-today',isSel&&'is-sel')} aria-pressed={isSel} aria-current={isToday?'date':undefined} aria-label={`${c.day} de ${MONTHS[Number(c.key.slice(5,7))-1]} de ${c.key.slice(0,4)}`} onClick={()=>pick(c.key)}>{c.day}</button>;
    })}
   </div>
   <div className="dp-foot">
    <button type="button" className="dp-link" onClick={clear}>Borrar</button>
    <button type="button" className="dp-link dp-today-btn" onClick={()=>pick(todayKey)}>Hoy</button>
   </div>
  </div>}
 </div>;
}
