export {};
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
  // The backend must reject a changed payload using the same idempotency key.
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
  for(const panel of ['capture','archive','explorer','audit'])setHidden(panel,panel!==control.dataset.panel);
  for(const other of document.querySelectorAll<HTMLButtonElement>('[data-panel]'))other.classList.toggle('secondary',other!==control);
  if(control.dataset.panel==='explorer')void loadFolders();if(control.dataset.panel==='archive')void loadDocs();if(control.dataset.panel==='audit')void loadAudit();
});
void (async()=>{try{const me=await api<{authorized:boolean;csrf:string}>('/session');if(me.authorized!==true||!me.csrf)throw new Error('Se requiere acceso interno autorizado.');csrf=me.csrf;setHidden('module',false);button('scanLocal').hidden=!(me as {local_scan?:boolean}).local_scan;status('Acceso interno verificado.');}catch(e){status('Módulo no disponible: '+message(e));}})();
window.addEventListener('pagehide',cleanPreview);

type FolderEntry={key:string;label:string;count:number;document?:Doc};
let folderPath:{key:string;label:string}[]=[],folderItems:FolderEntry[]=[],folderCursor:string|null=null,folderVersion=0,listView=false;
function navigateFolder(path:{key:string;label:string}[]){folderPath=path;el<HTMLInputElement>('folderSearch').value='';void loadFolders();}
function drawFolders(){
  const nav=el('folderPath');nav.replaceChildren();
  const crumb=(label:string,depth:number)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',()=>navigateFolder(folderPath.slice(0,depth)));nav.append(b);};
  crumb('Clientes',0);folderPath.forEach((x,i)=>crumb('› '+x.label,i+1));button('folderBack').disabled=folderPath.length===0;
  const box=el('folderItems');box.classList.toggle('list',listView);box.replaceChildren();
  const q=el<HTMLInputElement>('folderSearch').value.trim().toLocaleLowerCase('es-MX');
  for(const item of folderItems.filter(x=>x.label.toLocaleLowerCase('es-MX').includes(q))){
    const tile=document.createElement(item.document?'article':'button');tile.className='folder-item';
    const icon=document.createElement('strong');icon.textContent=item.document?'📄':'📁';icon.setAttribute('aria-hidden','true');
    const label=document.createElement('span');label.textContent=item.label;tile.append(icon,label);
    if(item.document){const d=item.document;for(const file of d.files){const a=document.createElement('a');a.href=base+'/documents/'+encodeURIComponent(d.id)+'/files/'+encodeURIComponent(file.id);a.textContent=file.name;a.target='_blank';a.rel='noopener noreferrer';tile.append(a);}}
    else{(tile as HTMLButtonElement).type='button';const n=document.createElement('small');n.textContent=item.count+' comprobantes';tile.append(n);tile.addEventListener('click',()=>navigateFolder([...folderPath,{key:item.key,label:item.label}]));}
    box.append(tile);
  }
  el('folderInfo').textContent=box.children.length+' elementos visibles'+(folderCursor?' · hay más resultados':'');
}
async function loadFolders(more=false){
  const version=++folderVersion;
  if(!more){folderItems=[];folderCursor=null;drawFolders();}
  setHidden('folderMore',true);el('folderInfo').textContent='Consultando carpetas…';
  try{
    const params=new URLSearchParams();folderPath.forEach(x=>params.append('path',x.key));params.set('limit','50');if(more&&folderCursor)params.set('cursor',folderCursor);
    const result=await api<Page<FolderEntry>>('/folders?'+params);if(version!==folderVersion)return;
    folderItems.push(...result.items);folderCursor=result.next_cursor;drawFolders();setHidden('folderMore',!folderCursor);
  }catch(e){if(version===folderVersion){el('folderInfo').textContent=message(e);setHidden('folderMore',!folderCursor);}}
}
button('folderHome').addEventListener('click',()=>navigateFolder([]));
button('folderBack').addEventListener('click',()=>navigateFolder(folderPath.slice(0,-1)));
button('folderRefresh').addEventListener('click',()=>{void loadFolders();});
button('folderMore').addEventListener('click',()=>{void loadFolders(true);});
button('folderView').addEventListener('click',()=>{listView=!listView;button('folderView').textContent=listView?'Vista de cuadrícula':'Vista de lista';drawFolders();});
el('folderSearch').addEventListener('input',drawFolders);
button('scanLocal').addEventListener('click',async()=>{
  if(busy||!session)return;
  busy=true;const controls=Array.from(form('record').querySelectorAll<HTMLInputElement|HTMLButtonElement>('input,button'));controls.forEach(x=>x.disabled=true);
  status('Abriendo el controlador WIA en Windows…');
  try{
    const r=await fetch(base+'/scan',{method:'POST',headers:{'X-CSRF-Token':csrf},credentials:'same-origin',cache:'no-store',redirect:'error'});
    if(!r.ok||!r.headers.get('content-type')?.startsWith('image/jpeg'))throw new Error('No se obtuvo una imagen del escáner. Revisa el controlador o importa el archivo de Canon.');
    const input=form('record').elements.namedItem('files') as HTMLInputElement;
    const transfer=new DataTransfer();for(const file of Array.from(input.files||[]))transfer.items.add(file);
    transfer.items.add(new File([await r.blob()],'escaneo-'+Date.now()+'.jpg',{type:'image/jpeg'}));input.files=transfer.files;
    status('Escaneo recibido. Revisa el folio, los archivos y registra.');
  }catch(e){status(message(e));}
  finally{busy=false;controls.forEach(x=>x.disabled=false);(form('record').elements.namedItem('files') as HTMLInputElement).dispatchEvent(new Event('change',{bubbles:true}));}
});
