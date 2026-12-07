'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const {webcrypto} = require('node:crypto');

const modelSource = readFileSync(path.resolve(__dirname, '../assets/model.js'), 'utf8');
const storeSource = readFileSync(path.resolve(__dirname, '../assets/store.js'), 'utf8');
const config = {supabaseUrl:'https://work.test', supabasePublishableKey:'sb_publishable_test'};
const copy = data => JSON.parse(JSON.stringify(data));
const matchesCode = expected => error => error.code === expected;
function sessionCache() {
  const entries = new Map();
  return {entries, getItem:key => entries.get(key) ?? null, setItem:(key,val) => entries.set(key,val), removeItem:key => entries.delete(key)};
}
function openTab(fetch, settings = config, credentials = sessionCache(), href = 'https://pages.example/work/index.html') {
  const legacy = {value:'<datos locales previos>',reads:0,writes:0,removals:0};
  const location = new URL(href);
  const sandbox = {
    JORNADA_CONFIG:settings, fetch, URL, URLSearchParams, Date, Intl, crypto:webcrypto, setTimeout, clearTimeout, AbortController, atob,
    location, history:{replaceState(_state, _title, url) { location.href = new URL(url, location).href; }}, sessionStorage:credentials,
    localStorage:{getItem(){legacy.reads++;return legacy.value},setItem(){legacy.writes++},removeItem(){legacy.removals++}}
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(modelSource,ctx);
  vm.runInContext(storeSource,ctx);
  return {store:ctx.JStore, model:ctx.JModel, location, credentials, legacy};
}

// Las solicitudes se resuelven en memoria y nunca salen del proceso de prueba.
function service() {
  const api = {requests:[], records:new Map(), offline:false, droppedWrites:0, expiresIn:3600, refreshDenied:false};
  const send = (status, data) => ({status,ok:status>=200 && status<300,text:async()=>JSON.stringify(data)});
  const tokens = (email, ttl) => ({
    user:{id:'id-'+email, email}, access_token:'jwt:'+email, refresh_token:'ref:'+email,
    expires_at:Math.floor(Date.now()/1000)+ttl
  });
  api.fetch = async (url, options) => {
    const {pathname,search,origin} = new URL(url);
    assert.equal(origin,config.supabaseUrl);
    assert.equal(options.cache,'no-store');
    assert.equal(options.headers.apikey,config.supabasePublishableKey);
    const body = JSON.parse(options.body);
    api.requests.push({pathname,search,body});
    if(api.offline) throw new TypeError('offline');
    if(pathname === '/auth/v1/token' && search.includes('grant_type=password')) {
      if(body.password !== 'pass') return send(400,{error_code:'invalid_credentials'});
      return send(200,tokens(body.email,api.expiresIn));
    }
    if(pathname === '/auth/v1/token' && search.includes('grant_type=refresh_token')) {
      if(api.refreshDenied) return send(400,{error_code:'refresh_token_not_found'});
      return send(200,tokens(body.refresh_token.slice(4),3600));
    }
    if(pathname === '/auth/v1/logout') return send(204,null);
    if(!options.headers.Authorization?.startsWith('Bearer jwt:'))return send(401,{});
    const account=options.headers.Authorization.slice('Bearer jwt:'.length);
    const row=api.records.get(account)||{revision:0,document:null};
    if(pathname === '/rest/v1/rpc/jornada_leer') return send(200,{revision:row.revision, document:row.document});
    assert.equal(pathname,'/rest/v1/rpc/jornada_guardar');
    if(row.revision === body.p_revision){
      api.records.set(account,{revision:row.revision+1,document:body.p_document,last:body.p_operation});
    }else if(!(row.revision===body.p_revision+1 && row.last===body.p_operation && JSON.stringify(row.document)===JSON.stringify(body.p_document))){
      return send(409,{code:'PT409'});
    }
    if(api.droppedWrites>0) {api.droppedWrites--;throw new Error('Respuesta interrumpida después del guardado');}
    return send(200,body.p_revision+1);
  };
  return api;
}

test('Sin configuración o sin transporte compatible se detiene antes de habilitar el espacio',async()=>{
  for(const settings of [{},{supabaseUrl:config.supabaseUrl},{...config,supabasePublishableKey:'sb_secret_ejemplo'},null]) {
    const app=openTab(()=>assert.fail('Se llamó a la red sin configuración'),settings);
    await assert.rejects(app.store.boot(),matchesCode('CONFIG'));
    await assert.rejects(app.store.signIn('x','pass'),matchesCode('CONFIG'));
    await assert.rejects(app.store.save(app.model.empty()),matchesCode('AUTH'));
    assert.deepEqual([app.legacy.reads,app.legacy.writes,app.legacy.removals],[0,0,0]);
  }
  await assert.rejects(openTab(undefined).store.boot(),matchesCode('CONFIG'));
});

test('Una cuenta nueva inicia en blanco y sólo crea una fila en la primera edición guardada',async()=>{
  const api=service(),app=openTab(api.fetch);
  assert.equal((await app.store.boot()).mode,'auth');
  assert.equal(api.requests.length,0);
  await assert.rejects(app.store.signIn('ana','incorrecta'),matchesCode('CREDENTIALS'));
  const {state,mode,user}=await app.store.signIn('ana','pass');
  assert.equal(mode,'cloud');assert.equal(user.email,'ana');
  assert.deepEqual(copy(state),{version:1,goals:[],tasks:[]});
  assert.equal(api.records.size,0);
  const row=app.model.task({title:'Gestionar expediente reservado',date:'2026-11-12'});
  state.tasks.push(row);
  await app.store.save(state);
  assert.deepEqual(api.records.get('ana').document,copy(state));
  assert.deepEqual([app.legacy.reads,app.legacy.writes,app.legacy.removals],[0,0,0]);
  assert.equal(app.credentials.entries.size,1);
  for(const raw of app.credentials.entries.values()) {
    const stored=JSON.parse(raw);
    assert.deepEqual(Object.keys(stored).sort(),['access_token','expires_at','refresh_token','user']);
    assert.ok(!raw.includes(row.title));assert.ok(!raw.includes(row.id));
  }
  const renewed=openTab(api.fetch,config,app.credentials);
  const existing=await renewed.store.boot();
  assert.deepEqual(copy(existing.state),copy(state));
  assert.equal(api.records.get('ana').revision,1);
});

test('Bajo corte de red o lectura incompatible no se habilita una agenda vacía ni se sobrescribe la remota',async()=>{
  const api=service(),app=openTab(api.fetch);
  const original={version:1,goals:[],tasks:[app.model.task({title:'Antecedente'})],futureMetadata:{ref:'estable'}};
  api.records.set('ana',{revision:7,document:original});
  api.offline=true;
  await assert.rejects(app.store.signIn('ana','pass'),matchesCode('NETWORK'));
  api.offline=false;
  assert.deepEqual(copy((await app.store.signIn('ana','pass')).state),copy(original));
  const restored=openTab(api.fetch,config,app.credentials);
  api.offline=true;
  await assert.rejects(restored.store.boot(),matchesCode('NETWORK'));
  await assert.rejects(restored.store.save(restored.model.empty()),matchesCode('AUTH'));
  api.offline=false;
  assert.equal((await restored.store.boot()).state.tasks.length,1);
  assert.equal(api.records.get('ana').revision,7);
  const corrupt={version:1,goals:[],tasks:[{id:'a'}]};
  api.records.set('ana',{revision:8,document:corrupt});
  await assert.rejects(restored.store.boot(),matchesCode('DATA'));
  await assert.rejects(restored.store.save(restored.model.empty()),matchesCode('AUTH'));
  assert.equal(api.records.get('ana').revision,8);
  assert.equal(api.requests.filter(r=>r.pathname.endsWith('guardar')).length,0);
});

test('Reintentos de una confirmación perdida usan el mismo id y una pestaña desactualizada recibe conflicto',async()=>{
  const api=service(),one=openTab(api.fetch),two=openTab(api.fetch);
  const state=(await one.store.signIn('ana','pass')).state;
  const old=(await two.store.signIn('ana','pass')).state;
  state.tasks.push(one.model.task({title:'Cierre'}));
  api.droppedWrites=2;
  await assert.rejects(one.store.save(state),matchesCode('NETWORK'));
  assert.equal(api.records.get('ana').revision,1);
  await one.store.save(state);
  assert.equal(api.records.get('ana').revision,1);
  const sent=api.requests.filter(x=>x.pathname.endsWith('guardar'));
  assert.equal(sent.length,3);assert.equal(new Set(sent.map(x=>x.body.p_operation)).size,1);
  old.tasks.push(two.model.task({title:'Desde otra pestaña'}));
  await assert.rejects(two.store.save(old),matchesCode('CONFLICT'));
  assert.equal((await two.store.boot()).state.tasks[0].title,'Cierre');
});

test('Renovación, cierre normal o sin conexión y cambio de cuenta conservan el aislamiento',async()=>{
  const api=service(),tab=openTab(api.fetch);api.expiresIn=-1;
  const previous=(await tab.store.signIn('ana','pass')).state;
  assert.ok(api.requests.some(r=>r.search.includes('grant_type=refresh_token')));
  previous.tasks.push(tab.model.task({title:'Sólo Ana'}));
  await tab.store.save(previous);
  await tab.store.signOut();assert.equal(tab.credentials.entries.size,0);
  api.expiresIn=3600;
  assert.equal((await tab.store.signIn('otra','pass')).state.tasks.length,0);
  api.offline=true;
  assert.equal((await tab.store.signOut()).mode,'auth');
  assert.equal(tab.credentials.entries.size,0);
  assert.equal((await tab.store.boot()).mode,'auth');
  assert.equal(api.records.get('ana').document.tasks[0].title,'Sólo Ana');
  assert.equal(api.records.has('otra'),false);
});

test('Una renovación denegada quita credenciales de la pestaña y exige ingreso',async()=>{
  const api=service(),tab=openTab(api.fetch);api.expiresIn=-1;api.refreshDenied=true;
  await assert.rejects(tab.store.signIn('ana','pass'),matchesCode('AUTH'));
  assert.equal((await tab.store.boot()).mode,'auth');assert.equal(tab.credentials.entries.size,0);
  assert.equal(api.records.size,0);
});

test('La identidad y la foto del perfil se conservan con el historial en Supabase y jamás pasa a las credenciales de la pestaña',async()=>{
  const api=service(),app=openTab(api.fetch),other=openTab(api.fetch);
  const original=app.model.empty();
  original.tasks.push(app.model.task({title:'Seguimiento histórico'}));
  original.goals.push({id:'a',title:'Reporte',description:'',color:'#336699',status:'En curso',result:'',achievedOn:''});
  const dateSnapshot=copy(original);
  api.records.set('ana',{revision:5,document:dateSnapshot});
  const state=(await app.store.signIn('ana','pass')).state;
  assert.equal(state.profile,undefined);
  const jpeg='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAEAAQDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABAb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCVAPTT/9k=';
  assert.equal(app.model.validProfilePhoto(jpeg),true);
  const updates={givenNames:'Ana',familyNames:'Pérez',name:'PÉREZ, ANA',photo:jpeg};
  app.model.saveProfile(state,{},updates);
  await app.store.save(state);
  const loaded=(await openTab(api.fetch,config,app.credentials).store.boot()).state;
  assert.deepEqual(copy(loaded.profile),updates);
  assert.deepEqual(copy(loaded.tasks),dateSnapshot.tasks);
  assert.deepEqual(copy(loaded.goals),dateSnapshot.goals);
  assert.equal(api.records.get('ana').revision,6);
  assert.equal((await other.store.signIn('otra','pass')).state.profile,undefined);
  assert.deepEqual([app.legacy.reads,app.legacy.writes,app.legacy.removals],[0,0,0]);
  for(const raw of app.credentials.entries.values()) {assert.ok(!raw.includes(jpeg));assert.ok(!raw.includes(updates.name));}
  assert.throws(()=>app.model.saveProfile(state,{},updates),/cambió/);
  for(const bad of ['https://servidor.invalid/foto.jpg','data:image/svg+xml,<svg/>','data:image/jpeg;base64,/9j/AABB',
    'data:image/jpeg;base64,/9j/'+ 'A'.repeat(100000)]) {
    assert.throws(()=>app.model.saveProfile(state,updates,{...updates,photo:bad}),/JPEG/);
    assert.deepEqual(copy(state.profile),updates);
  }
  app.model.saveProfile(state,updates,{...updates,photo:''});
  await app.store.save(state);
  assert.equal(api.records.get('ana').document.profile.photo,'');
  assert.deepEqual(api.records.get('ana').document.tasks,dateSnapshot.tasks);
});

test('La identidad conserva nombres compuestos, admite acentos y separa los campos de los alias antiguos',()=>{
  const {model}=openTab(service().fetch);
  const state=model.empty();
  state.profile={name:'A. Díaz',photo:'',preferencia:'conservar'};
  assert.equal(model.hasProfileIdentity(state.profile),false);
  const values={givenNames:'  Mari\u0301a   José ',familyNames:"de  la   Peña O’Neill "};
  model.saveProfile(state,state.profile,values);
  assert.equal(model.hasProfileIdentity(state.profile),true);
  assert.deepEqual(copy(state.profile),{
    givenNames:'María José',familyNames:'de la Peña O’Neill',name:'DE LA PEÑA O’NEILL, MARÍA JOSÉ',photo:'',preferencia:'conservar'
  });
  assert.equal(model.hasProfileIdentity({...state.profile,name:'Otro alias'}),false);
  const expected={...state.profile};
  for (const invalid of [{givenNames:''},{familyNames:'   '},{givenNames:'---'},{familyNames:'A, B'},
    {givenNames:'Ana\nMaría'},{familyNames:'X'.repeat(80)}]) {
    assert.throws(()=>model.saveProfile(state,expected,{...expected,...invalid}));
    assert.deepEqual(copy(state.profile),expected);
  }
  assert.deepEqual(copy(model.profileIdentity({givenNames:'Ł',familyNames:'李'})),{givenNames:'Ł',familyNames:'李',name:'李, Ł'});
});

test('Dos dispositivos completan el mismo perfil sin perder cambios del documento o sustituir la identidad confirmada',async()=>{
  const api=service(), other=openTab(api.fetch);
  const first=openTab(async(url,options)=>{
    if (url.endsWith('/jornada_guardar') && !api.records.has('ana')) {
      const doc=first.model.empty();
      doc.tasks.push(first.model.task({title:'Registro de otra pestaña'}));
      api.records.set('ana',{revision:1,document:doc});
    }
    return api.fetch(url,options);
  });
  await Promise.all([first.store.signIn('ana','pass'),other.store.signIn('ana','pass')]);
  const id=first.store.activeOwner(), names={givenNames:'María',familyNames:'Pérez'};
  await assert.rejects(first.store.completeProfile('id-ajena',names),matchesCode('AUTH'));
  await assert.rejects(first.store.completeProfile(id,{givenNames:'María',familyNames:''}),/apellido/);
  const saved=await first.store.completeProfile(id,names);
  assert.equal(saved.state.profile.name,'PÉREZ, MARÍA');
  assert.equal(saved.state.tasks[0].title,'Registro de otra pestaña');
  assert.equal(api.records.get('ana').revision,2);
  const again=await other.store.completeProfile(id,{givenNames:'Otro',familyNames:'Nombre'});
  assert.deepEqual(copy(again.state),copy(saved.state));
  assert.equal(api.records.get('ana').revision,2);
});

test('Reintentar el alta tras una respuesta perdida recupera el nombre confirmado y la revisión sin duplicar la escritura',async()=>{
  const api=service(), app=openTab(api.fetch);
  const {user}=await app.store.signIn('ana','pass');
  const names={givenNames:'Ana',familyNames:'Díaz'};
  api.droppedWrites=2;
  await assert.rejects(app.store.completeProfile(user.id,names),matchesCode('NETWORK'));
  const opened=await app.store.completeProfile(user.id,names);
  assert.equal(opened.state.profile.name,'DÍAZ, ANA');
  assert.equal(api.records.get('ana').revision,1);
});

test('El saldo se solicita con la sesión de su titular y no se reintenta para otra cuenta',async()=>{
  const api=service(), bodies=[];
  let release, mode='ok';
  const summary={ref:null,model:'',sample:0,average:null,spent:0,missing:0,balance:null,count:null};
  const app=openTab(async(url,options)=>{
    if (!url.endsWith('/workhub_chat_budget_sync')) return api.fetch(url,options);
    bodies.push([options.headers.Authorization,JSON.parse(options.body)]);
    if (mode==='wait') await new Promise(resolve=>{release=resolve;});
    if (mode==='disconnect') throw new Error('offline');
    if (mode==='missing') return {status:404,ok:false,text:async()=>'{}'};
    return {status:200,ok:true,text:async()=>JSON.stringify(summary)};
  });
  await app.store.signIn('ana','pass');
  await assert.rejects(app.store.syncChatBudget('id-otra'),matchesCode('AUTH'));
  assert.equal(bodies.length,0);
  assert.deepEqual(copy(await app.store.syncChatBudget('id-ana')),summary);
  assert.deepEqual(bodies[0],['Bearer jwt:ana',{p_reference:null,p_entries:[]}]);
  mode='missing';
  await assert.rejects(app.store.syncChatBudget('id-ana'),e=>e.code==='CONFIG' && e.message.includes('chat-budget.sql'));
  mode='wait';
  const inFlight=app.store.syncChatBudget('id-ana',{reference:{usd:6,at:10,changedAt:11}});
  await app.store.signOut(); await app.store.signIn('otra','pass');
  mode='disconnect'; release();
  await assert.rejects(inFlight,matchesCode('AUTH'));
  assert.equal(bodies.length,3);
  assert.deepEqual(bodies.at(-1),['Bearer jwt:ana',{p_reference:{usd:6,at:10,changedAt:11},p_entries:[]}]);
  mode='ok';
  assert.deepEqual(copy(await app.store.syncChatBudget('id-otra')),summary);
});

const recoveryHref = 'https://pages.example/work/?theme=light#access_token=from-email&refresh_token=private-refresh&type=recovery&expires_in=3600';
const authReply = (status, value) => ({status, ok:status >= 200 && status < 300, text:async () => JSON.stringify(value)});

test('Solicitar recuperación respeta la subruta del sitio y responde de forma neutra a correos desconocidos', async () => {
  const calls = [];
  const tab = openTab(async (url, options) => {
    calls.push({url:new URL(url), options});
    if (calls.length === 2) return authReply(400,{error_code:'user_not_found'});
    if (calls.length === 3) return authReply(429,{});
    return authReply(200,{});
  });
  assert.equal((await tab.store.boot()).mode, 'auth');
  await tab.store.requestPasswordReset('  registrada@example.test  ');
  await tab.store.requestPasswordReset('otra@example.test');
  await assert.rejects(tab.store.requestPasswordReset('otra@example.test'),matchesCode('RATE_LIMIT'));
  assert.equal(calls[0].url.origin, config.supabaseUrl);
  assert.equal(calls[0].url.pathname, '/auth/v1/recover');
  assert.equal(calls[0].url.searchParams.get('redirect_to'), 'https://pages.example/work/');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.apikey, config.supabasePublishableKey);
  assert.equal(calls[0].options.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(calls[0].options.body), {email:'registrada@example.test'});
  assert.equal(tab.credentials.entries.size, 0);
});

