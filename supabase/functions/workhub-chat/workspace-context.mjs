// All reads use the signed-in caller's RPC. Only memberships (never outstanding invitations)
// enter the scope catalog. The cache lives for the lifetime of one chat request.
const scopeText = value => typeof value === 'string' ? value.trim() : '';
const scopeFold = value => scopeText(value).normalize('NFD').replace(/\p{M}+/gu,'').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const teamRole = role => role === 'admin' || role === 'member' ? role : '';
const scopeWords = value => scopeFold(value).split(' ').filter(Boolean);
const personAliases = new Set(['me','yo','mi','mi perfil','yo mismo','yo misma']);
const genericTeam = new Set(['equipo','mi equipo','el equipo','nuestro equipo','equipo actual','este equipo']);

function matchScope(rows, query) {
  const literal = scopeText(query);
  const exactId = rows.filter(row=>row.id===literal);
  if (exactId.length) return exactId;
  const name = scopeFold(literal);
  if (!name) return [];
  const exact = rows.filter(row=>scopeFold(row.name)===name);
  if (exact.length) return exact;
  const words = scopeWords(name);
  return rows.filter(row=>{
    const tokens = new Set(scopeWords(row.name));
    return words.every(word=>tokens.has(word));
  });
}
function scopeTeam(row) {
  return {id:scopeText(row?.id),name:scopeText(row?.name),role:teamRole(row?.role)};
}
function scopeTeamChoices(rows) {
  return rows.map(({id,name})=>({id,name}));
}
function scopeAmbiguous(rows) {
  return {status:'ambiguous',choices:scopeTeamChoices(rows),teams:[],
    reason:'Hay varios equipos posibles. Pide elegir un equipo por nombre o consultar todos.'};
}

export function createWorkspaceContext({viewerId,currentTeamId='',currentMemberId='',rpc,currentMeta}) {
  const rosterCache = new Map();
  let catalogPromise;
  const read = (action,args)=>rpc('workance_space',{p_action:action,p_args:args});
  function projectRoster(meta,id) {
    const team = scopeTeam(meta);
    if (team.id!==id || !team.role || !team.name || !Array.isArray(meta?.members) || !meta.members.some(p=>p?.id===viewerId))
      throw new Error('workspace_membership');
    const members = meta.members.filter(p=>scopeText(p?.id) && scopeText(p?.name) && (!currentMemberId || p.id===currentMemberId))
      .map(p=>({id:p.id,name:p.name,role:teamRole(p.role)}));
    return {...team,members};
  }
  async function roster(id) {
    if (!rosterCache.has(id)) rosterCache.set(id,(async()=>{
      const meta = id===currentTeamId && currentMeta ? currentMeta : await read('meta',{teamId:id});
      return projectRoster(meta,id);
    })());
    return rosterCache.get(id);
  }
  async function catalog() {
    if (!catalogPromise) catalogPromise = (async()=>{
      if (currentTeamId) {
        const selected = await roster(currentTeamId);
        return [scopeTeam(selected)];
      }
      const result = await read('catalog',{});
      if (result?.userId!==viewerId || !Array.isArray(result.teams)) throw new Error('workspace_membership');
      const teams = result.teams.map(scopeTeam);
      if (teams.some(team=>!team.id || !team.name || !team.role)) throw new Error('workspace_structure');
      return [...new Map(teams.map(team=>[team.id,team])).values()];
    })();
    return catalogPromise;
  }
  async function resolve({team='',person='',all=false}={}) {
    const teams = await catalog();
    let candidates = teams;
    const needle = scopeFold(team);
    if (needle && !genericTeam.has(needle)) {
      candidates=matchScope(teams,team);
      if (!candidates.length && /^(?:el )?equipo(?: de)? /.test(needle)) candidates=matchScope(teams,needle.replace(/^(?:el )?equipo(?: de)? /,''));
      if (!candidates.length) return {status:'not_found',teams:[],choices:scopeTeamChoices(teams),
        reason:'Ese equipo no figura entre los espacios consultables.'};
      if (candidates.length>1) return scopeAmbiguous(candidates);
    }
    if (!candidates.length) return {status:'not_found',teams:[],choices:[],reason:'No aparecen membresías de equipo en este espacio.'};
    const asked = scopeText(person);
    const who = personAliases.has(scopeFold(asked)) ? viewerId : asked;
    if (candidates.length>1 && !all && (!who || who===viewerId)) return scopeAmbiguous(candidates);
    const complete = [];
    // Avoid opening all connections at once when a person belongs to many teams.
    for (let offset=0;offset<candidates.length;offset+=4) {
      complete.push(...await Promise.all(candidates.slice(offset,offset+4).map(candidate=>roster(candidate.id))));
    }
    if (!who && !currentMemberId) return {status:'ok',teams:complete};
    const identity = who || currentMemberId;
    const people = new Map();
    for (const group of complete) {
      for (const member of group.members) {
        if (!people.has(member.id)) people.set(member.id,{...member,teams:[]});
        people.get(member.id).teams.push(scopeTeam(group));
      }
    }
    const matches = matchScope([...people.values()],identity);
    if (matches.length!==1) {
      return {status:matches.length?'ambiguous':'not_found',teams:[],choices:matches,
        reason:matches.length?'Varias cuentas coinciden con el nombre. Pide el nombre completo o el equipo.':
          'No se encontró esa cuenta entre los integrantes consultables. Una persona del directorio puede no tener cuenta de Workance.'};
    }
    const {id,name} = matches[0];
    return {status:'ok',member:{id,name},teams:complete.filter(group=>group.members.some(person=>person.id===id))};
  }
  return {list:async()=>({teams:await catalog()}),resolve};
}

// Hints only decide when to look up actual memberships; they never authorize a read.
export function workspaceIntent(message) {
  const text=scopeFold(message);
  const allTeams=/\b(?:todos (?:mis |los )?equipos|todos (?:los )?equipos (?:a los )?que|(?:en |de )?mis equipos|cada (?:uno de mis )?equipo|entre (?:mis |los )?equipos)\b/.test(text);
  const listTeams=/\b(?:que|cuales|cuantos) (?:son (?:todos )?mis |son los |son |de mis )?equipos\b|\b(?:lista|listado) de (?:todos )?mis equipos\b|\b(?:a|en) (?:cuales|que) equipos\b/.test(text) ||
    /\bequipos (?:a los que pertenezco|en (?:los )?que (?:estoy|participo)|de los que (?:soy|formo parte))\b/.test(text);
  const explicitTeam=/\b(?:equipos?|integrantes?|miembros?|companeros?|colegas?)\b/.test(text);
  const own=/\bmis? (?:proxim[ao]s? |ultim[ao]s? )?(?:vacaciones|licencias?|ausencias?|medio[s]? dia[s]?|disponibilidad)\b|\b(?:estoy|estare|estuve|salgo|saldre|sali) de (?:vacaciones|licencia)\b/.test(text);
  const otherAvailability=/\b(?:vacaciones|licencias?|ausencias?|medios? dias?|disponibilidad|ausentes?|disponibles?)\b/.test(text) &&
    (/\b(?:quien|quienes|alguien|otras personas|los demas|cobertura)\b/.test(text) ||
      /\b(?:vacaciones|licencias?|ausencias?|disponibilidad) de (?!mi\b)/.test(text) ||
      /\b(?:esta|estara|estuvo|sale|saldra|salio|se va|se ira) de (?:vacaciones|licencia)\b/.test(text));
  return {team:explicitTeam||otherAvailability,allTeams,listTeams,own};
}
