const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../assets/auth-callback.js'),'utf8');
function harness(value){
  const window={};
  vm.runInNewContext(source,{window,URL,URLSearchParams});
  const history={replaceState(_,__,newPath){history.cleaned=newPath;}};
  const link=window.JAuthCallback.read(new URL('https://ejemplo.test/work/?idioma=es'+value),history);
  const calls=[];
  const api={
    async request(path,_body,token,method){calls.push([method,path,token]);return {id:'user1',email:'invitada@example.test'};},
    forgetSession(){calls.push('forget');},
    setSession(session){calls.push(['session',session]);},
    async openCloud(){calls.push('open');return {mode:'cloud'};}
  };
  return {link,history,calls,api,resolve:()=>window.JAuthCallback.resolve(link,api)};
}
test('Los enlaces de acceso, alta y cambio verifican la identidad, limpian la URL y esperan la elección del usuario',async()=>{
  for(const type of ['signup','magiclink','email_change']){
    const h=harness('#access_token=test-access&refresh_token=test-refresh&expires_in=500&type='+type);
    assert.equal(h.history.cleaned,'/work/?idioma=es');
    const result=await h.resolve();
    assert.equal(result.email,'invitada@example.test');
    assert.equal(result.mode,'email-entry');
    assert.deepEqual(h.calls,[['GET','/auth/v1/user','test-access']]);
    assert.equal((await result.continueSession()).mode,'cloud');
    assert.equal(h.calls[2][1].user.id,'user1');
    assert.equal(h.calls[2][1].refresh_token,'test-refresh');
    assert.equal(h.link.access,null);
  }
});
test('El cambio de correo pendiente en dos direcciones y los enlaces vencidos no abren una sesión',async()=>{
  const h=harness('#message=Confirmation+link+accepted.+Please+proceed+to+confirm+link+sent+to+the+other+email');
  assert.match((await h.resolve()).message,/otro correo/);assert.equal(h.calls.length,0);
  const d=harness('#type=magiclink&error_code=otp_expired');
  assert.match((await d.resolve()).message,/venció/);assert.equal(d.calls.length,0);
  const e=harness('#access_token=X&refresh_token=Y&type=signup');
  e.api.request=async()=>{throw Object.assign(new Error(),{code:'AUTH'});};
  assert.equal((await e.resolve()).mode,'auth');
});
test('La alternativa de otra cuenta descarta el enlace y otros destinos conservan su ruta',async()=>{
  const h=harness('#access_token=X&refresh_token=Y&type=magiclink');
  const view=await h.resolve();view.dismiss();
  await assert.rejects(view.continueSession());
  assert.equal(h.calls.length,1);
  for(const suffix of ['#equipos','#type=recovery&access_token=A','#type=invite&access_token=A','#equipo-alta=ejemplo']){
    const h=harness(suffix);
    assert.equal(h.link,null);assert.equal(h.history.cleaned,undefined);
  }
});
