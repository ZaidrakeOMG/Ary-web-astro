type Session = {client:string;station:string;date:string};
type Doc = {id:string;client:string;station:string;date:string;folio:string;files:{id:string;name:string}[]};
type EventRow = {created_at:string;user:string;action:string;folio:string};
type Page<T> = {items:T[];next_cursor:string|null};
const el = <T extends HTMLElement = HTMLElement>(id:string) => document.getElementById(id) as T;
const form = (id:string) => el<HTMLFormElement>(id);
const button = (id:string) => el<HTMLButtonElement>(id);
const base = '/api/control-documental';
let session:Session|null=null, count=0, requestId='', busy=false, csrf='';
let urls:string[]=[];
const status=(message:string)=>{el('status').textContent=message;};
const setHidden=(id:string,value:boolean)=>{el(id).hidden=value;};
const cleanPreview=()=>{urls.forEach(x=>URL.revokeObjectURL(x));urls=[];el('preview').replaceChildren();};
const newId=()=>crypto.randomUUID();
const resetEntry=()=>{form('record').reset();cleanPreview();requestId=newId();};
const stationName=(id:string)=>Array.from(form('session').querySelectorAll<HTMLOptionElement>('option')).find(x=>x.value===id)?.textContent||id;
async function api<T>(path:string,options:RequestInit={}):Promise<T>{
  const headers=new Headers(options.headers);
  headers.set('Accept','application/json');
  if(options.method==='POST') headers.set('X-CSRF-Token',csrf);
  const response=await fetch(base+path,{...options,headers,credentials:'same-origin',cache:'no-store',redirect:'error'});
  if(response.status===401||response.status===403){setHidden('module',true);throw new Error('Acceso interno no autorizado o sesión vencida.');}
  if(!response.ok) throw new Error(response.status===409?'El folio ya existe o requiere revisión.':response.status===413?'Los archivos superan el límite permitido.':'No se pudo completar la operación. Comprueba la conexión y vuelve a intentar.');
  if(!response.headers.get('content-type')?.includes('application/json'))throw new Error('El servicio documental todavía no está configurado.');
  return await response.json() as T;
}
const message=(e:unknown)=>e instanceof Error?e.message:'Error inesperado.';
const text=(data:FormData,key:string)=>String(data.get(key)||'').trim();
function stopSession(){
  session=null;count=0;el('count').textContent='0';setHidden('entry',true);setHidden('next',true);setHidden('record',false);form('session').hidden=false;resetEntry();status('Sesión finalizada. Puedes seleccionar otro cliente.');
}
form('session').addEventListener('submit',event=>{
  event.preventDefault();if(busy||session)return;
  const data=new FormData(form('session'));
  const client=text(data,'client'),station=text(data,'station'),date=text(data,'date');
  if(!client||!station||!date){status('Completa cliente, estación y fecha.');return;}
  session={client,station,date};count=0;el('count').textContent='0';
  el('context').textContent=client+' · '+stationName(station)+' · '+date;
  form('session').hidden=true;setHidden('entry',false);setHidden('next',true);setHidden('record',false);resetEntry();
  status('Sesión iniciada. Agrega el vale y ticket del primer folio.');
});
form('record').addEventListener('change',event=>{
  if(busy)return;
  // Changing input after an uncertain submission is disallowed until retry or explicit session end.
  if((event.target as HTMLInputElement).name!=='files')return;
  cleanPreview();
  const input=form('record').elements.namedItem('files') as HTMLInputElement;
  for(const f of Array.from(input.files||[])){
    const box=document.createElement('div'), label=document.createElement('small');label.textContent=f.name;
    if(['image/jpeg','image/png'].includes(f.type)){const img=document.createElement('img');const url=URL.createObjectURL(f);urls.push(url);img.src=url;img.alt='Vista previa de '+f.name;box.append(img);}
    box.append(label);el('preview').append(box);
  }
});
form('record').addEventListener('submit',async event=>{
  event.preventDefault();if(!session||busy)return;
  const data=new FormData(form('record'));const folio=text(data,'folio');const files=data.getAll('files').filter((x):x is File=>x instanceof File&&x.size>0);
  if(!folio||!files.length||files.length>10||files.some(f=>!['application/pdf','image/jpeg','image/png'].includes(f.type))||files.reduce((n,f)=>n+f.size,0)>25*1024*1024){status('Indica un folio y agrega entre 1 y 10 PDF/JPG/PNG, máximo 25 MB en total.');return;}
  data.set('folio',folio);data.set('voucher',text(data,'voucher'));data.set('client',session.client);data.set('station',session.station);data.set('date',session.date);data.set('request_id',requestId);
  busy=true;const controls=Array.from(form('record').querySelectorAll<HTMLInputElement|HTMLButtonElement>('input,button'));controls.forEach(x=>x.disabled=true);status('Registrando comprobante…');
  try{
    const result=await api<{id:string;committed:boolean}>('/documents',{method:'POST',body:data});
    if(!result.id||result.committed!==true)throw new Error('El servidor no confirmó el guardado. Reintenta el mismo comprobante.');
    count++;el('count').textContent=String(count);setHidden('record',true);setHidden('next',false);cleanPreview();status('Comprobante registrado correctamente.');
  }catch(e){status(message(e)+' Conserva los archivos y reintenta sin cambiar los datos.');}
  finally{busy=false;controls.forEach(x=>x.disabled=false);}
});
button('continue').addEventListener('click',()=>{resetEntry();setHidden('next',true);setHidden('record',false);status('Listo para el siguiente comprobante del mismo cliente.');});
for(const id of ['end','finish'])button(id).addEventListener('click',()=>{if(!busy)stopSession();});
function cell(row:HTMLTableRowElement,value:string){row.insertCell().textContent=value;}
function query(id:string,cursor:string|null){const data=new FormData(form(id)),params=new URLSearchParams();for(const [k,v] of data)if(typeof v==='string'&&v.trim())params.set(k,v.trim());const from=params.get('from'),to=params.get('to');if(from&&to&&from>to)throw new Error('La fecha inicial debe ser anterior o igual a la final.');if(cursor)params.set('cursor',cursor);params.set('limit','50');return params.toString();}
let docCursor:string|null=null,auditCursor:string|null=null, docVersion=0,auditVersion=0;
let docQuery='',auditQuery='';
async function loadDocs(more=false){
  const version=++docVersion;
  try{
    if(!more){docQuery=query('filters',null);docCursor=null;el('results').replaceChildren();setHidden('more',true);}
    const params=new URLSearchParams(docQuery);if(more&&docCursor)params.set('cursor',docCursor);
    const result=await api<Page<Doc>>('/documents?'+params);
    if(version!==docVersion)return;
    for(const d of result.items){const row=(el('results') as HTMLTableSectionElement).insertRow();cell(row,d.date);cell(row,d.client);cell(row,stationName(d.station));cell(row,d.folio);const files=row.insertCell();
      for(const file of d.files){const link=document.createElement('a');link.href=base+'/documents/'+encodeURIComponent(d.id)+'/files/'+encodeURIComponent(file.id);link.textContent=file.name;link.target='_blank';link.rel='noopener noreferrer';files.append(link,document.createElement('br'));}}
    docCursor=result.next_cursor;setHidden('more',!docCursor);el('resultInfo').textContent=el('results').children.length+' comprobantes encontrados.';
  }catch(e){if(version===docVersion)el('resultInfo').textContent=message(e);}
}
async function loadAudit(more=false){
  const version=++auditVersion;
  try{
    if(!more){auditQuery=query('auditFilters',null);auditCursor=null;el('events').replaceChildren();setHidden('auditMore',true);}
    const params=new URLSearchParams(auditQuery);if(more&&auditCursor)params.set('cursor',auditCursor);
    const result=await api<Page<EventRow>>('/audit?'+params);if(version!==auditVersion)return;
    for(const d of result.items){const row=(el('events') as HTMLTableSectionElement).insertRow();cell(row,d.created_at);cell(row,d.user);cell(row,d.action);cell(row,d.folio);}
    auditCursor=result.next_cursor;setHidden('auditMore',!auditCursor);el('auditInfo').textContent=el('events').children.length+' movimientos.';
  }catch(e){if(version===auditVersion)el('auditInfo').textContent=message(e);}
}
form('filters').addEventListener('submit',e=>{e.preventDefault();void loadDocs();});
form('filters').addEventListener('reset',()=>{queueMicrotask(()=>void loadDocs());});
form('auditFilters').addEventListener('submit',e=>{e.preventDefault();void loadAudit();});
button('more').addEventListener('click',()=>{void loadDocs(true);});
button('auditMore').addEventListener('click',()=>{void loadAudit(true);});
for(const control of document.querySelectorAll<HTMLButtonElement>('[data-panel]'))control.addEventListener('click',()=>{
  for(const panel of ['capture','archive','audit'])setHidden(panel,panel!==control.dataset.panel);
  for(const other of document.querySelectorAll<HTMLButtonElement>('[data-panel]'))other.classList.toggle('secondary',other!==control);
  if(control.dataset.panel==='archive')void loadDocs();if(control.dataset.panel==='audit')void loadAudit();
});
void (async()=>{try{const me=await api<{authorized:boolean;csrf:string}>('/session');if(me.authorized!==true||!me.csrf)throw new Error('Se requiere acceso interno autorizado.');csrf=me.csrf;setHidden('module',false);status('Acceso interno verificado.');}catch(e){status('Módulo no disponible: '+message(e));}})();
window.addEventListener('pagehide',cleanPreview);
