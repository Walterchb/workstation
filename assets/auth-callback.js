/* Retornos de Auth desde enlaces de acceso, confirmación y cambio de correo. */
(() => {
  'use strict';
  const accountTypes=new Set(['signup','magiclink','email_change']);
  const unavailable='Este enlace de correo venció o ya se utilizó. Puedes ingresar con tu contraseña o solicitar un nuevo enlace.';
  const secondAddress='Se confirmó una de las direcciones. Abre también el enlace que Supabase envió al otro correo para completar el cambio.';

  function read(location,history) {
    if (!location.hash && !location.search) return null;
    const url=new URL(location.href);
    const fragment=new URLSearchParams(url.hash.slice(1));
    const param=name=>fragment.get(name) || url.searchParams.get(name);
    const type=param('type');
    const partial=(!type || type==='email_change') && /confirm.*(?:other|second).*email/i.test(param('message') || '');
    if (!partial && !accountTypes.has(type)) return null;
    // Supabase envía las credenciales de la sesión en el fragmento.
    const link={
      partial, failed:Boolean(param('error') || param('error_code')),
      access:fragment.get('access_token'), refresh:fragment.get('refresh_token'),
      expiresAt:Number(fragment.get('expires_at')), expiresIn:Number(fragment.get('expires_in'))
    };
    for(const key of ['type','access_token','refresh_token','token_type','expires_at','expires_in','token_hash','code','error','error_code','error_description','message']) {
      url.searchParams.delete(key);
    }
    history.replaceState(history.state,'',url.pathname+url.search);
    return link;
  }

  async function resolve(link,{request,setSession,forgetSession,openCloud}) {
    const signIn=message=>({mode:'auth',user:null,state:null,message});
    if(link.failed) return signIn(unavailable);
    if(link.partial) return signIn(secondAddress);
    if(!link.access || !link.refresh) return signIn(unavailable);
    let member;
    try { member=await request('/auth/v1/user',undefined,link.access,'GET'); }
    catch(error) {
      if(error.code==='NETWORK' || error.code==='RATE_LIMIT') throw error;
      return signIn(unavailable);
    }
    if(!member?.id || !member.email) return signIn(unavailable);
    let installed=false;
    function clearLink() { link.access=null; link.refresh=null; }
    function dismiss() {
      clearLink();
      if(installed) { forgetSession(); installed=false; }
    }
    async function continueSession() {
      if(!installed) {
        if(!link.access || !link.refresh) throw new Error(unavailable);
        forgetSession();
        setSession({access_token:link.access,refresh_token:link.refresh,expires_at:link.expiresAt,expires_in:link.expiresIn,user:member});
        installed=true;
        clearLink();
      }
      return openCloud();
    }
    return {mode:'email-entry',email:member.email,continueSession,dismiss};
  }

  window.JAuthCallback=Object.freeze({read,resolve});
})();