test('El enlace funciona en otro navegador y cambia sólo la cuenta del correo aunque haya otra sesión', async () => {
  const credentials = sessionCache();
  await openTab(service().fetch, config, credentials).store.signIn('sesion-anterior', 'pass');
  const calls = [];
  const tab = openTab(async (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, config.supabaseUrl);
    assert.equal(options.headers.Authorization, 'Bearer from-email');
    assert.equal(options.credentials, 'omit');
    calls.push([options.method, parsed.pathname + parsed.search, options.body && JSON.parse(options.body)]);
    if (parsed.pathname === '/auth/v1/user') return authReply(200,{id:'cuenta-del-enlace', email:'titular@example.test'});
    return authReply(204, null);
  }, config, credentials, recoveryHref);
  // La URL deja de contener credenciales antes de ejecutar boot, incluso con otros parámetros.
  assert.equal(tab.location.href, 'https://pages.example/work/?theme=light');
  const result = await tab.store.boot();
  assert.equal(result.mode, 'recovery');
  assert.equal(result.email, 'titular@example.test');
  assert.equal(result.user, null);
  assert.equal(result.state, null);
  assert.equal(credentials.entries.size, 0);
  await assert.rejects(tab.store.save(tab.model.empty()), matchesCode('AUTH'));
  await tab.store.updateRecoveredPassword('Mi nueva clave 45!');
  assert.deepEqual(calls, [
    ['GET', '/auth/v1/user', undefined],
    ['PUT', '/auth/v1/user', {password:'Mi nueva clave 45!'}],
    ['POST', '/auth/v1/logout?scope=local', {}]
  ]);
  assert.equal((await tab.store.boot()).mode, 'auth');
  await assert.rejects(tab.store.updateRecoveredPassword('otra'), matchesCode('RECOVERY_EXPIRED'));
  assert.equal(credentials.entries.size, 0);
});

