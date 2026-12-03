(function () {
  'use strict';

  let monitores = [];
  let dadosPing = {};
  let instanciasChart = {};
  let detalhesAbertos = new Set();
  let resumoApi = null;
  let countdown = 30;
  let timerCountdown = null;
  let controladorAbort = null;
  let tipoAtual = 'HTTP';
  let headerCount = 0;
  let cronExpiryTimer = null;
  let cronExpirySegundos = 0;
  let cronHeartbeatToken = null;
  let modalMonitorModo = 'create';
  let monitorEditandoId = null;
  let timerBackendCountdown = null;
  let backendCountdown = 60;

  const API = window.getApiUrl('/monitors');
  const FRONTEND_REFRESH_SECONDS = 30;
  const BACKEND_CHECK_SECONDS = 60;
  const STATUS_CORES = {
    up: 'var(--verde)',
    warn: 'var(--amarelo)',
    down: 'var(--vermelho)',
    paused: 'rgba(160,175,220,.85)',
    'no-data': 'rgba(80,80,80,.8)'
  };

  function esc(value) {
    if (typeof window.esc === 'function') return window.esc(value);
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function mostrarToast(msg) {
    window.mostrarToast?.(msg);
  }

  function obterToken() {
    return localStorage.getItem('zelador_auth');
  }

  async function apiRequest(path = '', opcoes = {}) {
    const token = obterToken();
    const headers = {
      ...(opcoes.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opcoes.headers || {})
    };

    if (token) headers.Authorization = `Bearer ${token}`;

    const resposta = await fetch(`${API}${path}`, {
      ...opcoes,
      headers
    });

    const texto = await resposta.text();
    const dados = texto ? JSON.parse(texto) : {};

    if (resposta.status === 401) {
      localStorage.removeItem('zelador_auth');
      localStorage.removeItem('zelador_user');
      window.location.href = 'auth.html';
      throw new Error('Sua sessao expirou. Faca login novamente.');
    }

    if (!resposta.ok) {
      throw new Error(dados.erro || 'Nao foi possivel concluir a operacao.');
    }

    return dados;
  }

  function statusCor(status) {
    return STATUS_CORES[status] || STATUS_CORES.up;
  }

  function statusCorCanvas(status) {
    if (status === 'up') return '#34d863';
    if (status === 'warn') return '#ffcc00';
    if (status === 'down') return '#ff453a';
    if (status === 'paused') return '#a0afdc';
    if (status === 'no-data') return '#505050';
    return '#34d863';
  }

  function obterResumoEnderecoMonitor(monitor) {
    const valor = String(monitor?.url || '').trim();
    if (!valor) return monitor?.type === 'CRON' ? 'Tarefa Agendada' : '--';

    if (monitor?.type === 'CRON') {
      return 'Tarefa Agendada';
    }

    try {
      return new URL(valor).hostname || valor;
    } catch (_) {
      return valor;
    }
  }

  function descreverTipoMonitor(tipo) {
    if (tipo === 'HTTP') return 'HTTP';
    if (tipo === 'ICMP') return 'Ping';
    if (tipo === 'CRON') return 'Cron';
    return tipo || '--';
  }

  function formatarDuracao(ms = 0) {
    const totalSegundos = Math.max(0, Math.round(Number(ms || 0) / 1000));
    const horas = Math.floor(totalSegundos / 3600);
    const minutos = Math.floor((totalSegundos % 3600) / 60);
    const segundos = totalSegundos % 60;

    if (horas > 0) return `${horas}h ${String(minutos).padStart(2, '0')}m`;
    if (minutos > 0) return `${minutos}m ${String(segundos).padStart(2, '0')}s`;
    return `${segundos}s`;
  }

  function formatarSla(valor) {
    return Number.isFinite(Number(valor)) ? `${Number(valor).toFixed(2)}%` : 'N/A';
  }

  function statusPorSla(valor, fallback = 'no-data') {
    if (!Number.isFinite(Number(valor))) return fallback;
    if (Number(valor) <= 0) return 'down';
    if (Number(valor) <= 70) return 'warn';
    return 'up';
  }

  function normalizarSerieSla(serie = [], fallback = 'no-data') {
    const itens = Array.isArray(serie) ? [...serie] : [];
    while (itens.length < 30) {
      itens.unshift({
        date: null,
        label: '--',
        sla: null,
        status: fallback,
        total_checks: 0,
        up_checks: 0
      });
    }
    return itens.slice(-30).map((item) => ({
      date: item?.date || null,
      label: item?.label || '--',
      sla: Number.isFinite(Number(item?.sla)) ? Number(item.sla) : null,
      status: item?.status || statusPorSla(item?.sla, fallback),
      total_checks: Number(item?.total_checks) || 0,
      up_checks: Number(item?.up_checks) || 0
    }));
  }

  function construirSerieSlaCompat(item, fallback = 'no-data') {
    if (Array.isArray(item?.serie_sla_diaria) && item.serie_sla_diaria.length) {
      return normalizarSerieSla(item.serie_sla_diaria, fallback);
    }

    const sla = Array.isArray(item?.historico_sla) ? item.historico_sla : [];
    const status = Array.isArray(item?.historico_sla_status) ? item.historico_sla_status : [];
    if (sla.length || status.length) {
      const total = Math.max(sla.length, status.length);
      const serie = Array.from({ length: total }, (_, index) => ({
        label: '--',
        sla: Number.isFinite(Number(sla[index])) ? Number(sla[index]) : null,
        status: status[index] || statusPorSla(sla[index], fallback),
        total_checks: 0,
        up_checks: 0
      }));
      return normalizarSerieSla(serie, fallback);
    }

    return normalizarSerieSla([], fallback);
  }

  function hidratarMonitores(monitorsApi = [], resumo = null) {
    monitores = monitorsApi.map((item) => ({
      id: item.id,
      name: item.name,
      url: item.url,
      type: item.type,
      metodo: item.metodo || 'HEAD',
      timeout: item.timeout || 30000,
      sslCheck: item.sslCheck !== false,
      statusCodes: Array.isArray(item.statusCodes) && item.statusCodes.length
        ? item.statusCodes
        : [200, 201, 301, 302],
      auth: item.auth || { tipo: 'NONE' },
      body: item.body || '',
      sendJson: !!item.sendJson,
      headers: Array.isArray(item.headers) ? item.headers : [],
      graca: item.graca || 5,
      heartbeat_token: item.heartbeat_token || null,
      pausado: !!item.pausado,
      current_status: item.current_status || (item.pausado ? 'paused' : 'up'),
      current_latency: item.current_latency ?? null,
      sla_mes_atual: Number.isFinite(Number(item.sla_mes_atual)) ? Number(item.sla_mes_atual) : null,
      sla_hoje: Number.isFinite(Number(item.sla_hoje)) ? Number(item.sla_hoje) : null,
      serie_sla_diaria: construirSerieSlaCompat(item, item.pausado ? 'paused' : 'no-data'),
      created_at: item.created_at,
      updated_at: item.updated_at
    }));

    resumoApi = resumo;
    dadosPing = {};

    monitores.forEach((item) => {
      dadosPing[item.id] = {
        status: item.current_status,
        latencia: item.current_latency,
        slaMesAtual: item.sla_mes_atual,
        slaHoje: item.sla_hoje,
        serieSlaDiaria: item.serie_sla_diaria,
        historicoDoDia: [],
        dataReferencia: null,
        diaSelecionado: null,
        ultimoCheck: null
      };
    });

    detalhesAbertos = new Set(
      [...detalhesAbertos].filter((id) => monitores.some((item) => String(item.id) === String(id)))
    );
  }

  async function carregarMonitores() {
    try {
      const dados = await apiRequest('/resumo', { method: 'GET' });
      hidratarMonitores(dados.monitors || [], dados.resumo || null);
    } catch (_) {
      const dados = await apiRequest('', { method: 'GET' });
      hidratarMonitores(dados.monitors || [], null);
    }
  }

  async function atualizarMonitoresDaApi(mensagemSucesso = null) {
    const estadoDetalhesAbertos = [...detalhesAbertos].map((id) => ({
      id,
      diaSelecionado: dadosPing[id]?.diaSelecionado || null,
      periodo: dadosPing[id]?.periodo || 'dia'
    }));

    await carregarMonitores();

    if (estadoDetalhesAbertos.length) {
      await Promise.all(estadoDetalhesAbertos.map(async ({ id, diaSelecionado, periodo }) => {
        try {
          await carregarHistoricoMonitor(id, diaSelecionado, periodo);
        } catch (_) {
          // Mantem a atualizacao da tela mesmo se um historico falhar.
        }
      }));
    }

    renderizarTudo();
    if (mensagemSucesso) mostrarToast(mensagemSucesso);
  }

  async function carregarHistoricoMonitor(id, data = null, periodo = 'dia') {
    const params = new URLSearchParams();
    if (data) params.set('data', data);
    if (periodo === 'mes') params.set('periodo', 'mes');
    const resposta = await apiRequest(`/${id}/historico${params.toString() ? `?${params.toString()}` : ''}`, { method: 'GET' });
    if (periodo === 'mes') {
      dadosPing[id] = {...dadosPing[id], periodo: 'mes', historicoDoDia: resposta.historico_do_dia || [],
        resumoPeriodo: resposta.resumo_periodo, rotuloPeriodo: resposta.rotulo_periodo, diaSelecionado: null};
      return;
    }
    const historico = Array.isArray(resposta.historico) ? resposta.historico : [];
    const monitor = monitores.find((item) => String(item.id) === String(id));
    const pausado = monitor?.pausado;
    const serieSlaDiaria = Array.isArray(resposta.historico_diario) && resposta.historico_diario.length
      ? normalizarSerieSla(resposta.historico_diario, pausado ? 'paused' : 'no-data')
      : (() => {
          const checks = Array.isArray(resposta.historico) ? resposta.historico : [];
          const porDia = new Map();

          checks.forEach((check) => {
            const data = new Date(check.checked_at);
            if (Number.isNaN(data.getTime())) return;
            const chave = `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
            const atual = porDia.get(chave) || { total_checks: 0, up_checks: 0 };
            atual.total_checks += 1;
            if (check.status !== 'down') atual.up_checks += 1;
            porDia.set(chave, atual);
          });

          const serie = [...porDia.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([chave, valores]) => {
            const sla = valores.total_checks
              ? Number(((valores.up_checks / valores.total_checks) * 100).toFixed(2))
              : null;
            return {
              date: chave,
              label: chave.slice(8, 10) + '/' + chave.slice(5, 7),
              sla,
              status: statusPorSla(sla, pausado ? 'paused' : 'no-data'),
              total_checks: valores.total_checks,
              up_checks: valores.up_checks
            };
          });

          return normalizarSerieSla(serie, pausado ? 'paused' : 'no-data');
        })();
    const statusAtual = pausado ? 'paused' : (monitor?.current_status || dadosPing[id]?.status || 'up');
    const latenciaAtual = monitor?.current_latency ?? dadosPing[id]?.latencia ?? null;
    resumoApi = null;

    dadosPing[id] = {
      ...(dadosPing[id] || {}),
      status: statusAtual,
      latencia: latenciaAtual,
      slaMesAtual: Number.isFinite(Number(resposta.sla_month))
        ? Number(resposta.sla_month)
        : (monitor?.sla_mes_atual ?? dadosPing[id]?.slaMesAtual ?? null),
      slaHoje: serieSlaDiaria.length ? serieSlaDiaria[serieSlaDiaria.length - 1].sla : null,
      serieSlaDiaria,
      periodo: 'dia', resumoPeriodo: null, rotuloPeriodo: null,
      historicoDoDia: Array.isArray(resposta.historico_do_dia) ? resposta.historico_do_dia : [],
      dataReferencia: resposta.data_referencia || null,
      diaSelecionado: resposta.dia_selecionado || resposta.data_referencia || null,
      ultimoCheck: historico.length ? historico[historico.length - 1].checked_at : null
    };
  }

  function obterResumo() {
    const statuses = monitores.map((item) => {
      if (item.pausado) return 'paused';
      return dadosPing[item.id]?.status || item.current_status || 'up';
    });
    return {
      total: monitores.length,
      online: statuses.filter((item) => item === 'up').length,
      warning: statuses.filter((item) => item === 'warn').length,
      offline: statuses.filter((item) => item === 'down').length,
      paused: statuses.filter((item) => item === 'paused').length
    };
  }

  function topbarMonitores(container) {
    container.innerHTML = `
        <div class="hdr-clocks">
        <div class="hdr-clock-item">
          <div class="hdr-clock-label">Última sincronia</div>
          <div class="hdr-clock-val" id="ultima-atualizacao">--:--:--</div>
        </div>
        <div class="hdr-sep"></div>
        <div class="hdr-clock-item">
          <div class="hdr-clock-label" style="color:rgba(91,106,245,.8)">Próxima verificação</div>
          <div class="hdr-clock-val" style="color:#8b97f8" id="contador-regressivo">1:00</div>
        </div>
      </div>
      <button class="btn-refresh" id="btn-atualizar">Atualizar</button>
      <button class="btn-add" id="btn-abrir-add" title="Adicionar monitor">+</button>
      <button class="btn-logout" id="btn-sair" title="Sair">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
          <polyline points="16 17 21 12 16 7"/>
          <line x1="21" y1="12" x2="9" y2="12"/>
        </svg>
      </button>`;

    document.getElementById('btn-atualizar')?.addEventListener('click', atualizarDados);
    document.getElementById('btn-abrir-add')?.addEventListener('click', abrirModalAdd);
    document.getElementById('btn-sair')?.addEventListener('click', () => {
      localStorage.removeItem('zelador_auth');
      localStorage.removeItem('zelador_user');
      window.location.href = 'auth.html';
    });
  }

  function renderizarHero() {
    const resumo = obterResumo();
    const dot = document.getElementById('hero-dot');
    const txt = document.getElementById('hero-status-texto');
    const badgeOnline = document.getElementById('badge-online');
    const badgeAviso = document.getElementById('badge-aviso');
    const badgeOffline = document.getElementById('badge-offline');

    if (!dot || !txt) return;

    if (resumo.offline > 0) {
      dot.className = 'hero-dot down';
      txt.className = 'down';
      txt.textContent = `${resumo.offline} servico${resumo.offline > 1 ? 's' : ''} fora do ar`;
    } else if (resumo.warning > 0) {
      dot.className = 'hero-dot warn';
      txt.className = 'warn';
      txt.textContent = `${resumo.warning} servico${resumo.warning > 1 ? 's' : ''} em alerta`;
    } else if (resumo.paused > 0 && resumo.online === 0) {
      dot.className = 'hero-dot warn';
      txt.className = 'warn';
      txt.textContent = `${resumo.paused} monitor${resumo.paused > 1 ? 'es' : ''} pausado${resumo.paused > 1 ? 's' : ''}`;
    } else {
      dot.className = 'hero-dot';
      txt.className = 'ok';
      txt.textContent = 'totalmente operantes';
    }

    if (badgeOnline) {
      badgeOnline.textContent = `${resumo.online} online`;
      badgeOnline.style.display = resumo.online ? '' : 'none';
    }

    if (badgeAviso) {
      const partes = [];
      if (resumo.warning) partes.push(`${resumo.warning} em alerta`);
      if (resumo.paused) partes.push(`${resumo.paused} pausado${resumo.paused > 1 ? 's' : ''}`);
      badgeAviso.textContent = partes.join(' | ');
      badgeAviso.style.display = partes.length ? '' : 'none';
    }

    if (badgeOffline) {
      badgeOffline.textContent = `${resumo.offline} offline`;
      badgeOffline.style.display = resumo.offline ? '' : 'none';
    }
  }

  function renderizarListaServicos() {
    const el = document.getElementById('lista-servicos');
    if (!el) return;

    Object.values(instanciasChart).forEach((chart) => {
      try { chart.destroy(); } catch (_) {}
    });
    instanciasChart = {};

    if (!monitores.length) {
      el.innerHTML = `
        <div class="empty-state">
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" style="margin:0 auto 10px;opacity:.2;display:block;">
            <path d="M3 12h4l3 8 4-16 3 8h4"/>
          </svg>
          <div>Nenhum monitor configurado.</div>
          <div style="font-size:12px;margin-top:4px;">Clique em <strong>+</strong> para adicionar o primeiro.</div>
        </div>`;
      return;
    }

    el.innerHTML = monitores.map((monitor) => {
      const estado = dadosPing[monitor.id] || {
        status: monitor.pausado ? 'paused' : 'up',
        latencia: null,
        slaMesAtual: null,
        slaHoje: null,
        serieSlaDiaria: normalizarSerieSla([], monitor.pausado ? 'paused' : 'no-data')
      };
      const serieSlaDiaria = normalizarSerieSla(estado.serieSlaDiaria, monitor.pausado ? 'paused' : 'no-data');
      const barras = serieSlaDiaria.map((item) => {
        const descricao = item.sla == null
          ? 'Sem dados neste dia'
          : `SLA do dia: ${item.sla.toFixed(2)}%`;
        const selecionado = estado.diaSelecionado && item.date === estado.diaSelecionado;
        return `<button class="bar-seg ${item.status} ${selecionado ? 'selecionado' : ''}" data-id="${monitor.id}" data-data="${esc(item.date || '')}" title="${esc(item.label)} • ${esc(descricao)}" type="button" aria-label="${esc(item.label)} ${esc(descricao)}"></button>`;
      }).join('');
      const uptime = formatarSla(estado.slaMesAtual);
      const corSla = statusCor(statusPorSla(estado.slaMesAtual, monitor.pausado ? 'paused' : 'no-data'));
      const latencia = estado.latencia != null ? `${estado.latencia}ms` : '--';
      const estaAberto = detalhesAbertos.has(String(monitor.id));

      return `
        <div class="svc-wrapper ${estaAberto ? 'expandido' : ''}" id="wrapper-${monitor.id}">
          <div class="svc-row">
            <div class="svc-name-wrap">
              <div class="svc-dot ${estado.status}"></div>
              <div class="svc-name-texto">
                <div class="svc-name" title="${esc(monitor.name)}">${esc(monitor.name)}</div>
                <div class="svc-url" title="${esc(monitor.type || '--')}">${esc(descreverTipoMonitor(monitor.type))}</div>
              </div>
            </div>
            <div class="bar-track">${barras}</div>
            <div class="svc-uptime" style="color:${corSla}">${uptime}</div>
            <div class="svc-latency">${latencia}</div>
            <div class="svc-actions">
              <button class="act-btn expand-btn" data-id="${monitor.id}" title="Abrir grafico">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="6 9 12 15 18 9"/>
                </svg>
              </button>
              <button class="act-btn month-chart-btn" data-id="${monitor.id}" title="Gráfico do mês vigente" aria-label="Gráfico do mês vigente" aria-pressed="${estado.periodo === 'mes'}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a18 18 0 0 1 0 18 18 18 0 0 1 0-18Z"/></svg></button>
              <button class="act-btn editar-btn" data-id="${monitor.id}" title="Editar monitor">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                </svg>
              </button>
              <button class="act-btn del remover-btn" data-id="${monitor.id}" title="Remover monitor">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                  <polyline points="3 6 5 6 21 6"/>
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                </svg>
              </button>
            </div>
          </div>
          <div class="svc-details ${estaAberto ? 'aberto' : ''}" id="detalhes-${monitor.id}">
            <div class="svc-details-inner">
              <div class="svc-chart-wrap">
                <div class="svc-chart-period" id="periodo-${monitor.id}">${estado.periodo === 'mes' ? esc(estado.rotuloPeriodo || 'Mês vigente') + ' • Latência média por dia' : 'Histórico diário'}</div>
                <div class="svc-chart-canvas-wrap">
                  <canvas id="chart-${monitor.id}" height="145"></canvas>
                </div>
                <div class="svc-chart-footer">
                  <div class="svc-chart-url" id="chart-url-${monitor.id}" title="${esc(monitor.url || '--')}">${esc(monitor.url || '--')}</div>
                  <button class="act-btn svc-copy-btn copy-monitor-btn" data-id="${monitor.id}" title="Copiar URL do monitor">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                    </svg>
                  </button>
                </div>
              </div>
              <div class="svc-detail-stats" id="stats-detalhes-${monitor.id}"></div>
            </div>
          </div>
        </div>`;
    }).join('');

    detalhesAbertos.forEach((id) => {
      if (document.getElementById(`chart-${id}`)) {
        construirGrafico(id);
      }
    });
  }

  function renderizarStats() {
    const el = document.getElementById('grid-stats');
    if (!el) return;
    if (!monitores.length) {
      el.innerHTML = '';
      return;
    }

    const slaMensal = monitores
      .map((item) => dadosPing[item.id]?.slaMesAtual)
      .filter((item) => Number.isFinite(Number(item)))
      .map((item) => Number(item));
    const uptimeGlobal = slaMensal.length
      ? (slaMensal.reduce((acc, val) => acc + val, 0) / slaMensal.length).toFixed(2)
      : 'N/A';
    const latencias = monitores.map((item) => dadosPing[item.id]?.latencia).filter((item) => item != null);
    const latMedia = latencias.length ? Math.round(latencias.reduce((acc, val) => acc + val, 0) / latencias.length) : '--';
    const latMaxima = latencias.length ? Math.max(...latencias) : '--';
    const resumo = obterResumo();

    el.innerHTML = `
      <div class="stat-card">
        <div class="stat-card-label">SLA Global (Mês atual)</div>
        <div class="stat-card-val">${uptimeGlobal === 'N/A' ? 'N/A' : `${uptimeGlobal}%`}</div>
        <span class="stat-card-badge" style="background:rgba(52,216,99,.1);color:var(--verde);border:1px solid rgba(52,216,99,.2);">estavel</span>
      </div>
      <div class="stat-card">
        <div class="stat-card-label">Latencia Media</div>
        <div class="stat-card-val">${latMedia}${latMedia === '--' ? '' : 'ms'}</div>
        <div class="stat-card-sub">considerando os checks recentes</div>
      </div>
      <div class="stat-card">
        <div class="stat-card-label">Latencia Maxima</div>
        <div class="stat-card-val">${latMaxima}${latMaxima === '--' ? '' : 'ms'}</div>
        <div class="stat-card-sub">pico encontrado</div>
      </div>
      <div class="stat-card">
        <div class="stat-card-label">Monitores ativos</div>
        <div class="stat-card-val">${resumo.online + resumo.warning}<span style="font-size:13px;color:var(--texto-dim);">/${resumo.total}</span></div>
        <span class="stat-card-badge" style="background:rgba(91,106,245,.12);color:#8b97f8;border:1px solid rgba(91,106,245,.2);">${resumo.paused} pausado${resumo.paused === 1 ? '' : 's'}</span>
      </div>`;
  }

  function renderizarIncidentes() {
    const el = document.getElementById('log-incidentes');
    if (!el) return;

    const eventos = [];
    monitores.forEach((monitor) => {
      const serie = dadosPing[monitor.id]?.serieSlaDiaria || [];
      serie.forEach((item, index) => {
        if (item.status === 'down' || item.status === 'warn') {
          eventos.push({ nome: monitor.name, status: item.status, posicao: index, label: item.label });
        }
      });
    });

    if (!eventos.length) {
      el.innerHTML = `
        <div class="empty-state">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" style="margin:0 auto 10px;opacity:.2;display:block;">
            <path d="M9 11l3 3L22 4"/>
            <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
          </svg>
          Nenhum incidente registrado nos ultimos 30 dias.
        </div>`;
      return;
    }

    const exibidos = eventos.slice(-12).reverse();
    el.innerHTML = `<div class="incidents-list">${exibidos.map((evento) => {
      const label = evento.status === 'down' ? 'Fora do ar' : 'Desempenho degradado';
      const classe = evento.status === 'down' ? 'down' : 'warn';
      const icone = evento.status === 'down' ? '?' : '!';
      const quando = evento.label || `${30 - evento.posicao} dias atras`;
      return `
        <div class="incident-row">
          <div class="inc-icon ${classe}">${icone}</div>
          <div>
            <div class="inc-title">${esc(evento.nome)} - ${label}</div>
            <div class="inc-meta">${quando}</div>
          </div>
        </div>`;
    }).join('')}</div>`;
  }

  function atualizarTimestampTela() {
    const el = document.getElementById('ultima-atualizacao');
    if (el) el.textContent = new Date().toLocaleTimeString('pt-BR');
  }

  function renderizarTudo() {
    renderizarHero();
    renderizarListaServicos();
    renderizarStats();
    renderizarIncidentes();
    atualizarTimestampTela();
  }

  async function atualizarDados() {
    try {
      await atualizarMonitoresDaApi();
    } catch (erro) {
      mostrarToast(erro.message);
    }
  }

  function iniciarContagemBackend() {
    clearInterval(timerBackendCountdown);
    backendCountdown = calcularSegundosAteProximaRotinaBackend();

    const atualizarLabel = () => {
      const el = document.getElementById('contador-regressivo');
      if (!el) return;
      const minutos = Math.floor(backendCountdown / 60);
      const segundos = String(backendCountdown % 60).padStart(2, '0');
      el.textContent = `${minutos}:${segundos}`;
    };

    atualizarLabel();

    timerBackendCountdown = setInterval(() => {
      backendCountdown -= 1;
      if (backendCountdown <= 0) {
        backendCountdown = BACKEND_CHECK_SECONDS;
      }
      atualizarLabel();
    }, 1000);
  }

  function calcularSegundosAteProximaRotinaBackend() {
    const agora = new Date();
    const segundos = agora.getSeconds();
    const restante = BACKEND_CHECK_SECONDS - segundos;
    return restante <= 0 ? BACKEND_CHECK_SECONDS : restante;
  }

  function iniciarAtualizacaoSilenciosa() {
    clearInterval(timerCountdown);
    countdown = FRONTEND_REFRESH_SECONDS;

    timerCountdown = setInterval(async () => {
      countdown -= 1;
      if (countdown <= 0) {
        countdown = FRONTEND_REFRESH_SECONDS;
        await atualizarDados();
      }
    }, 1000);
  }

  function atualizarStatsDetalhes(id) {
    const el = document.getElementById(`stats-detalhes-${id}`);
    const estado = dadosPing[id];
    if (!el || !estado) return;

    const serie = normalizarSerieSla(estado.serieSlaDiaria || []);
    const itemSelecionado = serie.find((item) => item.date === estado.diaSelecionado) || null;
    const slaDoDia = estado.periodo === 'mes' ? estado.resumoPeriodo?.sla : itemSelecionado?.sla ?? (serie.length ? serie[serie.length - 1].sla : null);
    const historicoDoDia = Array.isArray(estado.historicoDoDia) ? estado.historicoDoDia : [];
    const latencias = historicoDoDia
      .map((item) => item.latency)
      .filter((item) => item != null)
      .map((item) => Number(item));
    const latenciaMedia = estado.periodo === 'mes' ? (estado.resumoPeriodo?.latencia_media == null ? '--' : `${Math.round(estado.resumoPeriodo.latencia_media)}ms`) : latencias.length
      ? `${Math.round(latencias.reduce((acc, val) => acc + val, 0) / latencias.length)}ms`
      : '--';
    const tempoOfflineMs = estado.periodo === 'mes' ? (estado.resumoPeriodo?.offline_ms || 0) : historicoDoDia.reduce((acc, item, index) => {
      if (item.status !== 'down') return acc;
      const atual = new Date(item.checked_at);
      const proximo = historicoDoDia[index + 1] ? new Date(historicoDoDia[index + 1].checked_at) : null;
      if (Number.isNaN(atual.getTime()) || !proximo || Number.isNaN(proximo.getTime())) return acc;
      return acc + Math.max(0, proximo.getTime() - atual.getTime());
    }, 0);

    el.innerHTML = `
      <div class="detail-stat">
        <div class="detail-stat-label">${estado.periodo === 'mes' ? 'SLA do Mês' : 'SLA do Dia'}</div>
        <div class="detail-stat-val">${formatarSla(slaDoDia)}</div>
      </div>
      <div class="detail-stat">
        <div class="detail-stat-label">Tempo Total Offline</div>
        <div class="detail-stat-val">${tempoOfflineMs > 0 ? formatarDuracao(tempoOfflineMs) : '0s'}</div>
      </div>
      <div class="detail-stat">
        <div class="detail-stat-label">Latencia Media</div>
        <div class="detail-stat-val">${latenciaMedia}</div>
      </div>`;
  }

  function copiarUrlMonitor(id) {
    const monitor = monitores.find((item) => String(item.id) === String(id));
    const url = String(monitor?.url || '').trim();

    if (!url) {
      mostrarToast('Este monitor nao possui uma URL para copiar.');
      return;
    }

    navigator.clipboard.writeText(url)
      .then(() => mostrarToast('URL copiada com sucesso'))
      .catch(() => mostrarToast('Nao foi possivel copiar automaticamente'));
  }

  function construirGrafico(id) {
    const estado = dadosPing[id];
    const canvas = document.getElementById(`chart-${id}`);
    if (!estado || !canvas || typeof Chart === 'undefined') return;

    const historicoDoDia = Array.isArray(estado.historicoDoDia) ? estado.historicoDoDia : [];
    const dadosGrafico = historicoDoDia.map((item) => item.latency == null ? null : Number(item.latency));
    const labels = historicoDoDia.map((item) => {
      if (estado.periodo === 'mes') return item.label;
      const data = new Date(item.checked_at);
      if (Number.isNaN(data.getTime())) return '--:--';
      return data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    });
    const cor = statusCorCanvas(estado.status);
    const pontosVisiveis = dadosGrafico.filter((item) => item != null).length;
    const pointRadius = pontosVisiveis <= 1 ? 3 : 2;
    const pointHoverRadius = 4;
    const valorMaximo = Math.max(...dadosGrafico.filter((item) => item != null), 0);
    const yMax = valorMaximo <= 0 ? 1 : Math.max(1, Math.ceil(valorMaximo * 1.25));

    if (instanciasChart[id]) {
      instanciasChart[id].data.labels = labels;
      instanciasChart[id].data.datasets[0].spanGaps = estado.periodo !== 'mes';
      instanciasChart[id].options.scales.x.display = estado.periodo === 'mes';
      instanciasChart[id].options.plugins.tooltip.callbacks.label = (ctx) => {
        const item = historicoDoDia[ctx.dataIndex];
        if (!item) return 'Sem dados';
        return ctx.raw == null ? 'Sem latência' : `${String(item.status || '').toUpperCase()} • ${ctx.raw}ms`;
      };
      instanciasChart[id].data.datasets[0].data = dadosGrafico;
      instanciasChart[id].data.datasets[0].borderColor = cor;
      instanciasChart[id].data.datasets[0].pointRadius = pointRadius;
      instanciasChart[id].data.datasets[0].pointHoverRadius = pointHoverRadius;
      instanciasChart[id].data.datasets[0].pointHitRadius = 12;
      instanciasChart[id].data.datasets[0].pointBackgroundColor = cor;
      instanciasChart[id].data.datasets[0].pointBorderColor = cor;
      instanciasChart[id].data.datasets[0].tension = 0.2;
      instanciasChart[id].options.scales.y.min = 0;
      instanciasChart[id].options.scales.y.max = yMax;
      instanciasChart[id].update('none');
      atualizarStatsDetalhes(id);
      return;
    }

    instanciasChart[id] = new Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          data: dadosGrafico,
          borderColor: cor,
          borderWidth: 2.2,
          pointRadius,
          pointHoverRadius,
          pointHitRadius: 12,
          pointHoverBackgroundColor: cor,
          pointBackgroundColor: cor,
          pointBorderColor: cor,
          tension: 0.2,
          fill: false,
          spanGaps: estado.periodo !== 'mes',
          showLine: true
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 250 },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(12,17,40,.92)',
            borderColor: 'rgba(255,255,255,.1)',
            borderWidth: 1,
            titleColor: 'rgba(160,175,220,.7)',
            bodyColor: '#e8eeff',
            callbacks: {
              label: (ctx) => {
                const item = historicoDoDia[ctx.dataIndex];
                if (!item) return 'Sem dados';
                const status = String(item.status || '').toUpperCase() || '-';
                return ctx.raw != null ? `${status} • ${ctx.raw}ms` : `${status} • sem latencia`;
              }
            }
          }
        },
        scales: {
          x: { display: estado.periodo === 'mes', grid: { display: false }, ticks: { color: 'rgba(160,175,220,.6)', maxTicksLimit: 8 } },
          y: {
            display: true,
            position: 'right',
            min: 0,
            max: yMax,
            grid: { color: 'rgba(255,255,255,.04)', drawBorder: false },
            border: { display: false },
            ticks: {
              color: 'rgba(160,175,220,.35)',
              maxTicksLimit: 4,
              callback: (valor) => `${valor}ms`
            }
          }
        }
      }
    });

    atualizarStatsDetalhes(id);
  }

  function renderizarGraficoQuandoVisivel(id) {
    requestAnimationFrame(() => {
      construirGrafico(id);
      setTimeout(() => {
        if (detalhesAbertos.has(String(id))) {
          construirGrafico(id);
          if (instanciasChart[id]) {
            instanciasChart[id].resize();
            instanciasChart[id].update('none');
          }
        }
      }, 220);
    });
  }

  async function alternarDetalhes(id) {
    const chave = String(id);
    const wrapper = document.getElementById(`wrapper-${id}`);
    const detalhes = document.getElementById(`detalhes-${id}`);
    if (!wrapper || !detalhes) return;

    const aberto = detalhes.classList.contains('aberto');
    if (aberto) {
      detalhes.classList.remove('aberto');
      wrapper.classList.remove('expandido');
      detalhesAbertos.delete(chave);
      return;
    }

    detalhes.classList.add('aberto');
    wrapper.classList.add('expandido');
    detalhesAbertos.add(chave);

    try {
      await carregarHistoricoMonitor(id, dadosPing[id]?.diaSelecionado, dadosPing[id]?.periodo || 'dia');
    } catch (erro) {
      mostrarToast(erro.message);
    }

    renderizarGraficoQuandoVisivel(id);
    renderizarStats();
    renderizarIncidentes();
  }

  function resetarStatusCodes() {
    const wrap = document.getElementById('status-codes-wrap');
    if (!wrap) return;
    wrap.innerHTML = `
      <span class="status-code-tag" data-code="200">200 <button class="sc-remove" aria-label="remover">x</button></span>
      <span class="status-code-tag" data-code="201">201 <button class="sc-remove" aria-label="remover">x</button></span>
      <span class="status-code-tag" data-code="301">301 <button class="sc-remove" aria-label="remover">x</button></span>
      <span class="status-code-tag" data-code="302">302 <button class="sc-remove" aria-label="remover">x</button></span>
      <input class="sc-input" id="sc-input" type="text" placeholder="+ codigo" maxlength="3" />`;
  }

  function mostrarCorpo(visivel) {
    const el = document.getElementById('corpo-req-wrap');
    if (el) el.style.display = visivel ? '' : 'none';
  }

  function atualizarCamposAuth(tipo) {
    const wrap = document.getElementById('auth-campos');
    const bearer = document.getElementById('auth-bearer');
    const userpass = document.getElementById('auth-userpass');
    if (!wrap || !bearer || !userpass) return;
    wrap.style.display = tipo === 'NONE' ? 'none' : '';
    bearer.style.display = tipo === 'BEARER' ? '' : 'none';
    userpass.style.display = tipo === 'BASIC' || tipo === 'DIGEST' ? '' : 'none';
  }

  function pararCountdownCron() {
    clearInterval(cronExpiryTimer);
    cronExpiryTimer = null;
    cronExpirySegundos = 0;
    cronHeartbeatToken = null;
  }

  async function gerarUrlCron() {
    try {
      const dados = await apiRequest('/cron-token', { method: 'POST' });
      const cronWrap = document.getElementById('cron-url-wrap');
      const cronText = document.getElementById('cron-url-text');
      const countdownEl = document.getElementById('cron-expiry-countdown');

      if (cronWrap) cronWrap.style.display = '';
      if (cronText) cronText.textContent = dados.heartbeat_url;
      cronHeartbeatToken = dados.token;

      clearInterval(cronExpiryTimer);
      cronExpirySegundos = (dados.expira_em_minutos || 15) * 60;

      const atualizar = () => {
        if (!countdownEl) return;
        const minutos = String(Math.floor(cronExpirySegundos / 60)).padStart(2, '0');
        const segundos = String(cronExpirySegundos % 60).padStart(2, '0');
        countdownEl.textContent = `${minutos}:${segundos}`;
        countdownEl.style.color = cronExpirySegundos <= 60 ? 'rgba(255,100,80,.95)' : '';

        if (cronExpirySegundos <= 0) {
          clearInterval(cronExpiryTimer);
          cronExpiryTimer = null;
          cronHeartbeatToken = null;
          if (cronText) cronText.textContent = '--';
          mostrarToast('URL de heartbeat expirada. Gere uma nova.');
        }
      };

      atualizar();
      cronExpiryTimer = setInterval(() => {
        cronExpirySegundos -= 1;
        atualizar();
      }, 1000);

      mostrarToast('URL de heartbeat gerada');
    } catch (erro) {
      mostrarToast(erro.message);
    }
  }

  function copiarUrlCron() {
    const url = document.getElementById('cron-url-text')?.textContent;
    if (!url || url === '--') {
      mostrarToast('Gere a URL primeiro');
      return;
    }

    navigator.clipboard.writeText(url)
      .then(() => mostrarToast('URL copiada'))
      .catch(() => mostrarToast('Nao foi possivel copiar automaticamente'));
  }

  function configurarModalMonitor(modo) {
    modalMonitorModo = modo === 'edit' ? 'edit' : 'create';

    const titulo = document.getElementById('add-modal-title');
    const botaoSalvar = document.getElementById('btn-add-criar');
    const botaoTestar = document.getElementById('btn-add-testar');
    const avisoExpiracao = document.getElementById('cron-expiry-warn');

    if (titulo) titulo.textContent = modalMonitorModo === 'edit' ? 'Editar Monitor' : 'Novo Monitor';
    if (botaoSalvar) botaoSalvar.textContent = modalMonitorModo === 'edit' ? 'Salvar Alteracoes' : 'Criar Monitor';
    if (botaoTestar) botaoTestar.style.display = modalMonitorModo === 'edit' ? 'none' : '';
    if (avisoExpiracao) avisoExpiracao.style.display = modalMonitorModo === 'edit' ? 'none' : '';
  }

  function preencherHeaders(headers = []) {
    const lista = document.getElementById('headers-lista');
    if (!lista) return;

    lista.innerHTML = `
      <div class="header-row-labels">
        <span>Nome do Header</span><span>Valor</span><span></span>
      </div>`;

    if (!headers.length) {
      lista.innerHTML += `
        <div class="header-row header-row--fixed" data-hid="0">
          <input class="header-input" type="text" placeholder="Content-Type" autocomplete="off" data-role="hname" />
          <input class="header-input" type="text" placeholder="application/json" autocomplete="off" data-role="hval" />
          <span class="header-remove-placeholder"></span>
        </div>`;
      headerCount = 0;
      return;
    }

    headers.forEach((header, index) => {
      const row = document.createElement('div');
      row.className = index === 0 ? 'header-row header-row--fixed' : 'header-row';
      row.dataset.hid = String(index);
      row.innerHTML = `
        <input class="header-input" type="text" placeholder="Content-Type" autocomplete="off" data-role="hname" />
        <input class="header-input" type="text" placeholder="application/json" autocomplete="off" data-role="hval" />
        ${index === 0 ? '<span class="header-remove-placeholder"></span>' : `
          <button class="header-remove" type="button" title="Remover" aria-label="Remover header">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="3 6 5 6 21 6"/>
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
              <path d="M10 11v6"/>
              <path d="M14 11v6"/>
              <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
            </svg>
          </button>`}
      `;
      row.querySelector('[data-role="hname"]').value = header?.nome || '';
      row.querySelector('[data-role="hval"]').value = header?.val || '';
      if (index > 0) {
        row.querySelector('.header-remove')?.addEventListener('click', () => row.remove());
      }
      lista.appendChild(row);
    });

    headerCount = Math.max(0, headers.length - 1);
  }

  function preencherStatusCodes(codes = []) {
    resetarStatusCodes();
    const wrap = document.getElementById('status-codes-wrap');
    const input = document.getElementById('sc-input');
    if (!wrap || !input) return;

    Array.from(wrap.querySelectorAll('.status-code-tag')).forEach((tag) => tag.remove());
    (codes || []).forEach((code) => adicionarStatusCode(code));
  }

  function preencherFormularioMonitor(monitor) {
    if (!monitor) return;

    trocarTipo(monitor.type || 'HTTP');

    const nome = document.getElementById('add-name');
    if (nome) nome.value = monitor.name || '';

    if (monitor.type === 'HTTP') {
      const url = document.getElementById('add-url-http');
      const timeout = document.getElementById('add-timeout-http');
      const ssl = document.getElementById('add-ssl-check');
      const body = document.getElementById('add-req-body');
      const sendJson = document.getElementById('add-send-json');
      const bearer = document.getElementById('add-bearer-token');
      const authUser = document.getElementById('add-auth-user');
      const authPass = document.getElementById('add-auth-pass');
      const authTipo = monitor.auth?.tipo || 'NONE';
      const metodo = monitor.metodo || 'HEAD';

      if (url) url.value = monitor.url || '';
      if (timeout) timeout.value = Number(monitor.timeout) || 30000;
      if (ssl) ssl.checked = monitor.sslCheck !== false;
      if (body) body.value = monitor.body || '';
      if (sendJson) sendJson.checked = !!monitor.sendJson;
      if (bearer) bearer.value = monitor.auth?.token || '';
      if (authUser) authUser.value = monitor.auth?.user || '';
      if (authPass) authPass.value = monitor.auth?.pass || '';

      document.querySelectorAll('#toggle-metodo .toggle-btn').forEach((btn) => {
        btn.classList.toggle('ativo', btn.dataset.val === metodo);
      });
      document.querySelectorAll('#toggle-auth-tipo .toggle-btn').forEach((btn) => {
        btn.classList.toggle('ativo', btn.dataset.val === authTipo);
      });

      const authSelect = document.getElementById('add-auth-tipo');
      if (authSelect) authSelect.value = authTipo;

      atualizarCamposAuth(authTipo);
      mostrarCorpo(metodo === 'POST');
      preencherStatusCodes(Array.isArray(monitor.statusCodes) && monitor.statusCodes.length ? monitor.statusCodes : [200, 201, 301, 302]);
      preencherHeaders(Array.isArray(monitor.headers) ? monitor.headers : []);
      return;
    }

    if (monitor.type === 'ICMP') {
      const host = document.getElementById('add-icmp-host');
      const timeout = document.getElementById('add-timeout-icmp');
      if (host) host.value = monitor.url || '';
      if (timeout) timeout.value = Number(monitor.timeout) || 5000;
      return;
    }

    if (monitor.type === 'CRON') {
      const cronWrap = document.getElementById('cron-url-wrap');
      const cronText = document.getElementById('cron-url-text');
      const grace = document.getElementById('add-cron-graca');
      const avisoExpiracao = document.getElementById('cron-expiry-warn');

      cronHeartbeatToken = monitor.heartbeat_token || null;
      if (cronWrap) cronWrap.style.display = '';
      if (cronText) cronText.textContent = monitor.url || '--';
      if (grace) grace.value = Number(monitor.graca) || 5;
      if (avisoExpiracao) avisoExpiracao.style.display = 'none';
    }
  }

  function adicionarLinhaHeader() {
    const lista = document.getElementById('headers-lista');
    if (!lista) return;
    headerCount += 1;

    const row = document.createElement('div');
    row.className = 'header-row';
    row.dataset.hid = String(headerCount);
    row.innerHTML = `
      <input class="header-input" type="text" placeholder="Content-Type" autocomplete="off" data-role="hname" />
      <input class="header-input" type="text" placeholder="application/json" autocomplete="off" data-role="hval" />
      <button class="header-remove" type="button" title="Remover" aria-label="Remover header">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="3 6 5 6 21 6"/>
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
          <path d="M10 11v6"/>
          <path d="M14 11v6"/>
          <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
        </svg>
      </button>`;

    lista.appendChild(row);
    row.querySelector('.header-remove')?.addEventListener('click', () => row.remove());
    row.querySelector('[data-role="hname"]')?.focus();
  }

  function lerHeaders() {
    return Array.from(document.querySelectorAll('#headers-lista .header-row')).map((row) => ({
      nome: row.querySelector('[data-role="hname"]')?.value.trim() || '',
      val: row.querySelector('[data-role="hval"]')?.value.trim() || ''
    })).filter((item) => item.nome);
  }

  function adicionarStatusCode(codigo) {
    const wrap = document.getElementById('status-codes-wrap');
    const input = document.getElementById('sc-input');
    const valor = String(codigo || '').trim().replace(/[^0-9]/g, '');
    if (!wrap || !input || !/^\d{3}$/.test(valor)) return;
    if (wrap.querySelector(`[data-code="${valor}"]`)) {
      input.value = '';
      return;
    }

    const tag = document.createElement('span');
    tag.className = 'status-code-tag';
    tag.dataset.code = valor;
    tag.innerHTML = `${valor} <button class="sc-remove" aria-label="remover">x</button>`;
    wrap.insertBefore(tag, input);
    input.value = '';
  }

  function validarJsonTexto(texto) {
    try {
      JSON.parse(texto);
      return true;
    } catch (_) {
      return false;
    }
  }

  function trocarTipo(tipo) {
    tipoAtual = tipo;

    document.querySelectorAll('.tipo-tab').forEach((tab) => {
      const ativo = tab.dataset.tipo === tipo;
      tab.classList.toggle('ativo', ativo);
      tab.setAttribute('aria-selected', ativo ? 'true' : 'false');
    });

    const secaoHttp = document.getElementById('secao-http');
    const secaoIcmp = document.getElementById('secao-icmp');
    const secaoCron = document.getElementById('secao-cron');
    if (secaoHttp) secaoHttp.style.display = tipo === 'HTTP' ? '' : 'none';
    if (secaoIcmp) secaoIcmp.style.display = tipo === 'ICMP' ? '' : 'none';
    if (secaoCron) secaoCron.style.display = tipo === 'CRON' ? '' : 'none';

    const nomeWrap = document.getElementById('campo-nome-wrap');
    if (!nomeWrap) return;

    if (tipo === 'CRON') {
      nomeWrap.innerHTML = `
        <div id="campo-nome-cron-row">
          <div class="add-field-group" style="margin-bottom:0">
            <label class="add-label" for="add-name">Nome do Monitor</label>
            <input class="add-input" id="add-name" type="text" placeholder="Ex: Deploy Nightly" autocomplete="off" />
          </div>
          <button class="add-btn-ghost" id="cron-gerar-url-btn" type="button" style="height:38px;align-self:flex-end;margin-bottom:0">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
            Gerar URL
          </button>
        </div>`;
      document.getElementById('cron-gerar-url-btn')?.addEventListener('click', gerarUrlCron);
    } else {
      nomeWrap.innerHTML = `
        <label class="add-label" for="add-name">Nome do Monitor</label>
        <input class="add-input" id="add-name" type="text" placeholder="Ex: API de Pagamento" autocomplete="off" />`;
    }
  }

  function resetarModalAdd() {
    ['add-url-http', 'add-icmp-host', 'add-bearer-token', 'add-auth-user', 'add-auth-pass', 'add-req-body', 'add-timeout-http', 'add-timeout-icmp', 'add-cron-graca']
      .forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });

    const sslChk = document.getElementById('add-ssl-check');
    const jsonChk = document.getElementById('add-send-json');
    if (sslChk) sslChk.checked = true;
    if (jsonChk) jsonChk.checked = false;

    document.querySelectorAll('#toggle-metodo .toggle-btn').forEach((btn) => btn.classList.toggle('ativo', btn.dataset.val === 'HEAD'));
    document.querySelectorAll('#toggle-auth-tipo .toggle-btn').forEach((btn) => btn.classList.toggle('ativo', btn.dataset.val === 'NONE'));

    const authSel = document.getElementById('add-auth-tipo');
    if (authSel) authSel.value = 'NONE';
    atualizarCamposAuth('NONE');
    mostrarCorpo(false);
    resetarStatusCodes();

    const lista = document.getElementById('headers-lista');
    if (lista) {
      lista.innerHTML = `
        <div class="header-row-labels">
          <span>Nome do Header</span><span>Valor</span><span></span>
        </div>
        <div class="header-row header-row--fixed" data-hid="0">
          <input class="header-input" type="text" placeholder="Content-Type" autocomplete="off" data-role="hname" />
          <input class="header-input" type="text" placeholder="application/json" autocomplete="off" data-role="hval" />
          <span class="header-remove-placeholder"></span>
        </div>`;
    }

    const avBody = document.getElementById('avancado-body');
    const avToggle = document.getElementById('avancado-toggle');
    if (avBody) avBody.classList.remove('aberto');
    if (avToggle) avToggle.setAttribute('aria-expanded', 'false');

    const cronWrap = document.getElementById('cron-url-wrap');
    const cronText = document.getElementById('cron-url-text');
    const cronWarn = document.getElementById('cron-expiry-warn');
    if (cronWrap) cronWrap.style.display = 'none';
    if (cronText) cronText.textContent = '--';
    if (cronWarn) cronWarn.style.display = '';
    pararCountdownCron();
    headerCount = 0;
    trocarTipo('HTTP');
  }

  function abrirModalAdd() {
    const backdrop = document.getElementById('add-modal-backdrop');
    if (!backdrop) return;
    monitorEditandoId = null;
    configurarModalMonitor('create');
    resetarModalAdd();
    backdrop.setAttribute('aria-hidden', 'false');
    backdrop.classList.add('visivel');
    setTimeout(() => document.getElementById('add-name')?.focus(), 50);
  }

  function fecharModalAdd() {
    const backdrop = document.getElementById('add-modal-backdrop');
    if (!backdrop) return;
    backdrop.classList.remove('visivel');
    backdrop.setAttribute('aria-hidden', 'true');
    monitorEditandoId = null;
    configurarModalMonitor('create');
    pararCountdownCron();
  }

  function coletarDadosForm() {
    const nome = document.getElementById('add-name')?.value.trim();
    if (!nome) {
      mostrarToast('Informe o nome do monitor');
      return null;
    }

    const base = { name: nome, type: tipoAtual, pausado: false };

    if (tipoAtual === 'HTTP') {
      const url = document.getElementById('add-url-http')?.value.trim();
      if (!url) {
        mostrarToast('Informe a URL');
        return null;
      }

      const metodo = document.querySelector('#toggle-metodo .toggle-btn.ativo')?.dataset.val || 'HEAD';
      const authTipo = document.getElementById('add-auth-tipo')?.value || 'NONE';
      const auth = { tipo: authTipo };

      if (authTipo === 'BEARER') {
        auth.token = document.getElementById('add-bearer-token')?.value.trim();
        if (!auth.token) {
          mostrarToast('Informe o token Bearer');
          return null;
        }
      } else if (authTipo === 'BASIC' || authTipo === 'DIGEST') {
        auth.user = document.getElementById('add-auth-user')?.value.trim();
        auth.pass = document.getElementById('add-auth-pass')?.value.trim();
        if (!auth.user) {
          mostrarToast(`Informe o usuario para auth ${authTipo}`);
          return null;
        }
        if (!auth.pass) {
          mostrarToast(`Informe a senha para auth ${authTipo}`);
          return null;
        }
      }

      const statusCodes = Array.from(document.querySelectorAll('#status-codes-wrap .status-code-tag')).map((tag) => Number(tag.dataset.code));
      const body = metodo === 'POST' ? (document.getElementById('add-req-body')?.value || '') : undefined;
      const sendJson = metodo === 'POST' ? !!document.getElementById('add-send-json')?.checked : undefined;

      if (metodo === 'POST' && sendJson && body && !validarJsonTexto(body)) {
        mostrarToast('O corpo JSON informado e invalido');
        return null;
      }

      return {
        ...base,
        url,
        metodo,
        timeout: Number(document.getElementById('add-timeout-http')?.value) || 30000,
        sslCheck: document.getElementById('add-ssl-check')?.checked ?? true,
        statusCodes,
        auth,
        body,
        sendJson,
        headers: lerHeaders()
      };
    }

    if (tipoAtual === 'ICMP') {
      const host = document.getElementById('add-icmp-host')?.value.trim();
      if (!host) {
        mostrarToast('Informe o IP ou dominio');
        return null;
      }

      return {
        ...base,
        url: host,
        timeout: Number(document.getElementById('add-timeout-icmp')?.value) || 5000
      };
    }

    if (tipoAtual === 'CRON') {
      const cronUrl = document.getElementById('cron-url-text')?.textContent;
      if (!cronUrl || cronUrl === '--' || !cronHeartbeatToken) {
        mostrarToast('Gere a URL do heartbeat primeiro');
        return null;
      }

      return {
        ...base,
        url: cronUrl,
        graca: Number(document.getElementById('add-cron-graca')?.value) || 5,
        heartbeat_token: cronHeartbeatToken
      };
    }

    return null;
  }

  async function testarConexao() {
    const btn = document.getElementById('btn-add-testar');
    if (!btn) return;

    const dados = coletarDadosForm();
    if (!dados) return;

    btn.disabled = true;
    btn.textContent = 'Testando...';

    try {
      const resposta = await apiRequest('/test', {
        method: 'POST',
        body: JSON.stringify(dados)
      });
      const resultado = resposta.resultado || {};
      const status = String(resultado.status || '').toUpperCase() || 'OK';
      const lat = resultado.latency != null ? ` (${resultado.latency}ms)` : '';

      if (dados.type === 'CRON') {
        if (resultado.checked_at) {
          const quando = new Date(resultado.checked_at);
          const textoQuando = Number.isNaN(quando.getTime())
            ? String(resultado.checked_at)
            : quando.toLocaleString('pt-BR');
          mostrarToast(`"${dados.name}" ${status} - ultimo heartbeat em ${textoQuando}`);
        } else {
          mostrarToast(`"${dados.name}" DOWN - nao ha retorno registrado deste monitor`);
        }
        return;
      }

      if (resultado.status === 'down') {
        mostrarToast(`"${dados.name}" DOWN${resultado.detail ? ` - ${resultado.detail}` : ''}`);
        return;
      }

      mostrarToast(`"${dados.name}" ${status}${lat}`);
    } catch (erro) {
      mostrarToast(erro.message);
    } finally {
      btn.disabled = false;
      btn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polygon points="5 3 19 12 5 21 5 3"/></svg> Testar`;
    }
  }

  async function submeterAdicionar() {
    const dados = coletarDadosForm();
    if (!dados) return;

    try {
      await apiRequest('', {
        method: 'POST',
        body: JSON.stringify(dados)
      });
      fecharModalAdd();
      await atualizarMonitoresDaApi(`"${dados.name}" adicionado`);
    } catch (erro) {
      mostrarToast(erro.message);
    }
  }

  function abrirModalEditar(id) {
    const monitor = monitores.find((item) => String(item.id) === String(id));
    if (!monitor) return;
    const backdrop = document.getElementById('add-modal-backdrop');
    if (!backdrop) return;

    monitorEditandoId = String(monitor.id);
    configurarModalMonitor('edit');
    resetarModalAdd();
    preencherFormularioMonitor(monitor);
    backdrop.setAttribute('aria-hidden', 'false');
    backdrop.classList.add('visivel');
    setTimeout(() => document.getElementById('add-name')?.focus(), 50);
  }

  async function submeterEditar() {
    const id = monitorEditandoId;
    if (!id) {
      mostrarToast('Monitor nao encontrado');
      return;
    }

    const dados = coletarDadosForm();
    if (!dados) {
      return;
    }

    try {
      await apiRequest(`/${id}`, {
        method: 'PUT',
        body: JSON.stringify(dados)
      });
      fecharModalAdd();
      await atualizarMonitoresDaApi(`"${dados.name}" atualizado`);
    } catch (erro) {
      mostrarToast(erro.message);
    }
  }

  function confirmarModalMonitor() {
    if (modalMonitorModo === 'edit') {
      return submeterEditar();
    }

    return submeterAdicionar();
  }

  function abrirModalRemover(id) {
    const monitor = monitores.find((item) => String(item.id) === String(id));
    const idInput = document.getElementById('del-id');
    const desc = document.getElementById('del-desc');
    if (!monitor || !idInput || !desc) return;

    idInput.value = String(id);
    desc.textContent = `"${monitor.name}" sera removido permanentemente.`;
    window.abrirModal?.('delete');
  }

  async function submeterRemover() {
    const id = document.getElementById('del-id')?.value;
    const monitor = monitores.find((item) => String(item.id) === String(id));
    if (!id) return;

    try {
      await apiRequest(`/${id}`, { method: 'DELETE' });
      if (instanciasChart[id]) {
        try { instanciasChart[id].destroy(); } catch (_) {}
        delete instanciasChart[id];
      }
      detalhesAbertos.delete(String(id));
      delete dadosPing[id];
      window.fecharModal?.('delete');
      await atualizarMonitoresDaApi(`"${monitor?.name || 'Monitor'}" removido`);
    } catch (erro) {
      mostrarToast(erro.message);
    }
  }

  async function executarPing(id) {
    try {
      const resposta = await apiRequest(`/${id}/ping`, { method: 'POST' });
      const monitor = resposta.monitor;
      resumoApi = null;
      if (monitor) {
        const existente = monitores.findIndex((item) => String(item.id) === String(id));
        if (existente >= 0) {
          monitores[existente] = {
            ...monitores[existente],
            ...monitor,
            pausado: !!monitor.pausado,
            current_status: monitor.current_status,
            current_latency: monitor.current_latency,
            sla_mes_atual: Number.isFinite(Number(monitor.sla_mes_atual)) ? Number(monitor.sla_mes_atual) : null,
            sla_hoje: Number.isFinite(Number(monitor.sla_hoje)) ? Number(monitor.sla_hoje) : null,
            serie_sla_diaria: construirSerieSlaCompat(monitor, monitor.pausado ? 'paused' : 'no-data')
          };
        }

        dadosPing[id] = {
          status: monitor.current_status,
          latencia: monitor.current_latency,
          slaMesAtual: Number.isFinite(Number(monitor.sla_mes_atual)) ? Number(monitor.sla_mes_atual) : null,
          slaHoje: Number.isFinite(Number(monitor.sla_hoje)) ? Number(monitor.sla_hoje) : null,
          serieSlaDiaria: construirSerieSlaCompat(monitor, monitor.pausado ? 'paused' : 'no-data'),
          ultimoCheck: new Date().toISOString()
        };
      }

      renderizarTudo();
      mostrarToast(resposta.mensagem || 'Ping executado');
    } catch (erro) {
      mostrarToast(erro.message);
    }
  }

  async function alternarPausa(id) {
    const monitor = monitores.find((item) => String(item.id) === String(id));
    if (!monitor) return;

    const rota = monitor.pausado ? `/${id}/resume` : `/${id}/pause`;
    const mensagem = monitor.pausado ? 'Monitor retomado' : 'Monitor pausado';

    try {
      await apiRequest(rota, { method: 'POST' });
      await atualizarMonitoresDaApi(mensagem);
      if (detalhesAbertos.has(String(id))) {
        construirGrafico(id);
      }
    } catch (erro) {
      mostrarToast(erro.message);
    }
  }

  function registrarListenersModalAdd(options) {
    document.getElementById('add-modal-backdrop')?.addEventListener('click', (event) => {
      if (event.target.id === 'add-modal-backdrop') fecharModalAdd();
    }, options);

    document.getElementById('btn-add-cancelar')?.addEventListener('click', fecharModalAdd, options);
    document.getElementById('btn-add-criar')?.addEventListener('click', confirmarModalMonitor, options);
    document.getElementById('btn-add-testar')?.addEventListener('click', testarConexao, options);
    document.getElementById('btn-add-header')?.addEventListener('click', adicionarLinhaHeader, options);
    document.getElementById('btn-copy-cron-url')?.addEventListener('click', copiarUrlCron, options);

    document.getElementById('tipo-tabs')?.addEventListener('click', (event) => {
      const tab = event.target.closest('.tipo-tab');
      if (tab) trocarTipo(tab.dataset.tipo);
    }, options);

    document.getElementById('avancado-toggle')?.addEventListener('click', () => {
      const toggle = document.getElementById('avancado-toggle');
      const body = document.getElementById('avancado-body');
      if (!toggle || !body) return;
      const aberto = body.classList.toggle('aberto');
      toggle.setAttribute('aria-expanded', aberto ? 'true' : 'false');
    }, options);

    document.getElementById('toggle-metodo')?.addEventListener('click', (event) => {
      const btn = event.target.closest('.toggle-btn');
      if (!btn) return;
      document.querySelectorAll('#toggle-metodo .toggle-btn').forEach((item) => item.classList.remove('ativo'));
      btn.classList.add('ativo');
      mostrarCorpo(btn.dataset.val === 'POST');
    }, options);

    document.getElementById('toggle-auth-tipo')?.addEventListener('click', (event) => {
      const btn = event.target.closest('.toggle-btn');
      if (!btn) return;
      document.querySelectorAll('#toggle-auth-tipo .toggle-btn').forEach((item) => item.classList.remove('ativo'));
      btn.classList.add('ativo');
      const select = document.getElementById('add-auth-tipo');
      if (select) select.value = btn.dataset.val;
      atualizarCamposAuth(btn.dataset.val);
    }, options);

    document.getElementById('status-codes-wrap')?.addEventListener('click', (event) => {
      if (event.target.classList.contains('sc-remove')) {
        event.target.closest('.status-code-tag')?.remove();
      }
    }, options);

    document.getElementById('status-codes-wrap')?.addEventListener('keydown', (event) => {
      if (!event.target.classList.contains('sc-input')) return;
      if (event.key === 'Enter' || event.key === ',' || event.key === ' ') {
        event.preventDefault();
        adicionarStatusCode(event.target.value);
      }
    }, options);

    document.getElementById('status-codes-wrap')?.addEventListener('focusout', (event) => {
      if (event.target.classList.contains('sc-input') && event.target.value.trim()) {
        adicionarStatusCode(event.target.value);
      }
    }, options);

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && document.getElementById('add-modal-backdrop')?.classList.contains('visivel')) {
        fecharModalAdd();
      }
    }, options);
  }

  function registrarListenersModais() {
    controladorAbort = new AbortController();
    const options = { signal: controladorAbort.signal };

    registrarListenersModalAdd(options);
    document.getElementById('btn-confirmar-delete')?.addEventListener('click', submeterRemover, options);

    document.getElementById('lista-servicos')?.addEventListener('click', (event) => {
      const mensal = event.target.closest('.month-chart-btn');
      if (mensal) {
        const id = mensal.dataset.id;
        carregarHistoricoMonitor(id, null, 'mes').then(() => {
          detalhesAbertos.add(String(id));
          renderizarListaServicos();
          renderizarGraficoQuandoVisivel(id);
        }).catch(erro => mostrarToast(erro.message));
        return;
      }
      const expandir = event.target.closest('.expand-btn');
      if (expandir) {
        alternarDetalhes(expandir.dataset.id);
        return;
      }

      const barraDia = event.target.closest('.bar-seg[data-id][data-data]');
      if (barraDia) {
        carregarHistoricoMonitor(barraDia.dataset.id, barraDia.dataset.data)
          .then(() => {
            renderizarListaServicos();
            renderizarGraficoQuandoVisivel(barraDia.dataset.id);
          })
          .catch((erro) => mostrarToast(erro.message));
        return;
      }

      const copiarMonitor = event.target.closest('.copy-monitor-btn');
      if (copiarMonitor) {
        copiarUrlMonitor(copiarMonitor.dataset.id);
        return;
      }

      const editar = event.target.closest('.editar-btn');
      if (editar) {
        abrirModalEditar(editar.dataset.id);
        return;
      }

      const remover = event.target.closest('.remover-btn');
      if (remover) {
        abrirModalRemover(remover.dataset.id);
        return;
      }

    }, options);
  }

  async function iniciarMonitores() {
    destruirMonitores();

    try {
      await carregarMonitores();
      renderizarTudo();
      iniciarContagemBackend();
      iniciarAtualizacaoSilenciosa();
      registrarListenersModais();
    } catch (erro) {
      mostrarToast(erro.message);
    }
  }

  function destruirMonitores() {
    clearInterval(timerCountdown);
    timerCountdown = null;
    clearInterval(timerBackendCountdown);
    timerBackendCountdown = null;
    clearInterval(cronExpiryTimer);
    cronExpiryTimer = null;

    Object.values(instanciasChart).forEach((chart) => {
      try { chart.destroy(); } catch (_) {}
    });
    instanciasChart = {};

    if (controladorAbort) {
      controladorAbort.abort();
      controladorAbort = null;
    }

    countdown = FRONTEND_REFRESH_SECONDS;
    backendCountdown = BACKEND_CHECK_SECONDS;
  }

  window.iniciarMonitores = iniciarMonitores;
  window.destruirMonitores = destruirMonitores;
  window.topbarMonitores = topbarMonitores;
})();
