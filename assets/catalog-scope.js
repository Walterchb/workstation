/* Consulta de directorios de equipo sin cambiar el espacio de la barra lateral. */
(() => {
  'use strict';
  let current = null;

  function leave() {
    const view = current;
    current = null;
    view?.stopWatch?.();
  }

  function mounted(view) {
    return current === view && view.content.isConnected && view.ctx.isCurrentPage();
  }

  function live(view, content) {
    return mounted(view) && view.content === content;
  }

  function fill(view) {
    const personal = new Option('Personal', '');
    const group = document.createElement('optgroup');
    group.label = 'Equipos';
    for (const team of view.teams) group.append(new Option(team.name, team.id));
    view.select.replaceChildren(personal);
    if (group.children.length) view.select.append(group);
    view.select.value = view.teamId;
    view.bar.hidden = !view.teams.length && view.retry.hidden;
  }

  async function load(view, refresh = false) {
    const ticket = ++view.request;
    try {
      const catalog = await window.JCollab.loadCatalog({refresh});
      if (!mounted(view) || view.request !== ticket || catalog.userId !== view.ctx.user.id) return;
      view.teams = catalog.teams;
      view.retry.hidden = true;
      if (view.teamId && !view.teams.some(team => team.id === view.teamId)) select(view, '');
    } catch {
      if (!mounted(view) || view.request !== ticket) return;
      view.retry.hidden = false;
    }
    fill(view);
  }

  function select(view, teamId) {
    if (!mounted(view) || view.teamId === teamId) return;
    const team = view.teams.find(item => item.id === teamId);
    if (teamId && !team) return;
    view.stopWatch?.();
    view.stopWatch = null;
    const content = view.content.cloneNode(false);
    view.content.replaceWith(content);
    view.content = content;
    view.teamId = teamId;
    view.select.value = teamId;
    if (team) {
      view.stopWatch = window.JCollab.watchRevision(team.id, revision => {
        if (live(view, content)) window.dispatchEvent(new CustomEvent('workance:space-data-changed', {detail:{teamId,revision}}));
      }, () => {
        if (!live(view, content)) return;
        view.teams = view.teams.filter(item => item.id !== teamId);
        select(view, '');
        fill(view);
        view.ctx.toast('Tu acceso al equipo cambió. Estás viendo tu directorio personal.');
        void load(view, true);
      }, team.revision);
    }
    view.ctx.render();
  }

  async function openTeam(view, content, teamId) {
    if (!live(view, content)) return;
    if (teamId && !view.teams.some(team => team.id === teamId)) await load(view, true);
    if (!live(view, content)) return;
    if (teamId && !view.teams.some(team => team.id === teamId)) {
      view.ctx.toast('No se pudo abrir el directorio de ese equipo.');
      return;
    }
    select(view, teamId);
  }

  function render(stage, ctx, page) {
    let view = current;
    if (!view || view.page !== page || view.content.parentElement !== stage || view.ctx.user.id !== ctx.user.id) {
      leave();
      const bar = document.createElement('div');
      bar.className = 'wc-catalog-bar';
      bar.hidden = true;
      bar.innerHTML = '<label><span>Ver</span><select aria-label="Ver '+(page === 'goals' ? 'objetivos' : 'áreas')+' de" data-catalog-scope></select></label>' +
        '<button type="button" class="btn ghost" data-catalog-retry hidden>Volver a cargar mis equipos</button>';
      const content = document.createElement('div');
      content.setAttribute('data-catalog-content','');
      stage.replaceChildren(bar, content);
      view = {page,ctx,bar,content,teamId:'',teams:[],request:0,stopWatch:null,
        select:bar.querySelector('select'),retry:bar.querySelector('[data-catalog-retry]')};
      current = view;
      view.select.onchange = () => select(view, view.select.value);
      view.retry.onclick = () => void load(view, true);
      fill(view);
      void load(view);
    }
    view.ctx = ctx;
    const {content,teamId} = view;
    const valid = () => live(view, content);
    const personal = {...ctx,isCurrentPage:valid,isCurrentSpace:valid,
      canEdit:() => valid() && ctx.canEdit(),mutate:change => valid() ? ctx.mutate(change) : Promise.resolve(false),
      showCatalogTeam:id => openTeam(view, content, id)};
    if (!teamId) {
      if (page === 'goals') window.JInsights.render(content, personal, page);
      else window.JTeam.renderDirectory(content, personal);
      return;
    }
    const team = view.teams.find(item => item.id === teamId);
    const scoped = {...personal,space:team,teamCatalogPreview:true,canEdit:() => false,mutate:() => Promise.resolve(false),
      openActivitySheet:null,requestLinkEdit:null,
      useTeamGoal:id => valid() && window.JSpaceActivities.useGoalInPersonal(personal, teamId, id)};
    if (page === 'goals') window.JSpaceActivities.renderGoals(content, scoped);
    else window.JSharedAreas.render(content, scoped);
  }

  window.addEventListener('workance:teams-changed', () => {
    if (current && mounted(current)) void load(current);
  });
  window.JCatalogScope = {render,leave};
})();