test('El enlace vencido o incompleto se limpia y ofrece recuperación sin cargar otra cuenta', async () => {
  for (const suffix of ['#type=recovery', '#type=recovery&error_code=otp_expired',
      '?error=access_denied&error_code=otp_expired&error_description=privado', '#error=access_denied&error_description=privado']) {
    const credentials = sessionCache();
    await openTab(service().fetch, config, credentials).store.signIn('sesion-anterior','pass');
    const tab = openTab(() => assert.fail('No debe consultar agenda ni usar otro token'), config, credentials, 'https://pages.example/work/' + suffix);
    const result = await tab.store.boot();
    assert.equal(result.mode, 'recovery-error');
    assert.doesNotMatch(result.message, /privado/);
    assert.equal(tab.location.href, 'https://pages.example/work/');
    assert.equal(credentials.entries.size, 0);
    await assert.rejects(tab.store.updateRecoveredPassword('otra'), matchesCode('RECOVERY_EXPIRED'));
    tab.store.cancelPasswordRecovery();
    assert.equal((await tab.store.boot()).mode, 'auth');
  }
});

test('Una clave rechazada se puede corregir y un token rechazado jamás actualiza la cuenta guardada', async () => {
  let updates = 0;
  const tab = openTab(async (_url, options) => {
    if (options.method === 'GET') return authReply(200,{id:'cuenta-del-enlace'});
    assert.equal(options.method, 'PUT');
    updates++;
    if (updates === 1) return authReply(422,{error_code:'same_password'});
    return authReply(401,{error_code:'bad_jwt'});
  }, config, sessionCache(), recoveryHref);
  assert.equal((await tab.store.boot()).mode, 'recovery');
  await assert.rejects(tab.store.updateRecoveredPassword('anterior'), matchesCode('PASSWORD'));
  await assert.rejects(tab.store.updateRecoveredPassword('nueva'), matchesCode('RECOVERY_EXPIRED'));
  await assert.rejects(tab.store.updateRecoveredPassword('otra'), matchesCode('RECOVERY_EXPIRED'));
  assert.equal(updates, 2);
  assert.equal((await tab.store.boot()).mode, 'recovery-error');
});

