/* ============================================================
   /js/incidentes.js
   Lógica completa da tela de Incidentes — conectada à API.
   NADA é executado ao carregar o arquivo.

   Expõe globalmente:
     window.topbarIncidentes(el)
     window.iniciarIncidentes()
     window.destruirIncidentes()
   ============================================================ */

(function () {
  'use strict';

  const API = window.getApiUrl('/incidentes');
  const MONITORES_API = window.getApiUrl('/monitors');

  /* ── ESTADO ──────────────────────────────────────────────── */
  let incidentes = [];
  let monitoresDisponiveis = [];
  let modoForm   = 'criar'; // 'criar' | 'editar'
  const filtros  = { status: 'todos', monitor: 'todos', data: 'todos' };
  let controladorAbort = null;
  let carregando = false;

  /* ── CAMADA DE API ───────────────────────────────────────── */
  function obterToken() {
    return localStorage.getItem('zelador_auth');
  }

  async function apiFetch(rota = '', opcoes = {}) {
    const token = obterToken();
    const cabecalhos = { 'Content-Type': 'application/json' };
    if (token) cabecalhos.Authorization = `Bearer ${token}`;

    const res = await fetch(`${API}${rota}`, {
      ...opcoes,
      headers: { ...cabecalhos, ...(opcoes.headers || {}) },
      signal: controladorAbort?.signal
    });

    const dados = await res.json().catch(() => ({}));

    if (res.status === 401) {
      localStorage.removeItem('zelador_auth');
      localStorage.removeItem('zelador_user');
      window.location.href = 'auth.html';
      throw new Error('Sessao expirada.');
    }

    if (!res.ok) throw new Error(dados.erro || 'Erro na requisicao.');
    return dados;
  }

  async function apiFetchMonitores(rota = '', opcoes = {}) {
    const token = obterToken();
    const cabecalhos = { 'Content-Type': 'application/json' };
    if (token) cabecalhos.Authorization = `Bearer ${token}`;

    const res = await fetch(`${MONITORES_API}${rota}`, {
      ...opcoes,
      headers: { ...cabecalhos, ...(opcoes.headers || {}) },
      signal: controladorAbort?.signal
    });

    const dados = await res.json().catch(() => ({}));

    if (res.status === 401) {
      localStorage.removeItem('zelador_auth');
      localStorage.removeItem('zelador_user');
      window.location.href = 'auth.html';
      throw new Error('Sessao expirada.');
    }

    if (!res.ok) throw new Error(dados.erro || 'Erro na requisicao.');
    return dados;
  }

  /* Normaliza datas que chegam como string ISO para objetos Date */
  function normalizarIncidente(inc) {
    return {
      ...inc,
      monitor_nome: inc.monitor_nome || inc.monitor || '',
      inicio: new Date(inc.inicio)
    };
  }

  async function buscarIncidentes() {
    carregando = true;
    renderizarEstadoCarregando();
    try {
      const dados = await apiFetch();
      incidentes = (dados.incidentes || []).map(normalizarIncidente);
    } catch (e) {
      if (e.name !== 'AbortError') window.mostrarToast?.(e.message);
    } finally {
      carregando = false;
    }
  }

  async function buscarMonitoresDisponiveis() {
    try {
      const dados = await apiFetchMonitores();
      monitoresDisponiveis = (dados.monitors || []).map((monitor) => ({
        id: monitor.id,
        nome: monitor.name
      }));
      preencherSelectMonitores();
    } catch (e) {
      if (e.name !== 'AbortError') window.mostrarToast?.(e.message);
    }
  }

  /* ── UTILITÁRIOS ─────────────────────────────────────────── */
  const SVG_OLHO_ABERTO = `
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
    <circle cx="12" cy="12" r="3"/>`;

  const SVG_OLHO_FECHADO = `
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
    <line x1="1" y1="1" x2="23" y2="23"/>`;


  const SVG_TITULO_INCIDENTE = `
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
      <line x1="12" y1="9" x2="12" y2="13"/>
      <line x1="12" y1="17" x2="12.01" y2="17"/>
    </svg>`;

  function svgOlho(visivel) {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      ${visivel ? SVG_OLHO_ABERTO : SVG_OLHO_FECHADO}
    </svg>`;
  }


  function definirTextoSeExistir(id, texto) {
    const el = document.getElementById(id);
    if (el) el.textContent = texto;
  }

  function botoesAcao(id, visivel) {
    return `
      <div class="inc-actions">
        <button class="act-btn eye" data-id="${id}"
          title="${visivel ? 'Ocultar do público' : 'Tornar visível ao público'}">
          ${svgOlho(visivel)}
        </button>
        <button class="act-btn edit" data-id="${id}" title="Editar incidente">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
          </svg>
        </button>
        <button class="act-btn del" data-id="${id}" title="Remover incidente">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
          </svg>
        </button>
      </div>`;
  }

  function formatarTempo(data) {
    const diff = Math.floor((Date.now() - data) / 60000); // minutos
    if (diff < 1)   return 'Agora';
    if (diff < 60)  return `Há ${diff} min`;
    const h = Math.floor(diff / 60);
    if (h < 24)     return `Há ${h}h`;
    const d = Math.floor(h / 24);
    return `Há ${d} dia${d > 1 ? 's' : ''}`;
  }

  function formatarData(data) {
    return data.toLocaleString('pt-BR', {
      day: '2-digit', month: 'short',
      hour: '2-digit', minute: '2-digit'
    }).replace('.', '').replace(',', ' ·');
  }

  function classeDot(tipo) {
    return { ativo: 'down', resolvido: 'warn', manutencao: 'info' }[tipo] || 'inativo';
  }

  function labelTipo(tipo) {
    return { ativo: 'Ativo', resolvido: 'Resolvido', manutencao: 'Manutenção' }[tipo] || tipo;
  }

  function cssClasseBadge(tipo) {
    return { ativo: 'resolvido', resolvido: 'resolvido', manutencao: 'manutencao' }[tipo] || 'resolvido';
  }

  /* ── ESTADO DE CARREGAMENTO ────────────────────────────────────── */
  function renderizarEstadoCarregando() {
    const containers = ['lista-ativos', 'timeline-historico'];
    containers.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = `<div class="inc-empty" style="padding:32px 0">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round" style="opacity:.3;animation:spin 1s linear infinite;display:block;margin:0 auto 10px">
          <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
        </svg>
        Carregando...</div>`;
    });
  }

  /* ── FILTRO ──────────────────────────────────────────────── */
  function aplicarFiltros(lista) {
    return lista.filter(inc => {
      /* Filtro de status */
      if (filtros.status !== 'todos' && inc.tipo !== filtros.status) return false;

      /* Filtro de monitor */
      if (filtros.monitor !== 'todos' && inc.monitor !== filtros.monitor) return false;

      /* Filtro de período */
      if (filtros.data !== 'todos') {
        const dias = parseInt(filtros.data);
        const limite = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
        if (inc.inicio < limite) return false;
      }

      return true;
    });
  }

  /* inc-form-monitor é <input type="text"> no modal do index.html */
  function limparCampoMonitor() {
    const el = document.getElementById('inc-form-monitor');
    if (el) el.value = '';
  }

  function garantirOpcaoMonitor(monitorId, nomeMonitor = '') {
    const el = document.getElementById('inc-form-monitor');
    const valor = String(monitorId || '').trim();
    if (!el || !valor) return;

    const jaExiste = [...el.options].some((option) => option.value === valor);
    if (jaExiste) return;

    const label = String(nomeMonitor || monitorId || '').trim();
    el.insertAdjacentHTML('beforeend', `<option value=\"${window.esc(valor)}\">${window.esc(label)}</option>`);
  }

  function preencherSelectMonitores() {
    const el = document.getElementById('inc-form-monitor');
    if (!el) return;

    el.innerHTML = '<option value="">Selecione um monitor</option>' +
      monitoresDisponiveis.map((monitor) =>
        `<option value="${window.esc(monitor.id)}">${window.esc(monitor.nome)}</option>`
      ).join('');

    renderizarDropdownMonitorFormulario();
  }

  function atualizarLabelDropdownMonitorFormulario() {
    const select = document.getElementById('inc-form-monitor');
    const btn = document.getElementById('btn-filtro-monitor-form');
    if (!select || !btn) return;

    const selecionado = select.options[select.selectedIndex];
    const label = selecionado && selecionado.value ? selecionado.textContent : 'Selecione um monitor';
    const labelEl = btn.querySelector('[data-role="label"]');
    if (labelEl) labelEl.textContent = label;
    btn.classList.toggle('ativo', !!(selecionado && selecionado.value));
  }

  function renderizarDropdownMonitorFormulario() {
    const select = document.getElementById('inc-form-monitor');
    if (!select) return;

    let host = document.getElementById('inc-form-monitor-dropdown');
    if (!host) {
      host = document.createElement('div');
      host.id = 'inc-form-monitor-dropdown';
      host.className = 'inc-filtro-dropdown inc-filtro-dropdown--full';
      select.insertAdjacentElement('afterend', host);
    }

    host.innerHTML = `
      <button type="button" class="inc-filtro-btn inc-filtro-btn--field" id="btn-filtro-monitor-form">
        <span data-role="label">Selecione um monitor</span>
        <svg class="inc-filtro-chevron" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
          <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
      </button>
      <div class="inc-filtro-menu inc-filtro-menu--full" id="menu-filtro-monitor-form">
        ${Array.from(select.options).map((option) => `
          <div class="inc-filtro-opt${option.selected ? ' ativo' : ''}" data-valor="${window.esc(option.value)}">
            ${window.esc(option.textContent)}
          </div>
        `).join('')}
      </div>`;

    select.classList.add('select-native-hidden');
    atualizarLabelDropdownMonitorFormulario();
  }

  function alternarDropdownMonitorFormulario() {
    const host = document.getElementById('inc-form-monitor-dropdown');
    if (!host) return;
    const estaAberto = host.classList.contains('aberto');
    fecharTodosDropdowns();
    if (!estaAberto) host.classList.add('aberto');
  }

  function selecionarMonitorFormulario(valor) {
    const select = document.getElementById('inc-form-monitor');
    const host = document.getElementById('inc-form-monitor-dropdown');
    if (!select || !host) return;

    select.value = valor;
    host.querySelectorAll('.inc-filtro-opt').forEach((opt) => {
      opt.classList.toggle('ativo', opt.dataset.valor === valor);
    });
    host.classList.remove('aberto');
    atualizarLabelDropdownMonitorFormulario();
  }

  /* ── RENDER: MENU MONITOR (DINÂMICO) ─────────────────────── */
  function renderizarMenuMonitor() {
    const menu = document.getElementById('menu-filtro-monitor');
    if (!menu) return;
    const monitoresUnicos = [...new Set(incidentes.map(i => i.monitor))];
    menu.innerHTML = `<div class="inc-filtro-opt ativo" data-valor="todos">Todos</div>` +
      monitoresUnicos.map(m =>
        `<div class="inc-filtro-opt" data-valor="${window.esc(m)}">${window.esc(m)}</div>`
      ).join('');

    /* Marca o ativo */
    menu.querySelectorAll('.inc-filtro-opt').forEach(opt => {
      opt.classList.toggle('ativo', opt.dataset.valor === filtros.monitor);
    });
  }

  /* ── RENDER: ALERTAS ATIVOS ──────────────────────────────── */
  function renderizarAtivos(lista) {
    const container = document.getElementById('lista-ativos');
    const contagem  = document.getElementById('contagem-ativos');
    const secao     = document.getElementById('secao-ativos');
    if (!container) return;

    const ativos = lista.filter(i => i.tipo === 'ativo');

    if (contagem) contagem.textContent = `${ativos.length} em andamento`;
    if (secao) secao.style.display = ativos.length ? '' : 'none';

    if (!ativos.length) { container.innerHTML = ''; return; }

    container.innerHTML = ativos.map(inc => `
      <div class="inc-active-card" id="inc-card-${inc.id}">
        <div class="inc-active-icon">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
               stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
            <line x1="12" y1="9"  x2="12"    y2="13"/>
            <line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
        </div>
        <div class="inc-active-body">
          <div class="inc-active-header">
            <span class="inc-active-title">${window.esc(inc.titulo)}</span>
            <span class="inc-severity ${inc.severidade}">${inc.severidade.charAt(0).toUpperCase() + inc.severidade.slice(1)}</span>
          </div>
          <p class="inc-active-desc">${window.esc(inc.descricao)}</p>
          <div class="inc-active-meta">
            <div class="inc-meta-item">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
              </svg>
              ${formatarTempo(inc.inicio)}
            </div>
            <div class="inc-meta-item">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M3 12h4l3 8 4-16 3 8h4"/>
              </svg>
              ${window.esc(inc.monitor_nome || inc.monitor)}
            </div>
          </div>
        </div>
        <div class="inc-active-controls">
          <button class="btn-refresh-icon" data-id="${inc.id}" title="Verificar status agora">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
                 stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="23 4 23 10 17 10"/>
              <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
            </svg>
          </button>
          ${botoesAcao(inc.id, inc.visivel)}
        </div>
      </div>`).join('');
  }

  /* ── RENDER: TIMELINE DE HISTÓRICO ──────────────────────── */
  function renderizarHistorico(lista) {
    const container = document.getElementById('timeline-historico');
    const contagem  = document.getElementById('contagem-historico');
    if (!container) return;

    const historico = lista.filter(i => i.tipo !== 'ativo');
    if (contagem) contagem.textContent = `${historico.length} registro${historico.length !== 1 ? 's' : ''}`;

    if (!historico.length) {
      container.innerHTML = `
        <div class="inc-empty">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.5" stroke-linecap="round">
            <path d="M9 11l3 3L22 4"/>
            <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
          </svg>
          Nenhum incidente encontrado para os filtros selecionados.
        </div>`;
      return;
    }

    container.innerHTML = historico.map(inc => {
      const oculto = !inc.visivel;
      return `
        <div class="tl-item ${oculto ? 'inactive' : ''}" id="inc-tl-${inc.id}">
          <div class="tl-dot ${classeDot(inc.tipo)}"></div>
          <div class="tl-card">
            <div class="tl-card-header">
              <div class="tl-card-header-left">
                <div class="tl-titulo">${window.esc(inc.titulo)}</div>
                <div class="tl-badges">
                  <span class="tl-badge ${cssClasseBadge(inc.tipo)}">${labelTipo(inc.tipo)}</span>
                  ${oculto ? `<span class="tl-badge oculto">
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
                      <line x1="1" y1="1" x2="23" y2="23"/>
                    </svg>
                    Oculto do público
                  </span>` : ''}
                </div>
              </div>
              <span class="tl-data">${formatarData(inc.inicio)}</span>
            </div>
            <p class="tl-desc">${window.esc(inc.descricao)}</p>
            <div class="tl-card-footer">
              <div class="tl-meta">
                ${inc.duracao ? `<div class="tl-meta-item">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                    <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
                  </svg>
                  Duração: ${inc.duracao} min
                </div>` : ''}
                <div class="tl-meta-item">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                    <path d="M3 12h4l3 8 4-16 3 8h4"/>
                  </svg>
                  ${window.esc(inc.monitor_nome || inc.monitor)}
                </div>
              </div>
              ${botoesAcao(inc.id, inc.visivel)}
            </div>
          </div>
        </div>`;
    }).join('');
  }

  /* ── RENDER COMPLETO ─────────────────────────────────────── */
  function renderizarTudo() {
    const filtrados = aplicarFiltros(incidentes);

    renderizarAtivos(filtrados);
    renderizarHistorico(filtrados);
    atualizarBarraFiltros(filtrados.length);
  }

  function atualizarBarraFiltros(totalFiltrado) {
    const contagem   = document.getElementById('inc-filtros-contagem');
    const btnLimpar  = document.getElementById('btn-limpar-filtros');
    const filtrosAtivos = Object.values(filtros).some(v => v !== 'todos');

    if (contagem) {
      contagem.textContent = filtrosAtivos
        ? `${totalFiltrado} de ${incidentes.length} incidente${incidentes.length !== 1 ? 's' : ''}`
        : '';
    }
    if (btnLimpar) btnLimpar.style.display = filtrosAtivos ? '' : 'none';

    /* Atualiza visual dos botões de filtro */
    ['status', 'monitor', 'data'].forEach(tipo => {
      const btn = document.getElementById(`btn-filtro-${tipo}`);
      if (btn) btn.classList.toggle('ativo', filtros[tipo] !== 'todos');
    });
  }

  /* ── DROPDOWNS DE FILTRO ─────────────────────────────────── */
  function fecharTodosDropdowns() {
    document.querySelectorAll('.inc-filtro-dropdown.aberto')
      .forEach(el => el.classList.remove('aberto'));
  }

  function alternarDropdown(tipo) {
    const wrap = document.getElementById(`filtro-${tipo}-wrap`);
    if (!wrap) return;
    const estaAberto = wrap.classList.contains('aberto');
    fecharTodosDropdowns();
    if (!estaAberto) wrap.classList.add('aberto');
  }

  function selecionarFiltro(tipo, valor) {
    filtros[tipo] = valor;
    fecharTodosDropdowns();

    /* Marca visualmente a opção ativa */
    const menu = document.getElementById(`menu-filtro-${tipo}`);
    if (menu) {
      menu.querySelectorAll('.inc-filtro-opt').forEach(opt => {
        opt.classList.toggle('ativo', opt.dataset.valor === valor);
      });
    }

    renderizarTudo();
  }

  function limparFiltros() {
    filtros.status  = 'todos';
    filtros.monitor = 'todos';
    filtros.data    = 'todos';

    /* Reseta visual de todas as opções */
    ['status', 'monitor', 'data'].forEach(tipo => {
      const menu = document.getElementById(`menu-filtro-${tipo}`);
      if (!menu) return;
      menu.querySelectorAll('.inc-filtro-opt').forEach(opt => {
        opt.classList.toggle('ativo', opt.dataset.valor === 'todos');
      });
      document.getElementById(`btn-filtro-${tipo}`)?.classList.remove('ativo');
    });

    renderizarTudo();
  }

  /* ── MODAIS ──────────────────────────────────────────────── */
  /* ── MODAIS ──────────────────────────────────────────────── */
  function abrirFormCriar() {
    modoForm = 'criar';
    preencherSelectMonitores();
    limparCampoMonitor();
    document.getElementById('inc-form-id').value           = '';
    document.getElementById('inc-form-titulo-campo').value = '';
    document.getElementById('inc-form-severidade').value   = 'medio';
    document.getElementById('inc-form-tipo').value         = 'ativo';
    document.getElementById('inc-form-descricao').value    = '';
    atualizarLabelDropdownMonitorFormulario();
    const tituloElCriar = document.getElementById('inc-form-titulo');
    if (tituloElCriar) tituloElCriar.innerHTML = `${SVG_TITULO_INCIDENTE} Reportar Incidente`;
    document.getElementById('inc-form-subtitulo').textContent = 'Descreva o incidente para exibição na página de status pública.';
    definirTextoSeExistir('inc-form-btn-label', 'Reportar');
    window.abrirModal('inc-form');
    setTimeout(() => document.getElementById('inc-form-titulo-campo')?.focus(), 60);
  }

  function abrirFormEditar(id) {
    const inc = incidentes.find(i => i.id === id);
    if (!inc) return;
    modoForm = 'editar';
    preencherSelectMonitores();
    garantirOpcaoMonitor(inc.monitor_id || inc.monitor, inc.monitor_nome || inc.monitor);
    document.getElementById('inc-form-id').value           = inc.id;
    document.getElementById('inc-form-titulo-campo').value = inc.titulo;
    document.getElementById('inc-form-monitor').value      = inc.monitor_id || inc.monitor;
    document.getElementById('inc-form-severidade').value   = inc.severidade;
    document.getElementById('inc-form-tipo').value         = inc.tipo;
    document.getElementById('inc-form-descricao').value    = inc.descricao || '';
    atualizarLabelDropdownMonitorFormulario();
    const tituloEl = document.getElementById('inc-form-titulo');
    if (tituloEl) tituloEl.innerHTML = `${SVG_TITULO_INCIDENTE} Editar Incidente`;
    definirTextoSeExistir('inc-form-subtitulo', 'Atualize os dados do incidente.');
    definirTextoSeExistir('inc-form-btn-label', 'Salvar');
    window.abrirModal('inc-form');
    setTimeout(() => document.getElementById('inc-form-titulo-campo')?.focus(), 60);
  }

  function abrirConfirmacaoExcluir(id) {
    const inc = incidentes.find(i => i.id === id);
    if (!inc) return;
    document.getElementById('inc-delete-id').value         = id;
    document.getElementById('inc-delete-desc').textContent = `"${inc.titulo}" será removido permanentemente.`;
    window.abrirModal('inc-delete');
  }

  /* ── CRUD (com API) ───────────────────────────────────────── */
  async function submeterForm() {
    const titulo     = document.getElementById('inc-form-titulo-campo').value.trim();
    const monitor    = document.getElementById('inc-form-monitor').value.trim();
    const severidade = document.getElementById('inc-form-severidade').value;
    const tipo       = document.getElementById('inc-form-tipo').value;
    const descricao  = document.getElementById('inc-form-descricao').value.trim();

    if (!titulo)   { window.mostrarToast?.('Informe o título do incidente'); return; }
    if (!monitor)  { window.mostrarToast?.('Informe o monitor afetado');     return; }

    const btnConfirmar = document.getElementById('btn-confirmar-inc-form');
    const labelOriginal = modoForm === 'criar' ? 'Reportar' : 'Salvar';
    if (btnConfirmar) { btnConfirmar.disabled = true; btnConfirmar.textContent = 'Salvando...'; }

    try {
      if (modoForm === 'criar') {
        const dados = await apiFetch('', {
          method: 'POST',
          body: JSON.stringify({ titulo, monitor, severidade, tipo, descricao })
        });
        incidentes.unshift(normalizarIncidente(dados.incidente));
        window.fecharModal('inc-form');
        renderizarMenuMonitor();
        renderizarTudo();
        window.mostrarToast?.(`Incidente "${titulo}" reportado`);
      } else {
        const id   = document.getElementById('inc-form-id').value;
        const dados = await apiFetch(`/${id}`, {
          method: 'PUT',
          body: JSON.stringify({ titulo, monitor, severidade, tipo, descricao })
        });
        const idx = incidentes.findIndex(i => i.id === id);
        if (idx >= 0) incidentes[idx] = normalizarIncidente(dados.incidente);
        window.fecharModal('inc-form');
        renderizarMenuMonitor();
        renderizarTudo();
        window.mostrarToast?.('Incidente atualizado');
      }
    } catch (e) {
      if (e.name !== 'AbortError') window.mostrarToast?.(e.message);
    } finally {
      if (btnConfirmar) { btnConfirmar.disabled = false; btnConfirmar.textContent = labelOriginal; }
    }
  }

  async function confirmarExcluir() {
    const id  = document.getElementById('inc-delete-id').value;
    const inc = incidentes.find(i => i.id === id);
    const btnConfirmar = document.getElementById('btn-confirmar-inc-delete');
    if (btnConfirmar) { btnConfirmar.disabled = true; btnConfirmar.textContent = 'Removendo...'; }
    try {
      await apiFetch(`/${id}`, { method: 'DELETE' });
      incidentes = incidentes.filter(i => i.id !== id);
      window.fecharModal('inc-delete');
      renderizarMenuMonitor();
      renderizarTudo();
      window.mostrarToast?.(`"${inc?.titulo}" removido`);
    } catch (e) {
      if (e.name !== 'AbortError') window.mostrarToast?.(e.message);
    } finally {
      if (btnConfirmar) { btnConfirmar.disabled = false; btnConfirmar.textContent = 'Confirmar Remoção'; }
    }
  }

  async function alternarVisibilidade(id) {
    try {
      const dados = await apiFetch(`/${id}/visivel`, { method: 'PATCH' });
      const inc   = incidentes.find(i => i.id === id);
      if (inc) inc.visivel = dados.visivel;
      renderizarTudo();
      window.mostrarToast?.(dados.mensagem || (dados.visivel ? 'Incidente visível ao público' : 'Incidente ocultado do público'));
    } catch (e) {
      if (e.name !== 'AbortError') window.mostrarToast?.(e.message);
    }
  }

  /* ── TOPBAR ──────────────────────────────────────────────── */
function topbarIncidentes(container) {
  container.innerHTML = `
    <button class="btn-reportar" id="btn-reportar-incidente">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
           stroke="currentColor" stroke-width="2.5"
           stroke-linecap="round" stroke-linejoin="round">
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
        <line x1="12" y1="9"  x2="12"    y2="13"/>
        <line x1="12" y1="17" x2="12.01" y2="17"/>
      </svg>
      Reportar Incidente
    </button>
    <button class="btn-logout" title="Sair">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none"
           stroke="currentColor" stroke-width="1.8"
           stroke-linecap="round" stroke-linejoin="round">
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
        <polyline points="16 17 21 12 16 7"/>
        <line x1="21" y1="12" x2="9" y2="12"/>
      </svg>
    </button>`;
}

  /* ── REGISTRO DE LISTENERS ───────────────────────────────── */
  function registrarListeners() {
    controladorAbort = new AbortController();
    const sinal = { signal: controladorAbort.signal };

    /* Botão Reportar no topbar (injetado depois do HTML da tela) */
    document.addEventListener('click', (e) => {
      if (e.target.closest('#btn-reportar-incidente')) abrirFormCriar();
    }, sinal);

    /* Confirmar form */
    document.getElementById('btn-confirmar-inc-form')
      ?.addEventListener('click', submeterForm, sinal);

    /* Cancelar form */
    document.getElementById('btn-cancelar-inc-form')
      ?.addEventListener('click', () => window.fecharModal('inc-form'), sinal);

    /* Confirmar exclusão */
    document.getElementById('btn-confirmar-inc-delete')
      ?.addEventListener('click', confirmarExcluir, sinal);

    /* Cancelar exclusão */
    document.getElementById('btn-cancelar-inc-delete')
      ?.addEventListener('click', () => window.fecharModal('inc-delete'), sinal);

    /* Lupa de sincronização (btn-refresh-icon) — recarrega lista da API */
    document.getElementById('inc-scroll')
      ?.addEventListener('click', async (e) => {
        const btnRefresh = e.target.closest('.btn-refresh-icon');
        if (!btnRefresh) return;
        await buscarIncidentes();
        renderizarMenuMonitor();
        renderizarTudo();
        window.mostrarToast?.('Status atualizado');
      }, sinal);

    /* Enter no form */
    document.getElementById('inc-form-titulo-campo')
      ?.addEventListener('keydown', (e) => { if (e.key === 'Enter') submeterForm(); }, sinal);

    /* Delegação: botões de ação nas listas (edit, del, eye, refresh) */
    document.getElementById('inc-scroll')
      ?.addEventListener('click', (e) => {
        const btnEdit     = e.target.closest('.act-btn.edit');
        const btnDel      = e.target.closest('.act-btn.del');
        const btnEye      = e.target.closest('.act-btn.eye');
        const btnRefresh  = e.target.closest('.btn-refresh-icon');
        if (btnEdit)    abrirFormEditar(btnEdit.dataset.id);
        if (btnDel)     abrirConfirmacaoExcluir(btnDel.dataset.id);
        if (btnEye)     alternarVisibilidade(btnEye.dataset.id);
        if (btnRefresh) return;
      }, sinal);

    /* Dropdowns de filtro — botões */
    ['status', 'monitor', 'data'].forEach(tipo => {
      document.getElementById(`btn-filtro-${tipo}`)
        ?.addEventListener('click', (e) => {
          e.stopPropagation();
          alternarDropdown(tipo);
        }, sinal);
    });

    document.getElementById('modal-inc-form')
      ?.addEventListener('click', (e) => {
        if (e.target.closest('#btn-filtro-monitor-form')) {
          e.stopPropagation();
          alternarDropdownMonitorFormulario();
          return;
        }

        const opt = e.target.closest('#menu-filtro-monitor-form .inc-filtro-opt');
        if (!opt) return;
        selecionarMonitorFormulario(opt.dataset.valor);
      }, sinal);

    /* Seleção de opção dentro dos menus de filtro */
    document.getElementById('inc-filtros')
      ?.addEventListener('click', (e) => {
        const opt = e.target.closest('.inc-filtro-opt');
        if (!opt) return;
        const menu = opt.closest('.inc-filtro-menu');
        if (!menu) return;
        /* Descobre qual filtro é pelo id do menu */
        const tipo = menu.id.replace('menu-filtro-', '');
        selecionarFiltro(tipo, opt.dataset.valor);
      }, sinal);

    /* Limpar todos os filtros */
    document.getElementById('btn-limpar-filtros')
      ?.addEventListener('click', limparFiltros, sinal);

    /* Fechar dropdowns ao clicar fora */
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.inc-filtro-dropdown')) fecharTodosDropdowns();
    }, sinal);
  }

  /* ── INICIALIZAR TELA ────────────────────────────────────── */
  async function iniciarIncidentes() {
    destruirIncidentes();
    controladorAbort = new AbortController();
    preencherSelectMonitores();
    await buscarMonitoresDisponiveis();
    await buscarIncidentes();
    renderizarMenuMonitor();
    renderizarTudo();
    registrarListeners();
  }

  /* ── DESTRUIR TELA ───────────────────────────────────────── */
  function destruirIncidentes() {
    fecharTodosDropdowns();
    if (controladorAbort) {
      controladorAbort.abort();
      controladorAbort = null;
    }
    filtros.status  = 'todos';
    filtros.monitor = 'todos';
    filtros.data    = 'todos';
    incidentes      = [];
  }

  /* ── EXPOSIÇÃO GLOBAL ────────────────────────────────────── */
  window.topbarIncidentes   = topbarIncidentes;
  window.iniciarIncidentes  = iniciarIncidentes;
  window.destruirIncidentes = destruirIncidentes;

})();

