import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile), repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const secret=process.env.ARY_SCANNER_KEY, configured=process.env.ARY_SCANNER_ROOT;
if(!secret||secret.length<16||!configured)throw Error('Configura ARY_SCANNER_KEY (mínimo 16 caracteres) y ARY_SCANNER_ROOT fuera del sitio.');
const root=path.resolve(configured);const inside=(a,b)=>{const r=path.relative(a,b);return r===''||(!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r));};
if(inside(repo,root)||inside(root,repo)||root.toLowerCase().includes('inetpub'))throw Error('Almacenamiento debe estar fuera del repositorio y del sitio IIS.');
const reg=path.join(root,'registros'), host='127.0.0.1:8787';
await fs.mkdir(reg,{recursive:true});
const hash=b=>createHash('sha256').update(b).digest('hex'), authorized=v=>timingSafeEqual(Buffer.from(hash(v||'')),Buffer.from(hash('Bearer '+secret)));
const clean=(v,n=150)=>String(v??'').trim().slice(0,n), validDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const seg=v=>{v=clean(v);return (v.normalize('NFKC').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/^\.+|[. ]+$/g,'').slice(0,85)||'Sin identificar')+'_'+hash(v).slice(0,8);};
const fail=(status,msg)=>Object.assign(Error(msg),{status});
function fields(v){const type=clean(v.type),kind=clean(v.kind),date=clean(v.date);
 if(!['ARY Vales','Vales prepagados','Flotillas'].includes(type)||!['Ticket','Vale'].includes(kind))throw fail(400,'Tipo inválido.');
 if(date&&!validDate(date))throw fail(400,'Fecha inválida.');
 return {type,kind,date,client:clean(v.client),station:clean(v.station,100),folio:clean(v.folio,100)};
}
function location(r){return path.join('documentos',seg(r.type),seg(r.client||'Sin identificar'),seg(r.station||'Sin estación'),r.date?.slice(0,4)||'Sin año',r.date?.slice(0,7)||'Sin mes',r.date||'Sin fecha',seg(r.folio||'Sin folio'),r.id+'.'+r.ext);}
async function records(){return Promise.all((await fs.readdir(reg)).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n)).map(async n=>JSON.parse(await fs.readFile(path.join(reg,n),'utf8'))));}
async function read(id){if(!/^[a-f0-9-]{36}$/.test(id))throw fail(404,'No encontrado');try{return JSON.parse(await fs.readFile(path.join(reg,id+'.json'),'utf8'));}catch(e){if(e.code==='ENOENT')throw fail(404,'No encontrado');throw e;}}
async function save(r){const p=path.join(reg,r.id+'.json'),tmp=p+'.'+randomUUID()+'.tmp';await fs.writeFile(tmp,JSON.stringify(r,null,2),{flag:'wx'});await fs.rename(tmp,p);}
const visible=({file,original,sha,...r})=>r;
async function body(req,max){let n=0,parts=[];for await(const p of req){n+=p.length;if(n>max)throw fail(413,'Archivo demasiado grande.');parts.push(p);}return Buffer.concat(parts);}
async function ocr(p){try{const r=await run(process.env.ARY_TESSERACT||'tesseract',[p,'stdout','-l',process.env.ARY_OCR_LANG||'spa','--psm','6'],{timeout:60000,maxBuffer:1024*1024,windowsHide:true});return {ocr:r.stdout.slice(0,12000),ocrWarning:''};}catch{return {ocr:'',ocrWarning:'OCR no disponible o ilegible.'};}}
function polaris(folio,station){return new Promise((resolve,reject)=>{const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(repo,'scripts','scanner-polaris.ps1')],{windowsHide:true,stdio:['pipe','pipe','ignore']});let out='',done=false;const finish=(err,value)=>{if(done)return;done=true;clearTimeout(timer);err?reject(err):resolve(value);};const timer=setTimeout(()=>{child.kill();finish(Error('Timeout'));},20000);child.on('error',e=>finish(e));child.stdout.on('data',b=>{out+=b;if(out.length>100000){child.kill();finish(Error('Respuesta grande'));}});child.stdin.on('error',()=>{});child.on('close',code=>{try{if(code!==0)throw Error('Polaris');finish(null,JSON.parse(out));}catch(e){finish(e);}});child.stdin.end(JSON.stringify({folio,station}));});}
async function validate(r){r.status='Pendiente';r.amount=null;r.warning='';if(!r.folio||!r.station){r.warning='Falta folio o estación.';return;}if(!process.env.ARY_POLARIS_ODBC||!process.env.ARY_POLARIS_QUERY){r.warning='Consulta Polaris no configurada.';return;}try{const a=await polaris(r.folio,r.station);if(!a||clean(a.folio)!==r.folio||clean(a.estacion).toLowerCase()!==r.station.toLowerCase()||!clean(a.cliente)||!validDate(a.fecha)){r.warning='Sin coincidencia única en Polaris.';return;}Object.assign(r,{folio:clean(a.folio),station:clean(a.estacion),client:clean(a.cliente),date:a.fecha,amount:a.importe,status:'Validado'});}catch{r.warning='No se pudo consultar Polaris; revisar configuración.';}}
let serial=Promise.resolve();function exclusive(f){const p=serial.then(f,f);serial=p.catch(()=>{});return p;}
async function ingest(b,q){const input=fields(q),ext=b.subarray(0,5).toString()==='%PDF-'?'pdf':b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'png':b[0]===255&&b[1]===216&&b[2]===255?'jpg':'';
if(!ext)throw fail(400,'Solo PDF, JPG y PNG.');const batch=randomUUID(),work=path.join(root,'temporales',batch),original=path.join('originales',batch+'.'+ext);await fs.mkdir(work,{recursive:true});const src=path.join(work,'original.'+ext);await fs.writeFile(src,b);
try{let pages=[src];if(ext==='pdf'){try{await run(process.env.ARY_PDFTOPPM||'pdftoppm',['-f','1','-l','51','-r','300','-png',src,path.join(work,'pagina')],{timeout:120000,windowsHide:true,maxBuffer:1024*1024});}catch{throw fail(422,'No se pudo convertir PDF; revisa Poppler y el documento.');}pages=(await fs.readdir(work)).filter(n=>/^pagina-\d+\.png$/.test(n)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).map(n=>path.join(work,n));if(!pages.length||pages.length>50)throw fail(422,'PDF de 1 a 50 páginas.');}
const old=await records();let added=0,duplicates=0;
for(let i=0;i<pages.length;i++){const p=pages[i],bytes=await fs.readFile(p),sum=hash(bytes);if(old.some(x=>x.sha===sum&&x.type===input.type&&x.kind===input.kind)){duplicates++;continue;}const text=await ocr(p),r={...input,id:randomUUID(),sha:sum,ext:ext==='pdf'?'png':ext,original,name:clean(q.name),page:i+1,pages:pages.length,createdAt:new Date().toISOString(),...text,history:[]};
if(pages.length>1){r.folio='';r.client='';r.date='';}if(!r.folio)r.folio=text.ocr.match(/\bfolio\s*[:#.-]?\s*(\d{2,20})\b/i)?.[1]||'';await validate(r);r.file=location(r);if(!added){await fs.mkdir(path.join(root,'originales'),{recursive:true});await fs.copyFile(src,path.join(root,original));}const dest=path.join(root,r.file);await fs.mkdir(path.dirname(dest),{recursive:true});await fs.copyFile(p,dest);try{await save(r);}catch(e){await fs.unlink(dest).catch(()=>{});throw e;}old.push(r);added++;}
return {added,duplicates};}finally{await fs.rm(work,{recursive:true,force:true});}}
const json=(res,code,obj)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj));};
const server=http.createServer(async(req,res)=>{res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
try{if(req.headers.host!==host||(req.headers.origin&&req.headers.origin!=='http://'+host))throw fail(403,'Acceso local únicamente.');
const url=new URL(req.url,'http://'+host),p=url.pathname;
if(req.method==='GET'&&['/','/scanner/','/scanner-ui.js'].includes(p)){const js=p==='/scanner-ui.js';const f=js?path.join(repo,'public','scanner-ui.js'):path.join(repo,'dist','scanner','index.html');const b=await fs.readFile(f).catch(()=>{throw fail(503,'Compila primero el proyecto con npm run build.');});res.setHeader('Content-Type',js?'application/javascript; charset=utf-8':'text/html; charset=utf-8');res.end(b);return;}
if(!p.startsWith('/api/scanner'))throw fail(404,'No encontrado');if(!authorized(req.headers.authorization))throw fail(401,'Clave incorrecta.');
if(p==='/api/scanner'&&req.method==='GET'){json(res,200,{records:(await records()).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(visible)});return;}
if(p==='/api/scanner'&&req.method==='POST'){const b=await body(req,25*1024*1024);json(res,201,await exclusive(()=>ingest(b,Object.fromEntries(url.searchParams))));return;}
const match=p.match(/^\/api\/scanner\/([a-f0-9-]{36})(?:\/(imagen|original))?$/);
if(!match)throw fail(404,'No encontrado');const id=match[1];
if(req.method==='POST'&&!match[2]){const f=fields(JSON.parse((await body(req,8192)).toString()));const r=await exclusive(async()=>{const old=await read(id),r={...old,...f,history:[...old.history,{at:new Date().toISOString(),folio:old.folio,client:old.client,station:old.station,date:old.date,status:old.status}]};await validate(r);r.file=location(r);if(r.file!==old.file){const dest=path.join(root,r.file);await fs.mkdir(path.dirname(dest),{recursive:true});await fs.copyFile(path.join(root,old.file),dest);try{await save(r);}catch(e){await fs.unlink(dest).catch(()=>{});throw e;}await fs.unlink(path.join(root,old.file)).catch(()=>{});}else await save(r);return r;});json(res,200,visible(r));return;}
if(req.method==='GET'&&match[2]){const r=await read(id),original=match[2]==='original';const b=await fs.readFile(path.join(root,original?r.original:r.file));res.setHeader('Content-Type',original?'application/octet-stream':r.ext==='jpg'?'image/jpeg':'image/png');if(original)res.setHeader('Content-Disposition','attachment');res.end(b);return;}throw fail(405,'Método inválido');
}catch(e){if(!res.headersSent)json(res,e.status||500,{msg:e.status?e.message:'Error interno de almacenamiento o procesamiento.'});else res.end();}});
server.requestTimeout=300000;server.listen(8787,'127.0.0.1',()=>console.log('Scanner ARY: http://127.0.0.1:8787/scanner/'));