test('Salir del restablecimiento descarta la credencial y las anclas normales no abren el formulario', async () => {
  const calls = [];
  const tab = openTab(async (url, options) => {
    calls.push(options.method);
    return authReply(200, {id:'cuenta-del-enlace'});
  }, config, sessionCache(), recoveryHref);
  assert.equal((await tab.store.boot()).mode, 'recovery');
  tab.store.cancelPasswordRecovery();
  assert.equal((await tab.store.boot()).mode, 'auth');
  await assert.rejects(tab.store.updateRecoveredPassword('otra'), matchesCode('RECOVERY_EXPIRED'));
  assert.deepEqual(calls, ['GET', 'POST']);
  const normal = openTab(() => assert.fail('Sin red'), config, sessionCache(), 'https://pages.example/work/#agenda');
  assert.equal((await normal.store.boot()).mode, 'auth');
  assert.equal(normal.location.hash, '#agenda');
});

test('Una desconexión permite revalidar el mismo enlace y un token inválido se descarta', async () => {
  let attempts = 0;
  const tab = openTab(async (_url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer from-email');
    attempts++;
    if (attempts === 1) throw new TypeError('Sin conexión');
    return authReply(200,{id:'titular'});
  }, config, sessionCache(), recoveryHref);
  const interrupted = await tab.store.boot();
  assert.equal(interrupted.mode, 'recovery-error');
  assert.equal(interrupted.retryable, true);
  assert.equal((await tab.store.boot()).mode, 'recovery');
  assert.equal(attempts, 2);
  const invalid = openTab(async () => authReply(401,{error_code:'bad_jwt'}), config, sessionCache(), recoveryHref);
  const rejected = await invalid.store.boot();
  assert.equal(rejected.mode, 'recovery-error');
  assert.equal(rejected.retryable, false);
  await assert.rejects(invalid.store.updateRecoveredPassword('una clave nueva'), matchesCode('RECOVERY_EXPIRED'));
});

