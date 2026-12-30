/* Almacenamiento de Workance. Cargar después de config.js y del modelo. */
(() => {
  "use strict";

  const conflictMessage = "La agenda cambió en otra pestaña o dispositivo. Recarga la página y vuelve a aplicar tu cambio.";
  const authMessage = "Tu sesión venció. Vuelve a iniciar sesión para guardar.";
  const expiredRecoveryMessage = "Este enlace venció o ya se utilizó. Solicita uno nuevo para cambiar tu contraseña.";
  // GitHub Pages puede alojar varias aplicaciones en el mismo dominio.
  const appPath = location.pathname.replace(/index\.html$/i, "").replace(/\/$/, "");
  let config;
  let mode = "auth";
  let user = null;
  let session = null;
  let activation = readInvitationLink();
  let accountCallback = window.JAuthCallback?.read(location, window.history);
  let recovery = readRecoveryLink();
  let revision = null;
  let pendingWrite = null;
  let busy = false;
  let renewal = null;
  let chatRequest = null;
  let bufferedChatOwner = null;

  function failure(code, message, status = 0) {
    return Object.assign(new Error(message), { code, status });
  }

  function readConfig() {
    const value = window.JORNADA_CONFIG;
    if (!value) throw failure("CONFIG", "No se pudo cargar config.js. Comprueba que esté junto a index.html.");
    const url = String(value.supabaseUrl || "").trim().replace(/\/+$/, "");
    const key = String(value.supabasePublishableKey || "").trim();
    if (!url || !key) throw failure("CONFIG", "Completa la URL de tu proyecto Supabase y su clave publicable en config.js para habilitar el acceso.");
    let parsed;
    try { parsed = new URL(url); } catch { /* Se valida abajo. */ }
    if (!parsed || parsed.protocol !== "https:" || parsed.username || parsed.password ||
        parsed.search || parsed.hash || parsed.pathname !== "/") {
      throw failure("CONFIG", "La URL en config.js debe ser la URL HTTPS de tu proyecto Supabase.");
    }
    if (!key.startsWith("sb_publishable_")) {
      let role;
      try {
        const payload = key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        role = JSON.parse(atob(payload)).role;
      } catch { /* También descarta claves secretas y tokens mal formados. */ }
      if (role !== "anon") throw failure("CONFIG", "Usa la clave publicable de Supabase o la clave anon heredada en config.js.");
    }
    if (typeof fetch !== "function" || typeof AbortController !== "function") {
      throw failure("CONFIG", "Abre Workance en un navegador actualizado con conexión HTTPS a Supabase.");
    }
    return { url: parsed.origin, key, sessionKey: "jornada:v1:sesion:" + parsed.origin + appPath };
  }

  function validDocument(doc) {
    return !!doc && doc.version === 1 && Array.isArray(doc.tasks) && Array.isArray(doc.goals);
  }

  function view(state = null) {
    return { mode, user, state };
  }

  function forgetSession() {
    chatRequest?.abort();
    bufferedChatOwner = null;
    session = null;
    user = null;
    revision = null;
    pendingWrite = null;
    mode = "auth";
    try { if (config) sessionStorage.removeItem(config.sessionKey); } catch { /* Sesión en memoria cerrada. */ }
  }

  function setSession(value) {
    if (!value?.access_token || !value?.refresh_token || !value?.user?.id) {
      throw failure("AUTH", "Supabase no devolvió una sesión válida. Vuelve a ingresar.");
    }
    // Esta clave contiene exclusivamente la credencial de la pestaña, nunca el documento de trabajo.
    session = {
      access_token: value.access_token, refresh_token: value.refresh_token,
      expires_at: Number(value.expires_at) || Math.floor(Date.now() / 1000) + (Number(value.expires_in) || 0),
      user: { id: value.user.id, email: value.user.email || "" }
    };
    try { sessionStorage.setItem(config.sessionKey, JSON.stringify(session)); }
    catch { /* Sigue en memoria si el navegador impide guardar la sesión. */ }
  }

  function sendRequest(path, body, token, signal, method, accept) {
    const headers = { "Content-Type": "application/json", apikey: config.key };
    if (token) headers.Authorization = "Bearer " + token;
    if (accept) headers.Accept = accept;
    return fetch(config.url + path, {
      method, headers, body: JSON.stringify(body), signal,
      cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer"
    });
  }

  async function request(path, body, token, method = "POST") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), path.endsWith("/functions/v1/workance-invite") ? 40000 : 12000);
    let response;
    let raw;
    try {
      response = await sendRequest(path, body, token, controller.signal, method);
      raw = await response.text();
    } catch {
      throw failure("NETWORK", "No se pudo confirmar la operación. Revisa tu conexión y vuelve a intentarlo.");
    } finally { clearTimeout(timeout); }
    let data = null;
    if (raw) {
      try { data = JSON.parse(raw); }
      catch {
        if (response.ok) throw failure("NETWORK", "No se pudo confirmar la respuesta de Supabase. Vuelve a intentar.");
      }
    }
    if (!response.ok) {
      const status = response.status;
      const teams = /\/(workance_teams|workance_space|workance_calendar_space|workance_unlink|workance_member_directory|workance_team_people|workance_absences|workance_area_shares)$/.test(path);
      if (path.endsWith("/functions/v1/workance-invite") && status !== 401) {
        const error = failure(status === 404 && !data?.code ? "INVITE_SETUP" : String(data?.code || "INVITE_DELIVERY"),
          String(data?.message || (status === 404 ? "Despliega la función workance-invite en Supabase." : "No se pudo confirmar el envío de la invitación.")).slice(0,350), status);
        if (typeof data?.invitationId === "string") error.invitationId = data.invitationId;
        throw error;
      }
      if (path.endsWith("/workance_absences") && data?.code === "PGRST202") {
        throw failure("TEAMS_SETUP","Instala supabase/team-absences.sql en el proyecto para consultar las ausencias compartidas.",status);
      }
      if (teams && data?.code === "PGRST202" && !path.endsWith("/workance_teams")) {
        throw failure("TEAMS_SETUP", "Instala la actualización de espacios en Supabase. Consulta docs/espacios.html.", status);
      }
      if (teams && data?.code === "PGRST202") {
        throw failure("TEAMS_SETUP", "Para habilitar Mis equipos, ejecuta supabase/teams.sql en el SQL Editor del proyecto.", status);
      }
      if (teams || path.endsWith("/jornada_guardar")) {
        const readable = ["PT400","PT403","PT404","PT409","PT410","PT422","42501","22023"].includes(data?.code);
        if (readable && typeof data.message === "string" && (teams || data.message !== "La agenda ya cambió en otra sesión.")) {
          const code = status === 403 || data.code === "42501" ? "ACCESS" : status === 409 ? "CONFLICT" : "TEAM_INPUT";
          throw failure(code, data.message.slice(0,450),status);
        }
      }
      if (status === 409 || data?.code === "PT409") throw failure("CONFLICT", conflictMessage, status);
      if (status === 429) throw failure("RATE_LIMIT", "Demasiados intentos. Espera un momento y vuelve a ingresar.", status);
      if (status >= 500 || status === 408) throw failure("NETWORK", "Supabase no pudo confirmar la operación. Intenta nuevamente.", status);
      const authCode = data?.error_code || data?.code;
      if (path === "/auth/v1/verify" && (status === 401 || status === 403 || ["otp_expired","invalid_token","validation_failed"].includes(authCode))) {
        throw failure("INVITE_EXPIRED", invalidInvite, status);
      }
      if (path.startsWith("/auth/v1/recover?") && authCode === "user_not_found") return null;
      if (path === "/auth/v1/user") {
        if (authCode === "weak_password") throw failure("PASSWORD", "Elige una contraseña más larga que combine letras, números y símbolos.", status);
        if (authCode === "same_password") throw failure("PASSWORD", "La contraseña debe ser diferente de la anterior.", status);
        if (status === 401 || ["bad_jwt", "user_not_found", "session_not_found", "session_expired", "reauthentication_needed"].includes(authCode)) {
          throw failure("RECOVERY_EXPIRED", expiredRecoveryMessage, status);
        }
        if (status === 403) throw failure("ACCESS", "Tu cuenta requiere una verificación adicional para cambiar la contraseña.", status);
      }
      if (path.startsWith("/rest/") && (data?.code === "PGRST202" || status === 404)) {
        if (path.endsWith("/workhub_chat_budget_sync")) {
          throw failure("CONFIG", "Para sincronizar el saldo, ejecuta supabase/chat-budget.sql en el SQL Editor de tu proyecto.", status);
        }
        throw failure("CONFIG", "Supabase no encuentra la función de Workance. Ejecuta supabase/schema.sql en el proyecto configurado.", status);
      }
      if (data?.code === "42501" || status === 403) {
        throw failure("ACCESS", "Supabase denegó el acceso. Verifica que ejecutaste el esquema completo y que tu cuenta está habilitada.", status);
      }
      if (data?.code === "invalid_credentials" || data?.error_code === "invalid_credentials") {
        throw failure("CREDENTIALS", "El correo o la contraseña son incorrectos.", status);
      }
      if (data?.code === "email_not_confirmed" || data?.error_code === "email_not_confirmed") {
        throw failure("CREDENTIALS", "Confirma tu correo antes de ingresar.", status);
      }
      if (status === 401) throw failure("AUTH", "No se pudo autenticar la solicitud. Revisa tu sesión y la clave publicable en config.js.", status);
      throw failure("REQUEST", "Supabase rechazó la solicitud. Verifica los datos y la configuración del proyecto.", status);
    }
    return data;
  }

  async function renewSession(current) {
    try {
      const updated = await request("/auth/v1/token?grant_type=refresh_token", { refresh_token: current.refresh_token });
      if (session !== current || updated?.user?.id !== current.user.id) throw failure("AUTH", authMessage);
      setSession(updated);
    } catch (error) {
      if (error.code === "AUTH" || [400, 401, 403].includes(error.status)) {
        if (session === current) forgetSession();
        throw failure("AUTH", authMessage);
      }
      throw error;
    }
  }

  async function refreshSession() {
    if (!session) throw failure("AUTH", authMessage);
    // El chat puede coincidir con un guardado. El refresh token solo se canjea una vez.
    if (renewal?.session === session) return renewal.promise;
    const flight = { session, promise: renewSession(session) };
    renewal = flight;
    try { return await flight.promise; }
    finally { if (renewal === flight) renewal = null; }
  }

  async function rpc(name, body, expectedUser, retryNetwork = true) {
    function checkSession() {
      if (!session || (expectedUser !== undefined &&
          (mode !== "cloud" || session.user.id !== expectedUser || user?.id !== expectedUser))) {
        throw failure("AUTH", authMessage);
      }
    }
    checkSession();
    if (Date.now() / 1000 + 45 >= session.expires_at) await refreshSession();
    const path = "/rest/v1/rpc/" + name;
    const send = () => {
      checkSession();
      return request(path, body, session.access_token);
    };
    try {
      return await send();
    } catch (error) {
      checkSession();
      if (error.status === 401) {
        await refreshSession();
        try { return await send(); }
        catch (retryError) {
          checkSession();
          if (retryError.status === 401) { forgetSession(); throw failure("AUTH", authMessage); }
          throw retryError;
        }
      }
      // Los RPC son de solo lectura o idempotentes por identificador de operación.
      if (error.code === "NETWORK" && retryNetwork) return send();
      throw error;
    }
  }

  async function syncChatBudget(owner, {reference = null, entries = []} = {}) {
    if (!owner) throw failure("AUTH", authMessage);
    const summary = await rpc("workhub_chat_budget_sync", {p_reference:reference, p_entries:entries}, owner);
    if (session?.user.id !== owner || user?.id !== owner) throw failure("AUTH", authMessage);
    if (!summary || !Number.isSafeInteger(summary.missing) || !Number.isSafeInteger(summary.sample) ||
        typeof summary.spent !== "number") {
      throw failure("DATA", "No se pudo leer el saldo de la cuenta.");
    }
    return summary;
  }

  async function suggestActivityTitles(owner,query) {
    const currentUser = user;
    if (!owner || activeOwner() !== owner) return [];
    const result = await rpc("workance_activity_suggestions",{p_query:query},owner,false);
    if (activeOwner() !== owner || currentUser !== user || !Array.isArray(result)) return [];
    return result;
  }

  async function readAgenda(owner) {
    const data = await rpc("jornada_leer", {}, owner);
    if (!Number.isSafeInteger(data?.revision) || data.revision < 0 ||
        (data.revision === 0 ? data.document !== null : !validDocument(data.document))) {
      throw failure("DATA", "La versión de la agenda guardada no se puede abrir. Revisa los datos en Supabase.");
    }
    const document = data.revision === 0 ? window.JModel.empty() : data.document;
    try { window.JModel.validate(document); }
    catch { throw failure("DATA", "La agenda recibida de Supabase tiene un formato incompatible. Revisa los registros guardados antes de continuar."); }
    return {revision:data.revision,document};
  }

  async function openCloud() {
    // Un fallo de lectura tampoco habilita escritura sobre una revisión desconocida.
    revision = null;
    const data = await readAgenda();
    revision = data.revision;
    pendingWrite = null;
    mode = "cloud";
    user = session.user;
    return view(data.document);
  }

  function activeOwner() {
    return mode === "cloud" && session?.user.id === user?.id && revision !== null ? user.id : null;
  }

  async function scopedRequest(name,action,args,readOnly) {
    const owner=activeOwner(), currentUser=user;
    if (!owner) throw failure("AUTH",authMessage);
    const result=await rpc(name,{p_action:action,p_args:args},owner,readOnly);
    if (activeOwner() !== owner || user !== currentUser) throw failure("AUTH",authMessage);
    return result;
  }

  const teamsRequest=(action,args)=>scopedRequest("workance_teams",action,args,action === "index" || action === "team");
  const spaceRequest=(action,args)=>action==='memberDirectory'
    ? scopedRequest("workance_member_directory",action,args,true)
    : scopedRequest(
    ["unlinkPreview","unlink"].includes(action) ? "workance_unlink" : "workance_space",action,args,
    ["catalog","goal-names","meta","revision","agenda","notes","analysis","goals","record","threads","chat","search","reminders","updates","unlinkPreview"].includes(action));
  async function teamAbsences(teamId,from,to,userId=null) {
    const owner=activeOwner(), currentUser=user;
    if (!owner) throw failure("AUTH",authMessage);
    const data=await rpc("workance_absences",{p_team_id:teamId,p_from:from,p_to:to,p_user_id:userId},owner);
    if (activeOwner()!==owner || user!==currentUser) throw failure("AUTH",authMessage);
    if (data?.teamId!==teamId || data.from!==from || data.to!==to || !Array.isArray(data.absences) ||
        (userId && data.absences.some(period=>period.userId!==userId))) {
      throw failure("DATA","No se pudo verificar la disponibilidad del equipo.");
    }
    return data;
  }

  const teamPeopleRequest=(action,args)=>scopedRequest("workance_team_people",action,args,true);
  const chatMentionRequest=(action,args)=>scopedRequest("workance_chat_mentions",action,args,true);
  const mentionArea=(teamId,ownerId,kind,id)=>scopedRequest("workance_mention_area","get",{teamId,ownerId,kind,id},true);
  const teamAreaRequest=(action,args)=>scopedRequest("workance_area_shares",action,args,["list","mine","mention-catalog","area-names"].includes(action));
  const calendarSpaceRequest=(action,args)=>scopedRequest("workance_calendar_space",action,args,
    ["range","search","event","detail","categories"].includes(action));

  async function sendTeamInvitation(args) {
    const owner=activeOwner(), currentUser=user;
    if (!owner) throw failure("AUTH",authMessage);
    const send=async()=>{
      if (activeOwner()!==owner || user!==currentUser) throw failure("AUTH",authMessage);
      return request("/functions/v1/workance-invite",args,session.access_token);
    };
    if (Date.now()/1000+45>=session.expires_at) await refreshSession();
    let result;
    try {result=await send();}
    catch(error) {
      if (error.status!==401 || activeOwner()!==owner || user!==currentUser) throw error;
      await refreshSession(); result=await send();
    }
    if (activeOwner()!==owner || user!==currentUser) throw failure("AUTH",authMessage);
    return result;
  }

  // Cambia revisión y documento juntos. Una lectura tardía nunca revalida un borrador anterior.
  async function refreshAgenda(canApply) {
    const owner=activeOwner(), initial=revision, currentUser=user;
    if (!owner || busy || pendingWrite || !canApply()) return null;
    const data=await readAgenda(owner);
    if (data.revision===initial || activeOwner()!==owner || currentUser!==user ||
        revision!==initial || busy || pendingWrite || !canApply()) return null;
    revision=data.revision;
    return data.document;
  }

  const invalidInvite = "Abre el correo de invitación más reciente o pide al administrador que lo reenvíe. Si ya tienes cuenta, inicia sesión.";
  function readInvitationLink() {
    if (!location.hash && !location.search) return null;
    const url = new URL(location.href);
    const fragment = new URLSearchParams(url.hash.slice(1));
    const ownsLink = fragment.has("activar") || (fragment.get("type") || url.searchParams.get("type")) === "invite";
    if (!ownsLink) return null;
    const hash = fragment.get("activar");
    const token = fragment.get("access_token"), refresh = fragment.get("refresh_token");
    url.hash = "equipos";
    for (const key of ["error","error_code","error_description","type","access_token","refresh_token","token_hash","code"]) {
      url.searchParams.delete(key);
    }
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    if (/^[A-Za-z0-9_-]{32,128}$/.test(hash || "")) return {hash};
    if (token && refresh && !fragment.has("error")) {
      return {credential:{access_token:token,refresh_token:refresh,expires_in:Number(fragment.get("expires_in")) || 0}};
    }
    return {expired:true};
  }

  function cancelInvitation() {
    if (!activation) return;
    const credential = activation.credential;
    activation = null;
    mode = "auth";
    if (credential?.access_token) {
      void request("/auth/v1/logout?scope=local", {}, credential.access_token).catch(() => {});
    }
  }

  async function activateInvitation(password) {
    const link = activation;
    if (!link || link.expired || mode !== "activation") throw failure("INVITE_EXPIRED", invalidInvite);
    try {
      if (!link.credential) {
        // Un lector de correos puede abrir el enlace; únicamente el envío del formulario consume el código.
        link.credential = await request("/auth/v1/verify", {type:"invite", token_hash:link.hash});
        delete link.hash;
      }
      const credential = link.credential;
      if (!credential?.access_token || !credential.refresh_token) throw failure("INVITE_EXPIRED", invalidInvite);
      // El enlace de Auth del panel devuelve tokens sin el usuario. Verifica también su identidad.
      if (!credential.user?.id) credential.user = await request("/auth/v1/user", undefined, credential.access_token, "GET");
      if (!credential.user?.id) throw failure("INVITE_EXPIRED", invalidInvite);
      const account = await request("/auth/v1/user", {password}, credential.access_token, "PUT");
      if (account?.id !== credential.user.id) throw failure("INVITE_EXPIRED", invalidInvite);
      setSession({...credential,user:account});
      activation = null;
    } catch (error) {
      if (["RECOVERY_EXPIRED","INVITE_EXPIRED"].includes(error.code)) {
        cancelInvitation();
        throw failure("INVITE_EXPIRED", invalidInvite);
      }
      throw error;
    }
    try { return await openCloud(); }
    catch { throw failure("ACCOUNT_READY", "Tu cuenta ya está activa. Inicia sesión para ver tu invitación."); }
  }

  function readRecoveryLink() {
    if (!location.hash && !location.search) return null;
    const url = new URL(location.href);
    const fragment = new URLSearchParams(url.hash.slice(1));
    const type = fragment.get("type") || url.searchParams.get("type");
    const errorCode = fragment.get("error_code") || url.searchParams.get("error_code");
    const error = fragment.get("error") || url.searchParams.get("error");
    if (type !== "recovery" && errorCode !== "otp_expired" && error !== "access_denied") return null;

    // El correo estándar devuelve la credencial en el fragmento. Nunca se guarda en la sesión de la agenda.
    const token = type === "recovery" && !errorCode && !error ? fragment.get("access_token") : null;
    url.hash = "";
    for (const key of ["type", "error", "error_code", "error_description", "access_token", "refresh_token", "token_hash", "code"]) {
      url.searchParams.delete(key);
    }
    if (url.searchParams.get("destino") === "equipos") {
      url.searchParams.delete("destino");
      url.hash = "equipos";
    }
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    return {token, id: null, message: token ? "" : expiredRecoveryMessage};
  }

  async function openRecovery() {
    forgetSession();
    const link = recovery;
    if (link.token && !link.id) {
      try {
        const account = await request("/auth/v1/user", undefined, link.token, "GET");
        if (!account?.id) throw failure("RECOVERY_EXPIRED", expiredRecoveryMessage);
        link.id = account.id;
        link.email = account.email || "";
      } catch (error) {
        if (error.code !== "NETWORK" && error.code !== "RATE_LIMIT") link.token = null;
        link.message = error.message;
      }
    }
    if (recovery !== link) return view();
    mode = link.id ? "recovery" : "recovery-error";
    return { ...view(), email: link.id ? link.email : "", message: link.id ? "" : link.message, retryable: Boolean(link.token && !link.id) };
  }

  async function requestPasswordReset(email) {
    config = readConfig();
    // Se conserva la subruta de GitHub Pages incluso al abrir index.html directamente.
    const redirect = new URL(appPath + "/", location.origin);
    if (location.hash === "#equipos") redirect.searchParams.set("destino", "equipos");
    await request("/auth/v1/recover?redirect_to=" + encodeURIComponent(redirect.href), {email: String(email).trim()});
  }

  function cancelPasswordRecovery() {
    const link = recovery;
    if (!link) return;
    recovery = null;
    mode = "auth";
    if (link.id && link.token) {
      void request("/auth/v1/logout?scope=local", {}, link.token).catch(() => {});
    }
  }

  async function updateRecoveredPassword(password) {
    const link = recovery;
    if (mode !== "recovery" || !link?.id) throw failure("RECOVERY_EXPIRED", expiredRecoveryMessage);
    try {
      const account = await request("/auth/v1/user", {password}, link.token, "PUT");
      if (account?.id !== link.id) throw failure("RECOVERY_EXPIRED", expiredRecoveryMessage);
    } catch (error) {
      if (error.code === "RECOVERY_EXPIRED" && recovery === link) {
        link.token = null;
        link.id = null;
        link.message = expiredRecoveryMessage;
        mode = "recovery-error";
      }
      throw error;
    }
    if (recovery === link) cancelPasswordRecovery();
  }

  async function boot() {
    config = readConfig();
    if (activation) {
      forgetSession();
      mode = activation.expired ? "activation-error" : "activation";
      return {...view(),message:activation.expired ? invalidInvite : ""};
    }
    if (accountCallback) {
      const result = await window.JAuthCallback.resolve(accountCallback,{request,forgetSession,setSession,openCloud});
      accountCallback = null;
      return result;
    }
    if (recovery) return openRecovery();
    if (!session) {
      let stored;
      try { stored = JSON.parse(sessionStorage.getItem(config.sessionKey) || "null"); } catch { /* Abrir acceso. */ }
      if (stored?.user?.id && stored?.refresh_token && stored?.access_token) setSession(stored);
    }
    if (!session) {
      mode = "auth";
      return view();
    }
    try { return await openCloud(); }
    catch (error) {
      if (error.code === "AUTH" && !session) return view();
      throw error;
    }
  }

  async function signIn(email, password) {
    config = readConfig();
    cancelInvitation();
    cancelPasswordRecovery();
    const data = await request("/auth/v1/token?grant_type=password", { email: String(email).trim(), password });
    chatRequest?.abort();
    setSession(data);
    return openCloud();
  }

  async function signOut() {
    mode = "auth";
    chatRequest?.abort();
    try {
      if (session) {
        if (Date.now() / 1000 >= session.expires_at) await refreshSession();
        await request("/auth/v1/logout?scope=local", {}, session.access_token);
      }
    } catch { /* Si se perdió la red, el acceso local también debe terminar. */ }
    finally { forgetSession(); }
    return view();
  }

  const chatErrors = Object.freeze({
    CHAT_AUTH: "Vuelve a iniciar sesión en Workance para consultar el chat.",
    CHAT_NOT_CONFIGURED: "La configuración del chat está incompleta. Consulta los registros de workhub-chat en Supabase para identificar la causa.",
    CHAT_SUPABASE_CONFIG: "La función workhub-chat no pudo identificar la URL o la clave pública de su proyecto de Supabase. Revisa la configuración de la función.",
    CHAT_KEY_MISSING: "La función workhub-chat no encuentra OPENAI_API_KEY. En Supabase, abre Edge Functions → Secrets y comprueba que guardaste el secreto con ese nombre en este proyecto.",
    CHAT_KEY_INVALID: "OpenAI rechazó la clave de la API. Comprueba que sigue activa y actualiza su valor en Supabase → Edge Functions → Secrets → OPENAI_API_KEY.",
    CHAT_KEY_PERMISSION: "OpenAI denegó el acceso al chat. Revisa los permisos del proyecto y de la clave de la API para usar Responses.",
    CHAT_MODEL: "Este modelo no está disponible para el proyecto de OpenAI. Elige otro modelo y vuelve a enviar la consulta.",
    CHAT_OUTPUT_LIMIT: "La respuesta superó el límite del modelo. Prueba con una pregunta o un período más específicos.",
    CHAT_ACCESS: "Tu cuenta no tiene permiso para consultar estos registros.",
    CHAT_LIMIT: "Hay demasiadas consultas en este momento. Espera un momento y vuelve a intentar.",
    CHAT_QUOTA: "El proyecto de la API de OpenAI agotó su cuota. Revisa su saldo y sus límites de uso.",
    CHAT_INPUT: "Revisa el mensaje y su extensión antes de enviarlo.",
    CHAT_DATA: "El chat no pudo leer los registros de tu cuenta en Workance.",
    CHAT_PROVIDER: "OpenAI no pudo completar la respuesta. Puedes volver a consultar.",
    CHAT_TIMEOUT: "La consulta superó el tiempo de espera. Prueba con un período o una pregunta más específicos.",
    CHAT_NETWORK: "Se interrumpió la conexión con el chat. Puedes volver a enviar tu pregunta."
  });

  function chatFailure(response, data) {
    const status = response.status;
    if (Object.hasOwn(chatErrors, data?.code)) {
      const modelError = ["CHAT_MODEL","CHAT_OUTPUT_LIMIT"].includes(data.code);
      const detail = modelError && typeof data.message === "string" && data.message.trim();
      return withMetering(failure(data.code, detail || chatErrors[data.code], status), data);
    }
    if (status === 404) return withMetering(failure("CHAT_NOT_CONFIGURED", "La función workhub-chat todavía no está desplegada en este proyecto de Supabase.", status), data);
    const fallback = {400:"CHAT_INPUT", 401:"CHAT_AUTH", 403:"CHAT_ACCESS", 413:"CHAT_INPUT", 429:"CHAT_LIMIT", 504:"CHAT_TIMEOUT"};
    const code = fallback[status] || "CHAT_PROVIDER";
    return withMetering(failure(code, chatErrors[code], status), data);
  }

  const streamType = "application/x-ndjson";
  const eventStreamType = "text/event-stream";
  const maxChatBytes = 1024 * 1024;
  const invalidReply = () => failure("CHAT_PROVIDER", "El chat devolvió una respuesta incompleta.");

  async function* chatChunks(response, signal) {
    if (!response.body?.getReader) {
      const text = await response.text();
      if (text.length > maxChatBytes) throw invalidReply();
      yield text;
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", {fatal:true});
    const cancel = () => { reader.cancel().catch(()=>{}); };
    let received = 0, closed = false;
    signal.addEventListener("abort", cancel, {once:true});
    try {
      if (signal.aborted) cancel();
      while (true) {
        const {value, done} = await reader.read();
        if (done) { closed = true; break; }
        received += value.byteLength;
        if (received > maxChatBytes) throw invalidReply();
        yield decoder.decode(value, {stream:true});
      }
      yield decoder.decode();
    } finally {
      signal.removeEventListener("abort", cancel);
      if (!closed) cancel();
      reader.releaseLock();
    }
  }

  function withMetering(target, data) {
    if (data?.usage && typeof data.usage === "object") target.usage = data.usage;
    if (typeof data?.requestId === "string") target.requestId = data.requestId;
    return target;
  }

  function chatAnswer(data) {
    if (typeof data?.answer !== "string" || !data.answer.trim() || !Array.isArray(data.sources))
      throw withMetering(invalidReply(),data);
    return withMetering({answer:data.answer, sources:data.sources,...(data.sharedContext===true?{sharedContext:true}:{})}, data);
  }

  async function readChatStream(chunks, onUpdate, checkSession, sse) {
    let buffer = "";
    // El texto provisional es opcional. Un problema al dibujarlo no debe
    // interrumpir la lectura del resultado final, sus fuentes y el consumo.
    function preview(update) {
      try { onUpdate?.(update); }
      catch { onUpdate = undefined; }
    }
    function consume(line) {
      checkSession();
      if (!line.trim()) return;
      if (sse) {
        if (line.startsWith(":") || /^(?:event|id|retry):/.test(line)) return;
        if (!line.startsWith("data:")) throw invalidReply();
        line = line.slice(5).trim();
      }
      let event;
      try { event = JSON.parse(line); } catch { throw invalidReply(); }
      switch (event?.type) {
        case "status":
          if (!["searching","writing"].includes(event.stage)) throw invalidReply();
          preview({type:"status",stage:event.stage});
          break;
        case "delta":
          if (typeof event.text !== "string") throw invalidReply();
          preview({type:"delta",text:event.text});
          break;
        case "reset":
          preview({type:"reset"});
          break;
        case "done":
          return chatAnswer(event);
        case "error":
          throw chatFailure({status:Number.isInteger(event.status) ? event.status : 502}, event);
        default:
          throw invalidReply();
      }
    }
    for await (const chunk of chunks) {
      const lines = chunk.split("\n");
      if (lines.length === 1) { buffer += chunk; continue; }
      lines[0] = buffer + lines[0];
      buffer = lines.pop();
      for (const line of lines) {
        const answer = consume(line);
        if (answer) return answer;
      }
    }
    const answer = consume(buffer);
    if (answer) return answer;
    throw failure("CHAT_NETWORK", chatErrors.CHAT_NETWORK);
  }

  async function askChat(payload, signal, onUpdate) {
    const owner = user?.id;
    if (mode !== "cloud" || !owner || session?.user.id !== owner || revision === null) throw failure("CHAT_AUTH", chatErrors.CHAT_AUTH);
    if (chatRequest && !chatRequest.signal.aborted) throw failure("CHAT_BUSY", "Ya hay una consulta en curso.");
    const controller = new AbortController();
    const cancel = () => controller.abort();
    chatRequest = controller;
    const attemptId = operationId();
    let timedOut = false, dispatched = false, started = false;
    const callback = typeof onUpdate === "function" ? onUpdate : undefined;
    // Si el transporte en vivo se corta, la siguiente consulta del usuario
    // pide una entrega completa. Nunca se repite una petición por un corte.
    const useStream = !!callback && bufferedChatOwner !== owner;
    const accept = useStream ? (payload.model ? eventStreamType + ", application/json" : streamType) :
      callback ? "application/json" : undefined;
    let readingStream = false;
    const timeout = setTimeout(() => { timedOut = true; cancel(); }, 150000);
    signal?.addEventListener("abort", cancel, {once:true});
    if (signal?.aborted) cancel();
    function checkSession() {
      if (timedOut) throw failure("CHAT_TIMEOUT", chatErrors.CHAT_TIMEOUT);
      if (mode !== "cloud" || session?.user.id !== owner || revision === null) throw failure("CHAT_AUTH", chatErrors.CHAT_AUTH);
      if (controller.signal.aborted) {
        throw Object.assign(failure("CHAT_ABORTED", "Consulta cancelada."), {name:"AbortError"});
      }
    }
    function updateLedger(method, ...args) {
      const ledger = window.WorkStationChatBudget;
      try {
        const update = ledger?.[method]?.(owner,attemptId,...args);
        update?.catch?.(()=>{});
      } catch { /* El estado del indicador no interrumpe el chat. */ }
    }
    function measure(result, outcome, uncertain) {
      if (!started) return;
      if (result?.usage?.rounds === 0) updateLedger("settleUnbilled");
      else if (result?.usage) updateLedger("record",result.usage,outcome);
      else if (uncertain) updateLedger("markUnknown");
      else updateLedger("settleUnbilled");
    }
    try {
      checkSession();
      if (Date.now() / 1000 + 45 >= session.expires_at) await refreshSession();
      for (let attempt = 0; attempt < 2; attempt++) {
        checkSession();
        const token = session.access_token;
        if (!started) {
          // Conserva el intento aunque se cierre la pestaña mientras responde el modelo.
          started = true;
          updateLedger("beginAttempt");
        }
        dispatched = true;
        const response = await sendRequest("/functions/v1/workhub-chat", payload, token, controller.signal, "POST", accept);
        checkSession();
        const chunks = chatChunks(response, controller.signal);
        const mediaType = response.headers?.get?.("Content-Type")?.split(";")[0].trim().toLowerCase();
        if (response.ok && (mediaType === streamType || mediaType === eventStreamType)) {
          readingStream = true;
          const answer = await readChatStream(chunks, callback, checkSession, mediaType === eventStreamType);
          checkSession();
          measure(answer,"success",true);
          return answer;
        }
        let raw = "";
        for await (const chunk of chunks) { checkSession(); raw += chunk; }
        checkSession();
        let data;
        try { data = JSON.parse(raw); } catch { /* Puede ser un error del gateway sin JSON. */ }
        if (response.ok) {
          const answer = chatAnswer(data);
          measure(answer,"success",true);
          return answer;
        }
        const error = chatFailure(response, data);
        // Si la sesión venció al leer una fuente, el modelo ya pudo haber consumido tokens.
        if (response.status !== 401 || error.code !== "CHAT_AUTH" || error.usage?.rounds > 0 || attempt > 0) throw error;
        dispatched = false;
        if (token === session.access_token) await refreshSession();
      }
    } catch (error) {
      const recognized = typeof error?.code === "string" && error.code.startsWith("CHAT_");
      const uncertain = !recognized || ["CHAT_PROVIDER","CHAT_NETWORK","CHAT_TIMEOUT","CHAT_ABORTED"].includes(error.code);
      measure(error,"error",dispatched && (uncertain || controller.signal.aborted));
      checkSession();
      if (error?.code === "AUTH") throw failure("CHAT_AUTH", chatErrors.CHAT_AUTH);
      if (useStream && dispatched && (!recognized || error.code === "CHAT_NETWORK" || (readingStream && error.code === "CHAT_PROVIDER" && !error.status))) {
        bufferedChatOwner = owner;
        if (!recognized || error.code === "CHAT_NETWORK") {
          const reason = readingStream ? "La respuesta se cortó antes de completarse." : "No se pudo abrir la conexión en vivo.";
          throw failure("CHAT_NETWORK", reason + " Al reintentar, recibirás la respuesta completa de una vez.");
        }
      }
      if (recognized) throw error;
      throw failure("CHAT_NETWORK", chatErrors.CHAT_NETWORK);
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
      if (chatRequest === controller) chatRequest = null;
    }
  }

  function operationId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, x => x.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  }

  async function save(state) {
    if (!validDocument(state)) throw failure("DATA", "La agenda que intentas guardar tiene un formato inválido.");
    const serialized = JSON.stringify(state);
    const document = JSON.parse(serialized);
    if (mode !== "cloud" || !session || revision === null) throw failure("AUTH", authMessage);
    if (!pendingWrite || pendingWrite.serialized !== serialized) {
      pendingWrite = { id: operationId(), serialized };
    }
    const result = await rpc("jornada_guardar", { p_document: document, p_revision: revision, p_operation: pendingWrite.id });
    if (result !== revision + 1) throw failure("DATA", "Supabase devolvió una revisión inesperada. Recarga la página.");
    revision = result;
    pendingWrite = null;
  }

  async function completeProfile(owner, names) {
    if (!owner || activeOwner() !== owner) throw failure("AUTH", authMessage);
    const identity = window.JModel.profileIdentity(names);
    for (let attempt = 0; attempt < 2; attempt++) {
      // El perfil inicial puede completarse desde dos equipos. Vincula cada escritura
      // a la revisión que acabamos de leer, incluso al reintentar tras perder la red.
      const latest = await readAgenda(owner);
      if (activeOwner() !== owner) throw failure("AUTH", authMessage);
      revision = latest.revision;
      pendingWrite = null;
      const document = latest.document;
      if (window.JModel.hasProfileIdentity(document.profile)) return view(document);
      window.JModel.saveProfile(document, document.profile || {}, identity);
      try {
        await save(document);
        return view(document);
      } catch (error) {
        if (error.code !== "CONFLICT" || attempt) throw error;
      }
    }
  }

  function exclusive(fn) {
    return async (...args) => {
      if (busy) throw failure("BUSY", "Espera a que termine la operación anterior.");
      busy = true;
      try { return await fn(...args); } finally { busy = false; }
    };
  }

  window.JStore = Object.freeze({
    boot: exclusive(boot), signIn: exclusive(signIn), signOut: exclusive(signOut), save: exclusive(save), completeProfile: exclusive(completeProfile), askChat, syncChatBudget, suggestActivityTitles,
    activateInvitation: exclusive(activateInvitation), cancelInvitation,
    requestPasswordReset: exclusive(requestPasswordReset), updateRecoveredPassword: exclusive(updateRecoveredPassword), cancelPasswordRecovery,
    activeOwner, teamsRequest, mentionArea, chatMentionRequest, spaceRequest, calendarSpaceRequest, teamAreaRequest, teamPeopleRequest, teamAbsences, sendTeamInvitation, refreshAgenda
  });
})();
