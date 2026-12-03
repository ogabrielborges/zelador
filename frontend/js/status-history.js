(function () {
  'use strict';
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const statusNome = {up: 'Online', warn: 'Lento', down: 'Offline', paused: 'Pausado', 'no-data': 'Sem dados'};
  const cores = {up: '#34d863', warn: '#ffcc00', down: '#ff453a', paused: '#a0afdc'};
  const numero = value => value == null ? null : Number.isFinite(Number(value)) ? Number(value) : null;

  const iconeExpandir = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';

  function grafico(checks, data, largura, mensal = false) {
    const width = Math.max(240, Math.min(960, largura || 960));
    const right = width - 44;
    const pontos = checks.map((item, index) => ({...item, index, latency: numero(item.latency)}));
    const validos = pontos.filter(item => item.latency != null);
    if (!validos.length) return '<p class="status-empty">Sem medições de latência neste dia.</p>';
    const max = Math.max(1, Math.ceil(Math.max(...validos.map(item => item.latency)) * 1.25));
    // Como no painel administrativo, cada consulta ocupa uma posição no eixo X.
    const x = item => 8 + (pontos.length === 1 ? 0.5 : item.index / (pontos.length - 1)) * (right - 8);
    const hora = item => mensal ? item.label : new Date(item.checked_at).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'});
    const inicioLabel = pontos.length > 1 ? hora(pontos[0]) : '';
    const meioLabel = hora(pontos[Math.floor((pontos.length - 1) / 2)]);
    const fimLabel = pontos.length > 1 ? hora(pontos[pontos.length - 1]) : '';
    const y = item => 180 - item.latency / max * 154;
    let trecho = []; const linhas = [];
    function fechar() { if (trecho.length) linhas.push(`<polyline points="${trecho.join(' ')}"/>`); trecho = []; }
    pontos.forEach(item => { if (item.latency == null) fechar(); else trecho.push(`${x(item)},${y(item)}`); }); fechar();
    const circulos = validos.map(item => {
      const hora = mensal ? item.label : new Date(item.checked_at).toLocaleTimeString('pt-BR');
      return `<circle cx="${x(item)}" cy="${y(item)}" r="4" fill="${cores[item.status] || '#a0afdc'}"><title>${esc(hora)} • ${esc(item.latency)} ms • ${esc(statusNome[item.status] || item.status)}</title></circle>`;
    }).join('');
    return `<svg class="status-history-chart" viewBox="0 0 ${width} 220" role="img" aria-label="${mensal ? 'Latência média por dia no mês vigente' : 'Latência por horário em ' + esc(data)}"><g class="status-chart-grid"><path d="M8 26H${right}M8 103H${right}M8 180H${right}"/></g><g class="status-chart-labels"><text x="${width - 4}" y="30" text-anchor="end">${Math.ceil(max)} ms</text><text x="${width - 4}" y="107" text-anchor="end">${Number((max / 2).toFixed(1))} ms</text><text x="${width - 4}" y="184" text-anchor="end">0 ms</text><text x="8" y="208">${esc(inicioLabel)}</text><text x="${(8 + right) / 2}" y="208" text-anchor="middle">${esc(meioLabel)}</text><text x="${right}" y="208" text-anchor="end">${esc(fimLabel)}</text></g><g class="status-chart-line">${linhas.join('')}</g>${circulos}</svg>`;
  }

  window.renderizarMonitoresPublicos = function (monitores) {
    const lista = document.getElementById('status-services-list');
    const total = document.getElementById('status-services-count');
    if (total) total.textContent = `${monitores.length} monitorado${monitores.length === 1 ? '' : 's'}`;
    if (!lista) return;
    lista.replaceChildren();
    if (!monitores.length) { lista.innerHTML = '<div class="status-empty">Nenhum serviço foi marcado como visível nesta página pública.</div>'; return; }
    const legenda = document.createElement('div');
    legenda.className = 'status-monitor-legend';
    legenda.innerHTML = `<div class="status-monitor-legend-title">Tempo de funcionamento <span>Últimos ${monitores[0]?.historico_diario?.length || 30} dias</span></div><div class="status-monitor-legend-items"><span><i class="up"></i>Uptime &gt; 70%</span><span><i class="warn"></i>Uptime 1–70%</span><span><i class="down"></i>Uptime 0%</span><span><i class="no-data"></i>Sem dados</span></div>`;
    lista.append(legenda);
    monitores.forEach((monitor, indice) => {
      const serie = Array.isArray(monitor.historico_diario) ? monitor.historico_diario : [];
      const card = document.createElement('article'); card.className = 'status-service-card';
      const status = Object.hasOwn(statusNome, monitor.current_status) ? monitor.current_status : 'no-data';
      const detalhesId = `status-history-${indice}`;
      card.innerHTML = `
        <div class="status-service-top">
          <div class="status-service-identity"><div class="status-service-dot ${status}"></div>
            <div class="status-service-main"><div class="status-service-name" title="${esc(monitor.name)}">${esc(monitor.name)}</div><div class="status-service-meta">${esc(monitor.type === 'ICMP' ? 'Ping' : monitor.type)}</div></div>
          </div>
          <div class="status-history-scroll"><div class="status-service-bars" style="grid-template-columns:repeat(${Math.max(1, serie.length)},minmax(6px,1fr))">${serie.map(dia => {
        const texto = `${dia.label} • ${dia.sla == null ? 'Sem dados neste dia' : `SLA do dia: ${Number(dia.sla).toFixed(2)}%`} • ${dia.total_checks} consultas`;
        return `<button type="button" class="status-service-bar ${dia.total_checks ? esc(dia.status) : 'no-data'}" data-date="${esc(dia.date)}" title="${esc(texto)}" aria-label="${esc(texto)}" aria-pressed="false"></button>`;
      }).join('')}</div></div>
          <div class="status-service-sla ${monitor.sla_mes_atual == null ? 'no-data' : Number(monitor.sla_mes_atual) <= 0 ? 'down' : Number(monitor.sla_mes_atual) <= 70 ? 'warn' : 'up'}" title="SLA do mês vigente">${monitor.sla_mes_atual == null ? '--' : Number(monitor.sla_mes_atual).toFixed(2) + '%'}</div>
          <div class="status-service-latency">${monitor.current_latency == null ? '--' : esc(monitor.current_latency) + 'ms'}</div>
          <div class="status-service-controls"><button type="button" class="status-action-btn icon-only status-chart-toggle" aria-expanded="false" aria-controls="${detalhesId}" title="Abrir gráfico" aria-label="Abrir gráfico de ${esc(monitor.name)}">${iconeExpandir}</button><button type="button" class="status-action-btn icon-only status-month-toggle" title="Gráfico do mês vigente" aria-label="Gráfico do mês vigente de ${esc(monitor.name)}" aria-pressed="false"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a18 18 0 0 1 0 18 18 18 0 0 1 0-18Z"/></svg></button></div>
        </div>
        <section class="status-history-panel" id="${detalhesId}" hidden><h3 class="status-history-heading"></h3><div class="status-history-content" aria-live="polite"></div></section>`;
      lista.append(card);
      const panel = card.querySelector('.status-history-panel');
      const toggle = card.querySelector('.status-chart-toggle');
      const content = card.querySelector('.status-history-content');
      const monthToggle = card.querySelector('.status-month-toggle');
      let selecionado = serie[serie.length - 1]; let controller = null; let periodoSelecionado = 'dia';
      async function carregar(dia, periodo = 'dia') {
        const mensal = periodo === 'mes';
        periodoSelecionado = periodo;
        monthToggle.setAttribute('aria-pressed', String(mensal));
        if (!dia) return;
        selecionado = dia; controller?.abort(); controller = new AbortController();
        panel.hidden = false; toggle.setAttribute('aria-expanded', 'true'); toggle.title = 'Fechar gráfico'; toggle.setAttribute('aria-label', `Fechar gráfico de ${monitor.name}`);
        card.querySelectorAll('[data-date]').forEach(btn => btn.setAttribute('aria-pressed', String(!mensal && btn.dataset.date === dia.date)));
        card.querySelector('.status-history-heading').textContent = mensal ? 'Mês vigente • Latência média por dia' : `Histórico de ${dia.label}`;
        if (!mensal && !dia.total_checks) { content.innerHTML = '<div class="status-empty">Sem dados neste dia.</div>'; return; }
        content.textContent = 'Carregando histórico…';
        const boot = window.__STATUS_PAGE_BOOT__ || {};
        const url = new URL(window.location.href);
        const slug = boot.slug || url.searchParams.get('slug') || decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '');
        const dominio = boot.dominio || url.searchParams.get('dominio');
        const query = new URLSearchParams(mensal ? {periodo: 'mes'} : {data: dia.date});
        if (dominio) query.set('dominio', dominio); else query.set('slug', slug);
        try {
          const res = await fetch(window.getApiUrl(`/public/status/monitors/${encodeURIComponent(monitor.id)}/historico?${query}`), {signal: controller.signal});
          const dados = await res.json(); if (!res.ok) throw new Error(dados.erro || 'Falha ao carregar histórico.');
          const checks = dados.historico_do_dia || [];
          const resumo = mensal ? dados.resumo_periodo : null;
          if (mensal) card.querySelector('.status-history-heading').textContent = `${dados.rotulo_periodo} • Latência média por dia`;
          if (!checks.length || (mensal && !resumo?.total_checks)) { content.innerHTML = `<div class="status-empty">Sem dados neste ${mensal ? 'mês' : 'dia'}.</div>`; return; }
          const latencias = checks.map(item => numero(item.latency)).filter(item => item != null);
          const media = mensal ? (resumo.latencia_media == null ? '--' : `${Math.round(resumo.latencia_media)} ms`) : latencias.length ? `${Math.round(latencias.reduce((a,b) => a+b, 0) / latencias.length)} ms` : '--';
          const offlineMs = mensal ? resumo.offline_ms : checks.reduce((total, item, index) => {
            if (item.status !== 'down' || !checks[index + 1]) return total;
            return total + Math.max(0, new Date(checks[index + 1].checked_at) - new Date(item.checked_at));
          }, 0);
          const segundos = Math.floor(offlineMs / 1000);
          const offline = segundos >= 3600 ? `${Math.floor(segundos / 3600)}h ${Math.floor(segundos % 3600 / 60)}min` : segundos >= 60 ? `${Math.floor(segundos / 60)}min ${segundos % 60}s` : `${segundos}s`;
          content.innerHTML = `<div class="status-history-main">${grafico(checks, dia.date, Math.max(240, content.clientWidth - (window.innerWidth > 900 ? 236 : 0)), mensal)}</div><div class="status-history-stats"><span>SLA do ${mensal ? 'mês' : 'dia'} <strong>${(mensal ? resumo.sla : dia.sla) == null ? '--' : Number(mensal ? resumo.sla : dia.sla).toFixed(2) + '%'}</strong></span><span>Tempo total offline <strong>${offline}</strong></span><span>Latência média <strong>${media}</strong></span></div>`;

        } catch (erro) { if (erro.name !== 'AbortError') content.textContent = erro.message; }
      }
      monthToggle.addEventListener('click', () => carregar(selecionado, 'mes'));
      toggle.addEventListener('click', () => {
        if (panel.hidden) carregar(selecionado, periodoSelecionado);
        else { controller?.abort(); panel.hidden = true; toggle.setAttribute('aria-expanded','false'); toggle.title = 'Abrir gráfico'; toggle.setAttribute('aria-label', `Abrir gráfico de ${monitor.name}`); }
      });
      card.querySelectorAll('[data-date]').forEach(btn => btn.addEventListener('click', () => carregar(serie.find(dia => dia.date === btn.dataset.date))));
    });
  };
})();