test('Actualizar tras un movimiento de equipo conserva la revisión del borrador en edición',async()=>{
  const api=service(),app=openTab(api.fetch), peer=openTab(api.fetch);
  const opened=await app.store.signIn('ana@test','pass');
  await peer.store.signIn('ana@test','pass');
  const next=copy(opened.state);
  next.tasks.push(peer.model.task({title:'Tarea compartida'}));
  await peer.store.save(next);
  assert.equal(await app.store.refreshAgenda(()=>false),null);
  const fresh=await app.store.refreshAgenda(()=>true);
  assert.equal(fresh.tasks[0].title,'Tarea compartida');
  fresh.tasks[0].comment='Actualización posterior';
  await app.store.save(fresh);
  assert.equal(api.records.get('ana@test').document.tasks[0].comment,'Actualización posterior');
});

test('Una invitación se verifica al crear la contraseña y abre la cuenta correspondiente en Mis equipos, incluso en otro navegador',async()=>{
  const secret='f'.repeat(64),calls=[], cache=sessionCache();
  await openTab(service().fetch,config,cache).store.signIn('sesion-antigua','pass');
  let attempts=0;
  const tab=openTab(async(url,opts)=>{
    const {pathname}=new URL(url);
    const body=opts.body?JSON.parse(opts.body):undefined;
    calls.push(pathname);
    if(pathname==='/auth/v1/verify'){
      assert.deepEqual(body,{token_hash:secret,type:'invite'});
      assert.equal(opts.headers.Authorization,undefined);
      return authReply(200,{access_token:'nuevo',refresh_token:'refresh',expires_in:3600,user:{id:'nuevo-id',email:'equipo@ejemplo.invalid'}});
    }
    assert.equal(opts.headers.Authorization,'Bearer nuevo');
    if(pathname==='/auth/v1/user'){
      assert.equal(opts.method,'PUT');
      if(++attempts===1)return authReply(422,{error_code:'weak_password'});
      return authReply(200,{id:'nuevo-id',email:'equipo@ejemplo.invalid'});
    }
    assert.equal(pathname,'/rest/v1/rpc/jornada_leer');
    return authReply(200,{revision:0,document:null});
  },config,cache,'https://pages.example/work/#activar='+secret);
  assert.equal((await tab.store.boot()).mode,'activation');
  assert.deepEqual(calls,[]);
  assert.equal(tab.location.hash,'#equipos');assert.equal(cache.entries.size,0);
  await assert.rejects(tab.store.activateInvitation('débil'),matchesCode('PASSWORD'));
  assert.equal(cache.entries.size,0);
  const result=await tab.store.activateInvitation('Otra clave 123!');
  assert.equal(result.mode,'cloud');assert.equal(result.user.id,'nuevo-id');
  assert.deepEqual(calls,['/auth/v1/verify','/auth/v1/user','/auth/v1/user','/rest/v1/rpc/jornada_leer']);
});
test('Un enlace usado, cancelado o incompleto nunca actualiza una sesión ajena',async()=>{
  const token='f'.repeat(64);
  const app=openTab(async(url)=>{
    assert.equal(new URL(url).pathname,'/auth/v1/verify');
    return authReply(403,{error_code:'otp_expired'});
  },config,sessionCache(),'https://pages.example/#activar='+token);
  await app.store.boot();
  await assert.rejects(app.store.activateInvitation('prueba'),matchesCode('INVITE_EXPIRED'));
  assert.equal(app.store.activeOwner(),null);
  assert.equal((await app.store.boot()).mode,'auth');
  const bad=openTab(()=>assert.fail('red inesperada'),config,sessionCache(),'https://pages.example/#activar=no');
  assert.equal((await bad.store.boot()).mode,'activation-error');
  bad.store.cancelInvitation();
  assert.equal((await bad.store.boot()).mode,'auth');
});
test('Los enlaces invite emitidos directamente por Auth aplican la contraseña al usuario verificado y mantienen el contexto de equipo',async()=>{
  const calls=[];
  const app=openTab(async(url,opts)=>{
    const {pathname}=new URL(url);calls.push(opts.method+' '+pathname);
    assert.equal(opts.headers.Authorization,'Bearer de-auth');
    if(pathname==='/auth/v1/user')return authReply(200,{id:'invitado',email:'persona@ejemplo.invalid'});
    return authReply(200,{revision:0,document:null});
  },config,sessionCache(),'https://pages.example/work/#type=invite&access_token=de-auth&refresh_token=continuar&expires_in=3600');
  assert.equal((await app.store.boot()).mode,'activation');
  assert.deepEqual(calls,[]);
  assert.equal((await app.store.activateInvitation('creada')).user.id,'invitado');
  assert.deepEqual(calls,['GET /auth/v1/user','PUT /auth/v1/user','POST /rest/v1/rpc/jornada_leer']);
  assert.equal(app.location.hash,'#equipos');
});

