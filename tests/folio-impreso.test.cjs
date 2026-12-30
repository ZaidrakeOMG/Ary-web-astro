// Test the actual photo-validation runtime using browser boundary doubles.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const runtime=fs.readFileSync(path.join(root,'src/lib/billing-runtime.js'),'utf8');
const template=fs.readFileSync(path.join(root,'src/pages/facturacion.astro'),'utf8');
const start=runtime.indexOf('  let ticketFoto = null;');
const end=runtime.indexOf('  const MAX_CONSTANCIA=',start);
assert.ok(start>=0 && end>start,'photo runtime found');
function harness(response, {width=900,height=400,type="image/jpeg",size=3000}={}) {
  const calls=[];
  const fields={
    'factura-foto-estado':{textContent:'',dataset:{}},
    'factura-ticket':{value:''},
    'error-factura':{hidden:false},
    'factura-foto-ticket':{addEventListener(name,callback){this.callback=callback;}},
  };
  const file={type,size};
  const encoded='A'.repeat(2000);
  const compressed='B'.repeat(1600);
  class FileReader {
    readAsDataURL(){this.result='data:'+type+';base64,'+encoded;this.onload();}
  }
  class Image {
    constructor(){this.naturalWidth=width;this.naturalHeight=height;}
    set src(value){this.onload();}
  }
  const canvas={getContext(){return {fillRect(){},drawImage(){}};},
    toDataURL(){return 'data:image/jpeg;base64,'+compressed;}};
  const context=vm.createContext({
    $:id=>fields[id], FileReader, Image, ready:true, reviewApproved:false,
    document:{createElement(){return canvas;}},
    async call(route,body){calls.push({route,body});if(response instanceof Error)throw response;return response;},
  });
  vm.runInContext(runtime.slice(start,end)+'\n globalThis.getTicket=()=>ticketFoto;',context);
  const change=()=>fields['factura-foto-ticket'].callback({currentTarget:{files:[file]}});
  return {fields,calls,encoded,compressed,change,file,context};
}

test('ticket sin barra: rellena el folio detectado, conserva ceros y muestra el origen',async()=>{
  const h=harness({folio:'0008430573',lectura:'folio_impreso'});
  await h.change();
  assert.equal(h.fields['factura-ticket'].value,'0008430573');
  assert.equal(h.fields['factura-foto-estado'].dataset.state,'ok');
  assert.match(h.fields['factura-foto-estado'].textContent,/Folio impreso leído/);
  assert.equal(h.context.getTicket().base64,h.encoded);
  assert.equal(h.context.getTicket().archivo,h.file);
  assert.deepEqual(h.calls.map(c=>[c.route,c.body.modo_ticket]),[['/validar-ticket','codigo_barras']]);
});

test('la lectura tradicional por código continúa funcionando',async()=>{
  const h=harness({folio:'0008430573'});
  await h.change();
  assert.equal(h.fields['factura-ticket'].value,'0008430573');
  assert.equal(h.fields['factura-foto-estado'].dataset.state,'ok');
});

test('una lectura rechazada no deja un folio utilizable',async()=>{
  const h=harness(new Error('No se pudo confirmar el folio'));
  h.fields['factura-ticket'].value='111111';
  await h.change();
  assert.equal(h.fields['factura-ticket'].value,'');
  assert.equal(h.context.getTicket(),null);
  assert.equal(h.fields['factura-foto-estado'].dataset.state,'error');
});

test('aviso antes del formulario e indicación para fotografiar FOLIO sin barras',()=>{
  const aviso=template.match(/<aside\b[^>]*id="factura-requiere-cliente"[^>]*>([\s\S]*?)<\/aside>/);
  assert.ok(aviso);
  assert.match(aviso[1],/Si aún no estás registrado/);
  assert.ok(aviso.index<template.indexOf('<form id="form-factura"'));
  const ayuda=template.match(/id="factura-foto-ayuda">([^<]*)<\/small>/);
  assert.match(ayuda[1],/FOLIO/);
  assert.match(template.match(/<input\b[^>]*id="factura-ticket"[^>]*>/)[0],/readonly/);
});

test('preserva exactamente los bytes de una foto pequeña de impresión matricial',async()=>{
  for(const type of ['image/webp','image/png','image/jpeg']){
    const h=harness({folio:'0008430573',lectura:'folio_impreso'},{type,width:480,height:202});
    await h.change();
    assert.equal(h.calls[0].body.foto_ticket,h.encoded);
  }
});

test('reduce una foto grande que supera el tamaño permitido',async()=>{
  for(const opts of [{width:3800,height:1800},{size:4*1024*1024}]){
    const h=harness({folio:'0008430573'},opts);
    await h.change();
    assert.equal(h.calls[0].body.foto_ticket,h.compressed);
  }
});
