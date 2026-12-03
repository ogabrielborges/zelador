/* ============================================================
   /js/relatorios.js
   Controlador da tela de Relatórios.

   Exporta para navegacao.js:
     · window.topbarRelatorios(container)
     · window.iniciarRelatorios()
     · window.destruirRelatorios()

   Geração de PDF via jsPDF + html2canvas (CDN no index.html):
     <script src="https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js" defer></script>
     <script src="https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js" defer></script>
   ============================================================ */

(function () {
  'use strict';

  const API = window.getApiUrl('/reports/overview');

  let _ac           = null;
  let _grafUptime   = null;
  let _grafDonut    = null;
  let _grafLatencia = null;
  let _periodoAtivo = 7;
  let _monitorAtivo = 'todos';
  let _dadosRelatorio = _estadoRelatorioVazio();

  function _estadoRelatorioVazio() {
    return {
      periodo: 7,
      monitoresDisponiveis: [],
      monitoresFiltrados: [],
      incidentes: [],
      uptimePorMonitor: {},
      latenciaPorMonitor: {},
      incPorMonitor: {},
      uptimeMedio: 100,
      totalIncidentes: 0,
      latenciaMedia: 0,
      minutosQueda: 0,
      serieUptime: { labels: [], valores: [] },
      serieLatencia: { labels: [], valores: [] }
    };
  }

  function _obterToken() {
    return localStorage.getItem('zelador_auth');
  }

  async function _apiFetch(opcoes) {
    var token = _obterToken();
    var cabecalhos = { 'Content-Type': 'application/json' };
    if (token) cabecalhos.Authorization = 'Bearer ' + token;

    var res = await fetch(API + '?periodo=' + encodeURIComponent(String(_periodoAtivo)) + '&monitor=' + encodeURIComponent(String(_monitorAtivo || 'todos')), {
      ...(opcoes || {}),
      headers: { ...cabecalhos, ...((opcoes && opcoes.headers) || {}) },
      signal: _ac && _ac.signal
    });

    var dados = await res.json().catch(function () { return {}; });

    if (res.status === 401) {
      localStorage.removeItem('zelador_auth');
      localStorage.removeItem('zelador_user');
      window.location.href = 'auth.html';
      throw new Error('Sessao expirada.');
    }

    if (!res.ok) throw new Error(dados.erro || 'Erro ao carregar relatorio.');
    return dados;
  }

  function _normalizarArray(arr) {
    return Array.isArray(arr) ? arr : [];
  }

  function _popularSelectMonitores(monitores) {
    var select = document.getElementById('rel-filtro-monitor');
    if (!select) return;

    var valorAnterior = _monitorAtivo || select.value || 'todos';
    var opcoes = ['<option value="todos">Todos os monitores</option>'];

    _normalizarArray(monitores).forEach(function (monitor) {
      opcoes.push('<option value="' + _esc(monitor.id) + '">' + _esc(monitor.nome) + '</option>');
    });

    select.innerHTML = opcoes.join('');
    var existeOpcao = Array.from(select.options).some(function (option) {
      return option.value === valorAnterior;
    });
    select.value = existeOpcao ? valorAnterior : 'todos';
    _monitorAtivo = select.value;
    _renderizarDropdownMonitorRelatorios();
  }

  function _obterMonitorPorId(dados, monitorId) {
    return _normalizarArray(dados && dados.monitoresDisponiveis).find(function (monitor) {
      return String(monitor.id) === String(monitorId);
    }) || null;
  }

  function _incidentePertenceMonitor(incidente, monitor) {
    if (!incidente || !monitor) return false;
    return String(incidente.monitor) === String(monitor.id) || String(incidente.monitor_nome || '') === String(monitor.nome);
  }

  async function _carregarRelatorio() {
    try {
      var dados = await _apiFetch({ method: 'GET' });
      if (!dados || typeof dados !== 'object') dados = _estadoRelatorioVazio();

      _dadosRelatorio = {
        ..._estadoRelatorioVazio(),
        ...dados,
        periodo: Number(dados.periodo || _periodoAtivo),
        monitoresDisponiveis: _normalizarArray(dados.monitoresDisponiveis),
        monitoresFiltrados: _normalizarArray(dados.monitoresFiltrados),
        incidentes: _normalizarArray(dados.incidentes).map(function (inc) {
          return {
            ...inc,
            inicio: Number(inc.inicio) || Date.now(),
            duracao: Number(inc.duracao) || 0,
            recuperacao: Number(inc.recuperacao) || 0
          };
        }),
        serieUptime: {
          labels: _normalizarArray(dados.serieUptime && dados.serieUptime.labels),
          valores: _normalizarArray(dados.serieUptime && dados.serieUptime.valores)
        },
        serieLatencia: {
          labels: _normalizarArray(dados.serieLatencia && dados.serieLatencia.labels),
          valores: _normalizarArray(dados.serieLatencia && dados.serieLatencia.valores)
        }
      };

      _popularSelectMonitores(_dadosRelatorio.monitoresDisponiveis);
      _renderizarTudo();
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      _dadosRelatorio = _estadoRelatorioVazio();
      _popularSelectMonitores([]);
      _renderizarTudo();
      if (window.mostrarToast) window.mostrarToast(e.message || 'Erro ao carregar relatorios.');
    }
  }

  function _renderizarDropdownMonitorRelatorios() {
    var select = document.getElementById('rel-filtro-monitor');
    var wrap = document.querySelector('.rel-monitor-select-wrap');
    if (!select || !wrap) return;

    var host = document.getElementById('rel-monitor-dropdown-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'rel-monitor-dropdown-host';
      host.className = 'inc-filtro-dropdown rel-monitor-dropdown-host';
      wrap.appendChild(host);
    }

    host.innerHTML = `
      <button type="button" class="inc-filtro-btn rel-monitor-dropdown-btn" id="btn-rel-monitor-dropdown">
        <span data-role="label">${_esc(select.options[select.selectedIndex]?.textContent || 'Todos os monitores')}</span>
        <svg class="inc-filtro-chevron" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
          <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
      </button>
      <div class="inc-filtro-menu inc-filtro-menu--full" id="menu-rel-monitor-dropdown">
        ${Array.from(select.options).map(function (option) {
          return '<div class="inc-filtro-opt' + (option.selected ? ' ativo' : '') + '" data-valor="' + _esc(option.value) + '">' +
            _esc(option.textContent) +
          '</div>';
        }).join('')}
      </div>`;

    select.classList.add('select-native-hidden');
  }

  function _alternarDropdownMonitorRelatorios() {
    var host = document.getElementById('rel-monitor-dropdown-host');
    if (!host) return;
    host.classList.toggle('aberto');
  }

  function _fecharDropdownMonitorRelatorios() {
    var host = document.getElementById('rel-monitor-dropdown-host');
    if (host) host.classList.remove('aberto');
  }

  function _selecionarDropdownMonitorRelatorios(valor) {
    var select = document.getElementById('rel-filtro-monitor');
    var host = document.getElementById('rel-monitor-dropdown-host');
    if (!select || !host) return;

    select.value = valor;
    _monitorAtivo = valor;

    host.querySelectorAll('.inc-filtro-opt').forEach(function (opt) {
      opt.classList.toggle('ativo', opt.dataset.valor === valor);
    });

    var label = host.querySelector('[data-role="label"]');
    if (label) {
      var selecionado = select.options[select.selectedIndex];
      label.textContent = selecionado ? selecionado.textContent : 'Todos os monitores';
    }

    _fecharDropdownMonitorRelatorios();
    _carregarRelatorio();
  }


  /* ── TOPBAR ──────────────────────────────────────────────── */
  window.topbarRelatorios = function (el) {
    el.innerHTML = `
      <button class="btn-topbar btn-secondary" id="btn-rel-resumido">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
             stroke="currentColor" stroke-width="2.5"
             stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
          <line x1="16" y1="13" x2="8" y2="13"/>
          <line x1="16" y1="17" x2="8" y2="17"/>
          <polyline points="10 9 9 9 8 9"/>
        </svg>
        PDF Resumido
      </button>
      <button class="btn-topbar btn-secondary" id="btn-rel-detalhado">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
             stroke="currentColor" stroke-width="2.5"
             stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2"/>
          <line x1="3" y1="9" x2="21" y2="9"/>
          <line x1="3" y1="15" x2="21" y2="15"/>
          <line x1="9" y1="3" x2="9" y2="21"/>
        </svg>
        PDF Detalhado
      </button>
      <button class="btn-topbar btn-ghost" id="btn-rel-csv">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
             stroke="currentColor" stroke-width="2.5"
             stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
          <polyline points="7 10 12 15 17 10"/>
          <line x1="12" y1="15" x2="12" y2="3"/>
        </svg>
        CSV
      </button>
      <button class="btn-logout" id="btn-rel-sair" title="Sair">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none"
             stroke="currentColor" stroke-width="2.5"
             stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
          <polyline points="16 17 21 12 16 7"/>
          <line x1="21" y1="12" x2="9" y2="12"/>
        </svg>
      </button>`;
  };

  /* ── INICIALIZAÇÃO ───────────────────────────────────────── */
  window.iniciarRelatorios = function () {
    window.destruirRelatorios();
    _ac = new AbortController();
    const { signal } = _ac;

    _bind('btn-rel-csv',       _exportarCSV,           signal);
    _bind('btn-rel-resumido',  _gerarPDFResumido,      signal);
    _bind('btn-rel-detalhado', _gerarPDFDetalhado,     signal);

    document.querySelectorAll('.rel-periodo-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.rel-periodo-btn')
          .forEach(function (b) { b.classList.remove('ativo'); });
        btn.classList.add('ativo');
        _periodoAtivo = parseInt(btn.dataset.periodo, 10);
        _carregarRelatorio();
      }, { signal });
    });

    const sel = document.getElementById('rel-filtro-monitor');
    if (sel) sel.addEventListener('change', function () {
      _monitorAtivo = this.value;
      _carregarRelatorio();
    }, { signal });

    _renderizarDropdownMonitorRelatorios();

    var wrap = document.querySelector('.rel-monitor-select-wrap');
    if (wrap) {
      wrap.addEventListener('click', function (e) {
        if (e.target.closest('#btn-rel-monitor-dropdown')) {
          e.stopPropagation();
          _alternarDropdownMonitorRelatorios();
          return;
        }

        var opt = e.target.closest('#menu-rel-monitor-dropdown .inc-filtro-opt');
        if (!opt) return;
        _selecionarDropdownMonitorRelatorios(opt.dataset.valor);
      }, { signal });
    }

    document.addEventListener('click', function (e) {
      if (!e.target.closest('#rel-monitor-dropdown-host')) _fecharDropdownMonitorRelatorios();
    }, { signal });

    _renderizarTudo();
    _carregarRelatorio();
    console.log('[relatorios] Tela inicializada.');
  };

  /* ── DESTRUIÇÃO ──────────────────────────────────────────── */
  window.destruirRelatorios = function () {
    if (_ac)           { _ac.abort(); _ac = null; }
    if (_grafUptime)   { _grafUptime.destroy();   _grafUptime   = null; }
    if (_grafDonut)    { _grafDonut.destroy();     _grafDonut    = null; }
    if (_grafLatencia) { _grafLatencia.destroy();  _grafLatencia = null; }
    console.log('[relatorios] Tela destruída.');
  };

  /* ══════════════════════════════════════════════════════════
     RENDER PRINCIPAL
  ══════════════════════════════════════════════════════════ */
  function _renderizarTudo() {
    var d = _calcularDados();
    _renderizarMetricas(d);
    _renderizarGraficoUptime(d);
    _renderizarGraficoDonut(d);
    _renderizarGraficoLatencia(d);
    _renderizarIncidentes(d);
    _renderizarTabelaSLA(d);
  }

  /* ── CÁLCULO ─────────────────────────────────────────────── */
  function _calcularDados() {
    return _dadosRelatorio || _estadoRelatorioVazio();
  }

  /* ?????? M??TRICAS ────────────────────────────────────────────── */
  function _renderizarMetricas(d) {
    var el = document.getElementById('rel-metricas-grid');
    if (!el) return;
    var uCls   = d.uptimeMedio >= 99.9 ? 'positivo' : d.uptimeMedio >= 99 ? 'neutro' : 'negativo';
    var uDelta = d.uptimeMedio >= 99.9 ? '▲ Excelente' : d.uptimeMedio >= 99 ? '▲ Bom' : '▼ Atenção';
    var lCls   = d.latenciaMedia < 200 ? 'positivo' : d.latenciaMedia < 500 ? 'neutro' : 'negativo';
    var lDelta = d.latenciaMedia < 200 ? '▲ Excelente' : d.latenciaMedia < 500 ? '— Aceitável' : '▼ Elevada';

    el.innerHTML = `
      <div class="rel-metrica-card">
        <div class="rel-metrica-topo">
          <div class="rel-metrica-label">Uptime Médio</div>
          <div class="rel-metrica-icone verde">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
          </div>
        </div>
        <div class="rel-metrica-valor">${d.uptimeMedio}<span>%</span></div>
        <div class="rel-metrica-delta ${uCls}">${uDelta}</div>
      </div>
      <div class="rel-metrica-card">
        <div class="rel-metrica-topo">
          <div class="rel-metrica-label">Incidentes</div>
          <div class="rel-metrica-icone vermelho">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          </div>
        </div>
        <div class="rel-metrica-valor">${d.totalIncidentes}<span>ocorrências</span></div>
        <div class="rel-metrica-delta ${d.totalIncidentes === 0 ? 'positivo' : 'negativo'}">${d.totalIncidentes === 0 ? '▲ Nenhum incidente' : '▼ No período'}</div>
      </div>
      <div class="rel-metrica-card">
        <div class="rel-metrica-topo">
          <div class="rel-metrica-label">Latência Média</div>
          <div class="rel-metrica-icone roxo">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          </div>
        </div>
        <div class="rel-metrica-valor">${d.latenciaMedia}<span>ms</span></div>
        <div class="rel-metrica-delta ${lCls}">${lDelta}</div>
      </div>
      <div class="rel-metrica-card">
        <div class="rel-metrica-topo">
          <div class="rel-metrica-label">Tempo de Queda</div>
          <div class="rel-metrica-icone amarelo">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
          </div>
        </div>
        <div class="rel-metrica-valor">${_formatarMin(d.minutosQueda)}</div>
        <div class="rel-metrica-delta ${d.minutosQueda === 0 ? 'positivo' : 'negativo'}">${d.minutosQueda === 0 ? '▲ Sem interrupções' : '▼ Total acumulado'}</div>
      </div>`;
  }

  /* ── GRÁFICO UPTIME ──────────────────────────────────────── */
  function _renderizarGraficoUptime(d) {
    var canvas = document.getElementById('rel-grafico-uptime');
    if (!canvas) return;
    if (_grafUptime) { _grafUptime.destroy(); _grafUptime = null; }

    _grafUptime = new Chart(canvas, {
      type: 'line',
      data: {
        labels: d.serieUptime.labels,
        datasets: [{
          label: 'Uptime (%)',
          data: d.serieUptime.valores,
          borderColor: '#5b6af5',
          backgroundColor: 'rgba(91,106,245,.08)',
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          fill: true,
          tension: 0.4,
        }],
      },
      options: _opcoesGraficoLinha('Uptime (%)', function (v) { return v + '%'; }, 100),
    });
  }

  /* ── GRÁFICO DONUT ───────────────────────────────────────── */
  function _renderizarGraficoDonut(d) {
    var canvas = document.getElementById('rel-grafico-donut');
    if (!canvas) return;
    if (_grafDonut) { _grafDonut.destroy(); _grafDonut = null; }

    var minTotais = _periodoAtivo * 24 * 60;
    var minDown   = d.incidentes.filter(function (i) { return i.tipo === 'down'; })
                     .reduce(function (a, i) { return a + i.duracao; }, 0);
    var minWarn   = d.incidentes.filter(function (i) { return i.tipo === 'warn'; })
                     .reduce(function (a, i) { return a + i.duracao; }, 0);
    var minOn     = Math.max(0, minTotais - minDown - minWarn);

    var pOn  = parseFloat(((minOn   / minTotais) * 100).toFixed(1));
    var pDn  = parseFloat(((minDown / minTotais) * 100).toFixed(1));
    var pWn  = parseFloat(((minWarn / minTotais) * 100).toFixed(1));

    var centro = document.getElementById('rel-donut-centro');
    if (centro) {
      centro.innerHTML = `<div class="rel-donut-centro-valor">${pOn}%</div>
        <div class="rel-donut-centro-label">Online</div>`;
    }

    var leg = document.getElementById('rel-donut-legenda');
    if (leg) {
      leg.innerHTML = [
        { label:'Online',    pct: pOn, cor:'#34d863' },
        { label:'Queda',     pct: pDn, cor:'#ff453a' },
        { label:'Degradado', pct: pWn, cor:'#ffcc00' },
      ].map(function (it) {
        return `<div class="rel-donut-leg-item">
          <div class="rel-donut-leg-esq">
            <div class="rel-donut-leg-cor" style="background:${it.cor}"></div>${it.label}
          </div>
          <div class="rel-donut-leg-pct">${it.pct}%</div>
        </div>`;
      }).join('');
    }

    _grafDonut = new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: ['Online','Queda','Degradado'],
        datasets: [{
          data: [pOn, pDn, pWn],
          backgroundColor: ['rgba(52,216,99,.85)','rgba(255,69,58,.85)','rgba(255,204,0,.85)'],
          borderColor:     ['rgba(52,216,99,.3)', 'rgba(255,69,58,.3)', 'rgba(255,204,0,.3)'],
          borderWidth: 1,
          hoverOffset: 6,
        }],
      },
      options: {
        responsive: true, maintainAspectRatio: true, cutout: '68%',
        plugins: {
          legend: { display: false },
          tooltip: _tooltipBase(function (ctx) { return ' ' + ctx.parsed.toFixed(1) + '%'; }),
        },
      },
    });
  }

  /* ── GRÁFICO LATÊNCIA ────────────────────────────────────── */
  function _renderizarGraficoLatencia(d) {
    var canvas = document.getElementById('rel-grafico-latencia');
    if (!canvas) return;
    if (_grafLatencia) { _grafLatencia.destroy(); _grafLatencia = null; }

    var badge = document.getElementById('rel-latencia-badge');
    if (badge) badge.textContent = d.latenciaMedia + ' ms';

    _grafLatencia = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: d.serieLatencia.labels,
        datasets: [{
          label: 'Latência (ms)',
          data: d.serieLatencia.valores,
          backgroundColor: function (ctx) {
            var v = ctx.raw;
            return v < 200 ? 'rgba(52,216,99,.6)' : v < 500 ? 'rgba(255,204,0,.6)' : 'rgba(255,69,58,.6)';
          },
          borderColor: function (ctx) {
            var v = ctx.raw;
            return v < 200 ? 'rgba(52,216,99,.9)' : v < 500 ? 'rgba(255,204,0,.9)' : 'rgba(255,69,58,.9)';
          },
          borderWidth: 1,
          borderRadius: 4,
        }],
      },
      options: _opcoesGraficoLinha('Latência (ms)', function (v) { return v + 'ms'; }, null, 'bar'),
    });
  }

  /* ── INCIDENTES (com tempo de recuperação) ───────────────── */
  function _renderizarIncidentes(d) {
    var lista = document.getElementById('rel-inc-lista');
    var total = document.getElementById('rel-inc-total');
    if (!lista) return;
    if (total) total.textContent = d.incidentes.length;

    if (!d.incidentes.length) {
      lista.innerHTML = `<div class="rel-inc-vazio">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>
        </svg>
        Nenhum incidente no período</div>`;
      return;
    }

    lista.innerHTML = d.incidentes.map(function (inc) {
      var mon     = _obterMonitorPorId(d, inc.monitor);
      var nomeMon = inc.monitor_nome || (mon ? mon.nome : inc.monitor);
      var dtStr   = new Date(inc.inicio).toLocaleDateString('pt-BR', { day:'2-digit', month:'short' });
      var corDot  = inc.tipo === 'down' ? 'vermelho' : 'amarelo';
      var tRecTag = `<span class="rel-inc-recuperacao" title="Tempo de recuperação">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
          </svg>
          Recuperação: ${_formatarMin(inc.recuperacao)}
        </span>`;

      return `<div class="rel-inc-item">
        <div class="rel-inc-dot ${corDot}"></div>
        <div class="rel-inc-info">
          <div class="rel-inc-titulo">${_esc(inc.titulo)}</div>
          <div class="rel-inc-meta">
            <span>${nomeMon}</span>
            <span>${dtStr}</span>
          </div>
          <div class="rel-inc-tags">
            <div class="rel-inc-duracao">${_formatarMin(inc.duracao)} de queda</div>
            ${tRecTag}
          </div>
        </div>
      </div>`;
    }).join('');
  }

  /* ── TABELA SLA ──────────────────────────────────────────── */
  function _renderizarTabelaSLA(d) {
    var corpo  = document.getElementById('rel-tabela-corpo');
    var legPer = document.getElementById('rel-sla-periodo');
    if (!corpo) return;
    if (legPer) legPer.textContent = 'Últimos ' + _periodoAtivo + ' dias';

    if (!d.monitoresFiltrados.length) {
      corpo.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:28px;color:var(--texto-dim);font-size:13px;">Nenhum monitor encontrado</td></tr>`;
      return;
    }

    corpo.innerHTML = d.monitoresFiltrados.map(function (mon) {
      var uptime  = d.uptimePorMonitor[mon.id] ?? 100;
      var lat     = d.latenciaPorMonitor[mon.id] ?? [];
      var latMed  = lat.length ? Math.round(lat.reduce(function (a, b) { return a + b; }, 0) / lat.length) : 0;
      var inc     = d.incPorMonitor[mon.id] ?? 0;
      var minQ    = d.incidentes.filter(function (i) { return _incidentePertenceMonitor(i, mon); })
                     .reduce(function (a, i) { return a + i.duracao; }, 0);
      var uCls    = uptime >= 99.9 ? 'excelente' : uptime >= 99 ? 'bom' : 'ruim';
      var sCls    = mon.status === 'up' ? 'up' : mon.status === 'warn' ? 'warn' : 'down';
      var sLbl    = mon.status === 'up' ? 'Online' : mon.status === 'warn' ? 'Degradado' : 'Offline';

      return `<tr>
        <td><div class="rel-tab-monitor"><div class="rel-tab-dot ${sCls}"></div><div class="rel-tab-nome">${_esc(mon.nome)}</div></div></td>
        <td><span class="rel-tab-tipo">${mon.tipo}</span></td>
        <td><span class="rel-tab-uptime ${uCls}">${uptime}%</span></td>
        <td><span class="rel-tab-latencia">${latMed} ms</span></td>
        <td><span class="rel-tab-inc ${inc > 0 ? 'tem-inc' : ''}">${inc}</span></td>
        <td><span class="rel-tab-queda">${_formatarMin(minQ)}</span></td>
        <td><span class="rel-tab-status-badge ${sCls}">
          <svg width="7" height="7" viewBox="0 0 8 8"><circle cx="4" cy="4" r="4" fill="currentColor"/></svg>
          ${sLbl}
        </span></td>
      </tr>`;
    }).join('');
  }

  /* ══════════════════════════════════════════════════════════
     PDF RESUMIDO
     Uptime e downtime por monitor + sumário geral.
     Gerado com jsPDF (texto puro, sem imagens de canvas).
  ══════════════════════════════════════════════════════════ */
  function _gerarPDFResumido() {
    if (typeof window.jspdf === 'undefined' && typeof window.jsPDF === 'undefined') {
      if (window.mostrarToast) window.mostrarToast('jsPDF não carregado. Adicione o CDN no index.html.');
      return;
    }

    var d    = _calcularDados();
    var jsPDF = window.jspdf ? window.jspdf.jsPDF : window.jsPDF;
    var doc  = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    var larg = 210; // A4
    var alt  = 297;
    var marg = 18;
    var y    = 0;

    /* Paleta */
    var COR_ROXO   = [91, 106, 245];
    var COR_VERDE  = [52, 216, 99];
    var COR_VERM   = [255, 69, 58];
    var COR_AMAR   = [255, 204, 0];
    var COR_CINZA  = [120, 130, 160];
    var COR_TEXTO  = [30, 35, 60];
    var COR_FUNDO  = [245, 246, 252];
    var COR_BORDA  = [220, 224, 240];

    function nova_pagina() {
      doc.addPage();
      _cabecalhoPDF(doc, larg, marg, COR_ROXO, COR_CINZA, _periodoAtivo);
      _rodapePDF(doc, larg, alt, marg, COR_CINZA);
      y = 38;
    }

    function checar_espaco(altura) {
      if (y + altura > alt - 24) nova_pagina();
    }

    /* ── Capa / Cabeçalho ── */
    /* Faixa roxa superior */
    doc.setFillColor(COR_ROXO[0], COR_ROXO[1], COR_ROXO[2]);
    doc.rect(0, 0, larg, 42, 'F');

    /* Logo texto */
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(22);
    doc.text('zelador', marg, 18);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text('.me', marg + 38, 18);

    /* Título do relatório */
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('Relatório de Disponibilidade', larg - marg, 15, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text('Resumido  ·  Últimos ' + _periodoAtivo + ' dias', larg - marg, 22, { align: 'right' });
    doc.text('Gerado em ' + new Date().toLocaleDateString('pt-BR', { day:'2-digit', month:'long', year:'numeric' }), larg - marg, 29, { align: 'right' });
    doc.text('zelador.me', larg - marg, 36, { align: 'right' });

    y = 56;

    /* ── Bloco de métricas 2×2 ── */
    var metricas = [
      { label: 'Uptime Médio',   valor: d.uptimeMedio + '%',          cor: COR_VERDE },
      { label: 'Incidentes',     valor: String(d.totalIncidentes),     cor: d.totalIncidentes === 0 ? COR_VERDE : COR_VERM },
      { label: 'Latência Média', valor: d.latenciaMedia + ' ms',       cor: COR_ROXO },
      { label: 'Tempo de Queda', valor: _formatarMin(d.minutosQueda),  cor: d.minutosQueda === 0 ? COR_VERDE : COR_AMAR },
    ];

    var boxW = (larg - marg * 2 - 10) / 2;
    var boxH = 22;
    var col  = [marg, marg + boxW + 10];

    metricas.forEach(function (m, idx) {
      var cx = col[idx % 2];
      var cy = y + Math.floor(idx / 2) * (boxH + 6);

      doc.setFillColor(COR_FUNDO[0], COR_FUNDO[1], COR_FUNDO[2]);
      doc.roundedRect(cx, cy, boxW, boxH, 3, 3, 'F');
      doc.setDrawColor(COR_BORDA[0], COR_BORDA[1], COR_BORDA[2]);
      doc.setLineWidth(0.3);
      doc.roundedRect(cx, cy, boxW, boxH, 3, 3, 'S');

      /* Linha colorida lateral */
      doc.setFillColor(m.cor[0], m.cor[1], m.cor[2]);
      doc.roundedRect(cx, cy, 3, boxH, 1.5, 1.5, 'F');

      doc.setTextColor(COR_CINZA[0], COR_CINZA[1], COR_CINZA[2]);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.text(m.label.toUpperCase(), cx + 8, cy + 8);

      doc.setTextColor(COR_TEXTO[0], COR_TEXTO[1], COR_TEXTO[2]);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.text(m.valor, cx + 8, cy + 17);
    });

    y += 2 * (boxH + 6) + 12;

    /* ── Tabela SLA por monitor ── */
    _tituloSecao(doc, 'SLA por Monitor', marg, y, COR_ROXO, larg);
    y += 10;

    var colunas = ['Monitor', 'Tipo', 'Uptime', 'Latência Média', 'Incidentes', 'Queda Total'];
    var largCols = [48, 26, 22, 30, 24, 26];

    /* Cabeçalho */
    doc.setFillColor(COR_ROXO[0], COR_ROXO[1], COR_ROXO[2]);
    doc.rect(marg, y, larg - marg * 2, 8, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    var xc = marg + 3;
    colunas.forEach(function (c, i) {
      doc.text(c, xc, y + 5.5);
      xc += largCols[i];
    });
    y += 8;

    /* Linhas */
    d.monitoresFiltrados.forEach(function (mon, rowIdx) {
      checar_espaco(9);
      var uptime = d.uptimePorMonitor[mon.id] ?? 100;
      var lat    = d.latenciaPorMonitor[mon.id] ?? [];
      var latM   = lat.length ? Math.round(lat.reduce(function (a, b) { return a + b; }, 0) / lat.length) : 0;
      var inc    = d.incPorMonitor[mon.id] ?? 0;
      var minQ   = d.incidentes.filter(function (i) { return _incidentePertenceMonitor(i, mon); })
                    .reduce(function (a, i) { return a + i.duracao; }, 0);

      var cor = rowIdx % 2 === 0 ? COR_FUNDO : [255, 255, 255];
      doc.setFillColor(cor[0], cor[1], cor[2]);
      doc.rect(marg, y, larg - marg * 2, 9, 'F');

      /* Ponto de status colorido */
      var sCor = mon.status === 'up' ? COR_VERDE : mon.status === 'warn' ? COR_AMAR : COR_VERM;
      doc.setFillColor(sCor[0], sCor[1], sCor[2]);
      doc.circle(marg + 4, y + 4.5, 1.8, 'F');

      doc.setTextColor(COR_TEXTO[0], COR_TEXTO[1], COR_TEXTO[2]);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);

      var linha = [mon.nome, mon.tipo, uptime + '%', latM + ' ms', String(inc), _formatarMin(minQ)];
      xc = marg + 8;
      linha.forEach(function (v, i) {
        doc.text(String(v), xc - (i === 0 ? 0 : 0), y + 6);
        xc += largCols[i];
      });

      /* Borda inferior */
      doc.setDrawColor(COR_BORDA[0], COR_BORDA[1], COR_BORDA[2]);
      doc.setLineWidth(0.2);
      doc.line(marg, y + 9, larg - marg, y + 9);
      y += 9;
    });

    y += 14;

    /* ── Lista de incidentes ── */
    if (d.incidentes.length) {
      checar_espaco(20);
      _tituloSecao(doc, 'Incidentes no Período', marg, y, COR_ROXO, larg);
      y += 10;

      /* Cabeçalho */
      doc.setFillColor(COR_ROXO[0], COR_ROXO[1], COR_ROXO[2]);
      doc.rect(marg, y, larg - marg * 2, 8, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      var incCols  = ['Data', 'Monitor', 'Título', 'Duração', 'Recuperação'];
      var incLargs = [20, 36, 52, 22, 26];
      xc = marg + 3;
      incCols.forEach(function (c, i) { doc.text(c, xc, y + 5.5); xc += incLargs[i]; });
      y += 8;

      d.incidentes.forEach(function (inc, rowIdx) {
        checar_espaco(9);
        var mon  = _obterMonitorPorId(d, inc.monitor);
        var dtS  = new Date(inc.inicio).toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit', year:'2-digit' });
        var cor  = rowIdx % 2 === 0 ? COR_FUNDO : [255, 255, 255];
        doc.setFillColor(cor[0], cor[1], cor[2]);
        doc.rect(marg, y, larg - marg * 2, 9, 'F');

        /* Ponto tipo */
        var pCor = inc.tipo === 'down' ? COR_VERM : COR_AMAR;
        doc.setFillColor(pCor[0], pCor[1], pCor[2]);
        doc.circle(marg + 4, y + 4.5, 1.8, 'F');

        doc.setTextColor(COR_TEXTO[0], COR_TEXTO[1], COR_TEXTO[2]);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);

        var tituloTrunc = inc.titulo.length > 28 ? inc.titulo.substring(0, 26) + '…' : inc.titulo;
        var linha = [dtS, inc.monitor_nome || (mon ? mon.nome : inc.monitor), tituloTrunc, _formatarMin(inc.duracao), _formatarMin(inc.recuperacao)];
        xc = marg + 8;
        linha.forEach(function (v, i) { doc.text(String(v), xc, y + 6); xc += incLargs[i]; });

        doc.setDrawColor(COR_BORDA[0], COR_BORDA[1], COR_BORDA[2]);
        doc.setLineWidth(0.2);
        doc.line(marg, y + 9, larg - marg, y + 9);
        y += 9;
      });
    }

    /* ── Rodapé primeira página ── */
    _rodapePDF(doc, larg, alt, marg, COR_CINZA);

    doc.save('zelador-resumido-' + _periodoAtivo + 'd.pdf');
    if (window.mostrarToast) window.mostrarToast('PDF Resumido gerado!');
  }

  /* ══════════════════════════════════════════════════════════
     PDF DETALHADO
     Captura os gráficos via html2canvas + monta o doc completo.
  ══════════════════════════════════════════════════════════ */
  async function _gerarPDFDetalhado() {
    var jsPDFLib = window.jspdf ? window.jspdf.jsPDF : window.jsPDF;
    if (typeof jsPDFLib === 'undefined') {
      if (window.mostrarToast) window.mostrarToast('jsPDF não carregado. Adicione o CDN no index.html.');
      return;
    }
    if (typeof html2canvas === 'undefined') {
      if (window.mostrarToast) window.mostrarToast('html2canvas não carregado. Adicione o CDN no index.html.');
      return;
    }

    if (window.mostrarToast) window.mostrarToast('Gerando PDF Detalhado…');

    var d    = _calcularDados();
    var doc  = new jsPDFLib({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    var larg = 210;
    var alt  = 297;
    var marg = 18;
    var y    = 0;

    var COR_ROXO  = [91, 106, 245];
    var COR_VERDE = [52, 216, 99];
    var COR_VERM  = [255, 69, 58];
    var COR_AMAR  = [255, 204, 0];
    var COR_CINZA = [120, 130, 160];
    var COR_TEXTO = [30, 35, 60];
    var COR_FUNDO = [245, 246, 252];
    var COR_BORDA = [220, 224, 240];

    function nova_pagina() {
      doc.addPage();
      _cabecalhoPDF(doc, larg, marg, COR_ROXO, COR_CINZA, _periodoAtivo);
      _rodapePDF(doc, larg, alt, marg, COR_CINZA);
      y = 38;
    }

    function checar_espaco(h) { if (y + h > alt - 24) nova_pagina(); }

    /* ── Capa ── */
    doc.setFillColor(COR_ROXO[0], COR_ROXO[1], COR_ROXO[2]);
    doc.rect(0, 0, larg, 42, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(22);
    doc.text('zelador', marg, 18);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text('.me', marg + 38, 18);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('Relatório de Disponibilidade', larg - marg, 15, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text('Detalhado  ·  Últimos ' + _periodoAtivo + ' dias', larg - marg, 22, { align: 'right' });
    doc.text('Gerado em ' + new Date().toLocaleDateString('pt-BR', { day:'2-digit', month:'long', year:'numeric' }), larg - marg, 29, { align: 'right' });
    doc.text('zelador.me', larg - marg, 36, { align: 'right' });
    _rodapePDF(doc, larg, alt, marg, COR_CINZA);

    y = 56;

    /* ── Métricas ── */
    var metricas = [
      { label:'Uptime Médio',   valor: d.uptimeMedio + '%',         cor: COR_VERDE },
      { label:'Incidentes',     valor: String(d.totalIncidentes),   cor: d.totalIncidentes === 0 ? COR_VERDE : COR_VERM },
      { label:'Latência Média', valor: d.latenciaMedia + ' ms',     cor: COR_ROXO },
      { label:'Tempo de Queda', valor: _formatarMin(d.minutosQueda),cor: d.minutosQueda === 0 ? COR_VERDE : COR_AMAR },
    ];
    var boxW = (larg - marg * 2 - 10) / 2;
    var boxH = 22;
    metricas.forEach(function (m, idx) {
      var cx = idx % 2 === 0 ? marg : marg + boxW + 10;
      var cy = y + Math.floor(idx / 2) * (boxH + 6);
      doc.setFillColor(COR_FUNDO[0], COR_FUNDO[1], COR_FUNDO[2]);
      doc.roundedRect(cx, cy, boxW, boxH, 3, 3, 'F');
      doc.setDrawColor(COR_BORDA[0], COR_BORDA[1], COR_BORDA[2]);
      doc.setLineWidth(0.3);
      doc.roundedRect(cx, cy, boxW, boxH, 3, 3, 'S');
      doc.setFillColor(m.cor[0], m.cor[1], m.cor[2]);
      doc.roundedRect(cx, cy, 3, boxH, 1.5, 1.5, 'F');
      doc.setTextColor(COR_CINZA[0], COR_CINZA[1], COR_CINZA[2]);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.text(m.label.toUpperCase(), cx + 8, cy + 8);
      doc.setTextColor(COR_TEXTO[0], COR_TEXTO[1], COR_TEXTO[2]);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.text(m.valor, cx + 8, cy + 17);
    });
    y += 2 * (boxH + 6) + 12;

    /* ── Captura gráfico de uptime ── */
    checar_espaco(80);
    _tituloSecao(doc, 'Disponibilidade ao Longo do Tempo', marg, y, COR_ROXO, larg);
    y += 8;
    try {
      var canvasUptime = document.getElementById('rel-grafico-uptime');
      if (canvasUptime) {
        var imgUptime = await html2canvas(canvasUptime.parentElement, { backgroundColor: '#0e132a', scale: 2 });
        var imgDataU  = imgUptime.toDataURL('image/png');
        var ratio     = imgUptime.width / imgUptime.height;
        var gW        = larg - marg * 2;
        var gH        = gW / ratio;
        checar_espaco(gH + 6);
        doc.addImage(imgDataU, 'PNG', marg, y, gW, gH);
        y += gH + 10;
      }
    } catch (e) { console.warn('[relatorios] html2canvas uptime:', e); }

    /* ── Captura gráfico donut + latência lado a lado ── */
    checar_espaco(70);
    _tituloSecao(doc, 'Distribuição de Status  ·  Latência Média', marg, y, COR_ROXO, larg);
    y += 8;

    var metadeW = (larg - marg * 2 - 8) / 2;

    try {
      var canvasDonut = document.getElementById('rel-grafico-donut');
      if (canvasDonut) {
        var imgD   = await html2canvas(canvasDonut.closest('.rel-card-donut'), { backgroundColor: '#0e132a', scale: 2 });
        var imgDD  = imgD.toDataURL('image/png');
        var hD     = metadeW / (imgD.width / imgD.height);
        checar_espaco(hD + 4);
        doc.addImage(imgDD, 'PNG', marg, y, metadeW, hD);
      }
    } catch (e) { console.warn('[relatorios] html2canvas donut:', e); }

    try {
      var canvasLat = document.getElementById('rel-grafico-latencia');
      if (canvasLat) {
        var imgL  = await html2canvas(canvasLat.parentElement, { backgroundColor: '#0e132a', scale: 2 });
        var imgLD = imgL.toDataURL('image/png');
        var hL    = metadeW / (imgL.width / imgL.height);
        checar_espaco(hL + 4);
        doc.addImage(imgLD, 'PNG', marg + metadeW + 8, y, metadeW, hL);
        y += Math.max(hL, 60) + 14;
      }
    } catch (e) { console.warn('[relatorios] html2canvas latencia:', e); y += 14; }

    /* ── Tabela SLA por monitor ── */
    checar_espaco(20);
    _tituloSecao(doc, 'SLA por Monitor — Últimos ' + _periodoAtivo + ' dias', marg, y, COR_ROXO, larg);
    y += 10;

    var colunas  = ['Monitor', 'Tipo', 'Uptime', 'Latência', 'Incidentes', 'Queda Total'];
    var largCols = [48, 26, 22, 26, 24, 26];

    doc.setFillColor(COR_ROXO[0], COR_ROXO[1], COR_ROXO[2]);
    doc.rect(marg, y, larg - marg * 2, 8, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    var xc = marg + 3;
    colunas.forEach(function (c, i) { doc.text(c, xc, y + 5.5); xc += largCols[i]; });
    y += 8;

    d.monitoresFiltrados.forEach(function (mon, rowIdx) {
      checar_espaco(9);
      var uptime = d.uptimePorMonitor[mon.id] ?? 100;
      var lat    = d.latenciaPorMonitor[mon.id] ?? [];
      var latM   = lat.length ? Math.round(lat.reduce(function (a, b) { return a + b; }, 0) / lat.length) : 0;
      var inc    = d.incPorMonitor[mon.id] ?? 0;
      var minQ   = d.incidentes.filter(function (i) { return _incidentePertenceMonitor(i, mon); })
                    .reduce(function (a, i) { return a + i.duracao; }, 0);
      var cor    = rowIdx % 2 === 0 ? COR_FUNDO : [255, 255, 255];
      doc.setFillColor(cor[0], cor[1], cor[2]);
      doc.rect(marg, y, larg - marg * 2, 9, 'F');
      var sCor = mon.status === 'up' ? COR_VERDE : mon.status === 'warn' ? COR_AMAR : COR_VERM;
      doc.setFillColor(sCor[0], sCor[1], sCor[2]);
      doc.circle(marg + 4, y + 4.5, 1.8, 'F');
      doc.setTextColor(COR_TEXTO[0], COR_TEXTO[1], COR_TEXTO[2]);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      var linha = [mon.nome, mon.tipo, uptime + '%', latM + ' ms', String(inc), _formatarMin(minQ)];
      xc = marg + 8;
      linha.forEach(function (v, i) { doc.text(String(v), xc, y + 6); xc += largCols[i]; });
      doc.setDrawColor(COR_BORDA[0], COR_BORDA[1], COR_BORDA[2]);
      doc.setLineWidth(0.2);
      doc.line(marg, y + 9, larg - marg, y + 9);
      y += 9;
    });

    y += 14;

    /* ── Incidentes agrupados por monitor, ordem crescente de data ── */
    checar_espaco(20);
    _tituloSecao(doc, 'Incidentes por Monitor (ordem cronológica)', marg, y, COR_ROXO, larg);
    y += 10;

    /* Agrupa e ordena */
    var porMonitor = {};
    d.monitoresFiltrados.forEach(function (m) { porMonitor[m.id] = []; });
    d.incidentes.forEach(function (inc) {
      var monitorChave = d.monitoresFiltrados.find(function (mon) { return _incidentePertenceMonitor(inc, mon); });
      if (monitorChave && porMonitor[monitorChave.id]) porMonitor[monitorChave.id].push(inc);
    });
    Object.keys(porMonitor).forEach(function (mid) {
      porMonitor[mid].sort(function (a, b) { return a.inicio - b.inicio; });
    });

    d.monitoresFiltrados.forEach(function (mon) {
      var lista = porMonitor[mon.id];
      checar_espaco(16);

      /* Subtítulo do monitor */
      doc.setFillColor(235, 237, 250);
      doc.rect(marg, y, larg - marg * 2, 7, 'F');
      doc.setTextColor(COR_ROXO[0], COR_ROXO[1], COR_ROXO[2]);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.text(mon.nome + '  ·  ' + mon.tipo, marg + 4, y + 5);
      y += 7;

      if (!lista.length) {
        checar_espaco(8);
        doc.setTextColor(COR_CINZA[0], COR_CINZA[1], COR_CINZA[2]);
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.5);
        doc.text('Nenhum incidente no período.', marg + 4, y + 5);
        y += 9;
        return;
      }

      /* Cabeçalho mini */
      var iCols  = ['Data', 'Título', 'Tipo', 'Duração', 'Recuperação'];
      var iLargs = [22, 62, 18, 22, 24];
      doc.setFillColor(200, 205, 240);
      doc.rect(marg, y, larg - marg * 2, 6, 'F');
      doc.setTextColor(COR_TEXTO[0], COR_TEXTO[1], COR_TEXTO[2]);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      xc = marg + 3;
      iCols.forEach(function (c, i) { doc.text(c, xc, y + 4.2); xc += iLargs[i]; });
      y += 6;

      lista.forEach(function (inc, rowIdx) {
        checar_espaco(8);
        var dtS  = new Date(inc.inicio).toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit', year:'2-digit' });
        var cor  = rowIdx % 2 === 0 ? COR_FUNDO : [255, 255, 255];
        doc.setFillColor(cor[0], cor[1], cor[2]);
        doc.rect(marg, y, larg - marg * 2, 8, 'F');

        var pCor = inc.tipo === 'down' ? COR_VERM : COR_AMAR;
        doc.setFillColor(pCor[0], pCor[1], pCor[2]);
        doc.circle(marg + 4, y + 4, 1.5, 'F');

        doc.setTextColor(COR_TEXTO[0], COR_TEXTO[1], COR_TEXTO[2]);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        var tipoLabel = inc.tipo === 'down' ? 'Queda' : 'Warn';
        var tTrunc    = inc.titulo.length > 32 ? inc.titulo.substring(0, 30) + '…' : inc.titulo;
        var linha = [dtS, tTrunc, tipoLabel, _formatarMin(inc.duracao), _formatarMin(inc.recuperacao)];
        xc = marg + 8;
        linha.forEach(function (v, i) { doc.text(String(v), xc, y + 5.3); xc += iLargs[i]; });

        doc.setDrawColor(COR_BORDA[0], COR_BORDA[1], COR_BORDA[2]);
        doc.setLineWidth(0.15);
        doc.line(marg, y + 8, larg - marg, y + 8);
        y += 8;
      });

      y += 6;
    });

    doc.save('zelador-detalhado-' + _periodoAtivo + 'd.pdf');
    if (window.mostrarToast) window.mostrarToast('PDF Detalhado gerado!');
  }

  /* ══════════════════════════════════════════════════════════
     EXPORTAR CSV
  ══════════════════════════════════════════════════════════ */
  function _exportarCSV() {
    var d = _calcularDados();
    var linhas = [['Monitor','Tipo','Uptime (%)','Latência Média (ms)','Incidentes','Tempo de Queda']];
    d.monitoresFiltrados.forEach(function (mon) {
      var uptime = d.uptimePorMonitor[mon.id] ?? 100;
      var lat    = d.latenciaPorMonitor[mon.id] ?? [];
      var latM   = lat.length ? Math.round(lat.reduce(function (a, b) { return a + b; }, 0) / lat.length) : 0;
      var inc    = d.incPorMonitor[mon.id] ?? 0;
      var minQ   = d.incidentes.filter(function (i) { return _incidentePertenceMonitor(i, mon); })
                    .reduce(function (a, i) { return a + i.duracao; }, 0);
      linhas.push([mon.nome, mon.tipo, uptime, latM, inc, _formatarMin(minQ)]);
    });
    var csv  = linhas.map(function (l) { return l.join(','); }).join('\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url  = URL.createObjectURL(blob);
    var a    = document.createElement('a');
    a.href   = url; a.download = 'zelador-sla-' + _periodoAtivo + 'd.csv'; a.click();
    URL.revokeObjectURL(url);
    if (window.mostrarToast) window.mostrarToast('CSV exportado!');
  }

  /* ══════════════════════════════════════════════════════════
     HELPERS DE PDF
  ══════════════════════════════════════════════════════════ */
  function _cabecalhoPDF(doc, larg, marg, corRoxo, corCinza, periodo) {
    doc.setFillColor(corRoxo[0], corRoxo[1], corRoxo[2]);
    doc.rect(0, 0, larg, 14, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('zelador.me', marg, 9.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text('Relatório de Disponibilidade · Últimos ' + periodo + ' dias', larg / 2, 9.5, { align: 'center' });
    doc.text(new Date().toLocaleDateString('pt-BR'), larg - marg, 9.5, { align: 'right' });
  }

  function _rodapePDF(doc, larg, alt, marg, corCinza) {
    doc.setDrawColor(corCinza[0], corCinza[1], corCinza[2]);
    doc.setLineWidth(0.3);
    doc.line(marg, alt - 14, larg - marg, alt - 14);
    doc.setTextColor(corCinza[0], corCinza[1], corCinza[2]);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text('zelador.me · Sistema de Monitoramento de Uptime', marg, alt - 9);
    doc.text('Gerado automaticamente a partir dos dados da API', larg - marg, alt - 9, { align: 'right' });
  }

  function _tituloSecao(doc, texto, x, y, corRoxo, larg) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(corRoxo[0], corRoxo[1], corRoxo[2]);
    doc.text(texto, x, y);
    doc.setDrawColor(corRoxo[0], corRoxo[1], corRoxo[2]);
    doc.setLineWidth(0.5);
    doc.line(x, y + 2, larg - x, y + 2);
  }

  /* ══════════════════════════════════════════════════════════
     GERADORES DE SÉRIES TEMPORAIS
  ══════════════════════════════════════════════════════════ */
  function _gerarSerieUptime(dias) {
    var labels = [], valores = [];
    var pontos = Math.min(dias, 30);
    var passo  = dias / pontos;
    for (var i = pontos - 1; i >= 0; i--) {
      var d = new Date(Date.now() - i * passo * 86400000);
      labels.push(d.toLocaleDateString('pt-BR', { day:'2-digit', month:'short' }));
      var base = 98.5 + Math.random() * 1.5;
      var queda = Math.random() < 0.08 ? -(5 + Math.random() * 20) : 0;
      valores.push(parseFloat(Math.max(75, Math.min(100, base + queda)).toFixed(2)));
    }
    return { labels: labels, valores: valores };
  }

  function _gerarSerieLatencia(dias) {
    var labels = [], valores = [];
    var pontos = Math.min(dias, 30);
    var passo  = dias / pontos;
    for (var i = pontos - 1; i >= 0; i--) {
      var d = new Date(Date.now() - i * passo * 86400000);
      labels.push(d.toLocaleDateString('pt-BR', { day:'2-digit', month:'short' }));
      var base = 120 + Math.random() * 80;
      var pico = Math.random() < 0.1 ? (300 + Math.random() * 400) : 0;
      valores.push(Math.round(base + pico));
    }
    return { labels: labels, valores: valores };
  }

  function _latenciaSimulada(id, dias) {
    var vals = [];
    for (var i = 0; i < dias; i++) vals.push(80 + Math.random() * 200);
    return vals;
  }

  /* ══════════════════════════════════════════════════════════
     HELPERS DE CHART.JS
  ══════════════════════════════════════════════════════════ */
  function _tooltipBase(labelFn) {
    return {
      backgroundColor: 'rgba(14,19,42,.95)',
      borderColor: 'rgba(91,106,245,.3)',
      borderWidth: 1,
      titleColor: '#fff',
      bodyColor: 'rgba(160,175,220,.8)',
      padding: 10,
      callbacks: { label: labelFn },
    };
  }

  function _opcoesGraficoLinha(label, tickFn, maxY, tipo) {
    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: _tooltipBase(function (ctx) { return ' ' + tickFn(ctx.parsed.y); }),
      },
      scales: {
        x: {
          grid: tipo === 'bar' ? { display: false } : { color: 'rgba(255,255,255,.04)', drawBorder: false },
          ticks: { color: 'rgba(160,175,220,.5)', font: { family: 'DM Sans', size: 10 }, maxTicksLimit: 8, maxRotation: 0 },
        },
        y: {
          min: 0,
          max: maxY || undefined,
          grid: { color: 'rgba(255,255,255,.04)', drawBorder: false },
          ticks: { color: 'rgba(160,175,220,.5)', font: { family: 'Space Mono', size: 10 }, callback: tickFn },
        },
      },
    };
  }

  /* ══════════════════════════════════════════════════════════
     UTILITÁRIOS
  ══════════════════════════════════════════════════════════ */
  function _diasAtras(n) { return Date.now() - n * 86400000; }

  function _formatarMin(min) {
    if (!min || min === 0) return '0min';
    if (min < 60) return min + 'min';
    var h = Math.floor(min / 60), m = min % 60;
    return h + 'h' + (m > 0 ? ' ' + m + 'min' : '');
  }

  function _esc(str) {
    if (window.esc) return window.esc(str);
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  function _bind(id, fn, signal) {
    var el = document.getElementById(id);
    if (el) el.addEventListener('click', fn, { signal: signal });
  }

})();