test('Las vacaciones se guardan en la cuenta y se recuperan en otro dispositivo sin generar filas',async()=>{
  const api=service(), desktop=openTab(api.fetch),phone=openTab(api.fetch);
  const {state}=await desktop.store.signIn('ana','pass');
  const row=desktop.model.task({date:'2026-12-31',title:'Entrega',segments:[{start:'08:00',end:'08:30'}]});
  state.tasks.push(row);
  const period={id:desktop.model.id(),from:'2026-12-30',to:'2027-01-03'};
  desktop.model.applyVacationChanges(state,[],[period]);
  await desktop.store.save(state);
  const fromPhone=(await phone.store.signIn('ana','pass')).state;
  assert.deepEqual(copy(phone.model.vacationAt(fromPhone,'2027-01-01')),copy(period));
  assert.deepEqual(copy(fromPhone.tasks),[copy(row)]);
  assert.equal((await openTab(api.fetch).store.signIn('otra','pass')).state.vacations,undefined);
  phone.model.applyVacationChanges(fromPhone,fromPhone.vacations,[]);
  await phone.store.save(fromPhone);
  const refreshed=(await openTab(api.fetch).store.signIn('ana','pass')).state;
  assert.equal(refreshed.vacations,undefined);
  assert.deepEqual(copy(refreshed.tasks),[copy(row)]);
});
