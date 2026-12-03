(function () {
  'use strict';

  const API = window.getApiUrl('/public/status');
  const ROTAS_RESERVADAS = new Set(['', 'status-page.html', 'index.html', 'auth.html', 'redefinir.html']);

  function iconeCopiar() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"></path></svg>';
  }

  function iconeHeadset() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 0 1 16 0"></path><rect x="2" y="12" width="4" height="7" rx="2"></rect><rect x="18" y="12" width="4" height="7" rx="2"></rect><path d="M18 19a6 6 0 0 1-6 3"></path></svg>';
  }

  function iconeInstagram() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="ig-gradient" x1="0%" y1="100%" x2="100%" y2="0%"><stop offset="0%" stop-color="#feda75"></stop><stop offset="35%" stop-color="#fa7e1e"></stop><stop offset="65%" stop-color="#d62976"></stop><stop offset="100%" stop-color="#4f5bd5"></stop></linearGradient></defs><rect x="2.25" y="2.25" width="19.5" height="19.5" rx="5.5" fill="none" stroke="url(#ig-gradient)" stroke-width="2"></rect><circle cx="12" cy="12" r="4.2" fill="none" stroke="url(#ig-gradient)" stroke-width="2"></circle><circle cx="17.25" cy="6.75" r="1.15" fill="url(#ig-gradient)" stroke="none"></circle></svg>';
  }

  function iconeGlobo() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.9"></circle><path d="M3.5 9.5h17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"></path><path d="M3.5 14.5h17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"></path><path d="M12 3c2.7 2.6 4.2 5.7 4.2 9s-1.5 6.4-4.2 9c-2.7-2.6-4.2-5.7-4.2-9S9.3 5.6 12 3z" fill="none" stroke="currentColor" stroke-width="1.9"></path></svg>';
  }

  function iconeGithub() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5a9.5 9.5 0 0 0-3 18.52c.48.09.65-.2.65-.46v-1.63c-2.64.57-3.2-1.12-3.2-1.12c-.43-1.1-1.05-1.39-1.05-1.39c-.86-.58.07-.57.07-.57c.95.07 1.46.98 1.46.98c.84 1.46 2.22 1.03 2.76.79c.09-.62.33-1.03.59-1.27c-2.11-.24-4.33-1.05-4.33-4.69c0-1.04.37-1.89.98-2.55c-.1-.24-.42-1.21.09-2.51c0 0 .8-.26 2.62.98A9.05 9.05 0 0 1 12 7.32c.8 0 1.6.11 2.35.33c1.82-1.24 2.62-.98 2.62-.98c.51 1.3.19 2.27.09 2.51c.61.66.98 1.51.98 2.55c0 3.65-2.23 4.44-4.35 4.67c.34.29.65.87.65 1.75v2.41c0 .26.17.56.66.46A9.5 9.5 0 0 0 12 2.5z" fill="currentColor" stroke="none"></path></svg>';
  }

  function hexParaRgb(hex) {
    const valor = String(hex || '').trim().replace('#', '');
    if (!/^[0-9a-fA-F]{6}$/.test(valor)) return null;
    return {
      r: parseInt(valor.slice(0, 2), 16),
      g: parseInt(valor.slice(2, 4), 16),
      b: parseInt(valor.slice(4, 6), 16)
    };
  }

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function obterParametros() {
    const boot = window.__STATUS_PAGE_BOOT__ || {};
    const url = new URL(window.location.href);
    const caminho = url.pathname.split('/').filter(Boolean);
    const ultimoSegmento = caminho.length ? decodeURIComponent(caminho[caminho.length - 1]) : '';
    const slugDaRota = ROTAS_RESERVADAS.has(ultimoSegmento) ? '' : ultimoSegmento;
    return {
      slug: boot.slug || url.searchParams.get('slug') || slugDaRota || '',
      dominio: boot.dominio || url.searchParams.get('dominio') || ''
    };
  }

  function montarUrlPublica(pagina) {
    if (!pagina) return '';
    if (pagina.tipo_dominio === 'personalizado' && pagina.dominio_personalizado) {
      return `${window.location.origin}${window.location.pathname}?dominio=${encodeURIComponent(pagina.dominio_personalizado)}`;
    }
    if (pagina.slug) {
      return `${window.location.origin}/${encodeURIComponent(pagina.slug)}`;
    }
    return '';
  }

  function formatarData(valor) {
    if (!valor) return '-';
    const data = new Date(valor);
    if (Number.isNaN(data.getTime())) return String(valor);
    return data.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function traduzirStatusMonitor(status) {
    const chave = String(status || '').toLowerCase();
    if (chave === 'up') return 'ONLINE';
    if (chave === 'warn') return 'LENTO';
    if (chave === 'down') return 'OFFLINE';
    if (chave === 'paused') return 'PAUSADO';
    return chave ? chave.toUpperCase() : '-';
  }

  function traduzirTipoIncidente(tipo) {
    const chave = String(tipo || '').toLowerCase();
    if (chave === 'ativo') return 'Ativo';
    if (chave === 'resolvido') return 'Resolvido';
    if (chave === 'manutencao') return 'Manutenção';
    return tipo || '-';
  }

  function traduzirSeveridade(severidade) {
    const chave = String(severidade || '').toLowerCase();
    if (chave === 'critico') return 'Crítico';
    if (chave === 'alto') return 'Alto';
    if (chave === 'medio') return 'Médio';
    if (chave === 'baixo') return 'Baixo';
    return severidade || '-';
  }

  function obterUltimaAtualizacao(monitores) {
    const datas = (Array.isArray(monitores) ? monitores : [])
      .map(function (item) { return item && item.updated_at ? new Date(item.updated_at) : null; })
      .filter(function (item) { return item && !Number.isNaN(item.getTime()); });

    if (!datas.length) return null;
    datas.sort(function (a, b) { return b.getTime() - a.getTime(); });
    return datas[0];
  }

  function resumoStatus(status) {
    if (status === 'down') return { label: 'Instabilidade Detectada', classe: 'down' };
    if (status === 'warn') return { label: 'Desempenho Degradado', classe: 'warn' };
    if (status === 'up') return { label: 'Todos os Serviços Operacionais', classe: 'ok' };
    return { label: 'Sem Serviços Públicos', classe: 'empty' };
  }

  function descricaoMonitor(tipo) {
    const mapa = {
      HTTP: 'Monitor HTTP',
      ICMP: 'Ping / ICMP',
      CRON: 'Tarefa agendada'
    };
    return mapa[tipo] || tipo || '-';
  }

  function renderizarHero(pagina, resumo) {
    const badge = resumoStatus(resumo.status_geral);
    const title = document.getElementById('status-title');
    const subtitle = document.getElementById('status-subtitle');
    const updatedAt = document.getElementById('status-updated-at');
    const overall = document.getElementById('status-overall-badge');
    const logo = document.getElementById('status-logo');
    const fallback = document.getElementById('status-logo-fallback');
    const hero = document.getElementById('status-hero-card');
    const chip = document.getElementById('status-public-chip');

    if (title) title.textContent = pagina.nome_pagina || 'Status';
    if (subtitle) subtitle.textContent = pagina.link_suporte
      ? (pagina.descricao || 'Acompanhe a saúde dos serviços públicos em tempo real.')
      : (pagina.descricao || 'Acompanhe a saúde dos serviços públicos em tempo real.');
    if (updatedAt) updatedAt.textContent = formatarData(new Date().toISOString());
    if (overall) {
      overall.textContent = badge.label;
      overall.className = 'status-overall ' + badge.classe;
    }

    if (chip) {
      chip.textContent = resumo.total
        ? `${resumo.total} serviço${resumo.total !== 1 ? 's' : ''} monitorado${resumo.total !== 1 ? 's' : ''}`
        : 'Monitoramento ao vivo';
    }

    if (hero && pagina.cor_marca) {
      const rgb = hexParaRgb(pagina.cor_marca);
      hero.style.boxShadow = `0 20px 60px rgba(0,0,0,.22), 0 0 0 1px ${pagina.cor_marca}22 inset`;
      document.documentElement.style.setProperty('--brand', pagina.cor_marca);
      document.documentElement.style.setProperty('--roxo', pagina.cor_marca);
      if (rgb) {
        document.documentElement.style.setProperty('--brand-rgb', `${rgb.r}, ${rgb.g}, ${rgb.b}`);
        document.documentElement.style.setProperty('--roxo-dim', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, .15)`);
        document.documentElement.style.setProperty('--brand-soft', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, .08)`);
        document.documentElement.style.setProperty('--brand-border', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, .24)`);
      }
    }

    if (logo && fallback) {
      if (pagina.logo_url) {
        logo.src = pagina.logo_url;
        logo.style.display = 'block';
        fallback.style.display = 'none';
        document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach(favicon => {
          favicon.setAttribute('href', pagina.logo_url);
          favicon.removeAttribute('sizes');
          favicon.removeAttribute('type');
        });
      } else {
        logo.style.display = 'none';
        fallback.style.display = 'flex';
        const marcaPadrao = document.createElement('img');
        marcaPadrao.className = 'zelador-logo';
        marcaPadrao.src = '/img/zelador-logo-256.webp';
        marcaPadrao.alt = 'Zelador';
        fallback.replaceChildren(marcaPadrao);

      }
    }
  }

  function renderizarAcoes(pagina) {
    const wrap = document.getElementById('status-actions');
    if (!wrap) return;

    const acoes = [];
    if (pagina.link_suporte) {
      acoes.push(
        `<a class="status-action-btn primary icon-only" href="${esc(pagina.link_suporte)}" target="_blank" rel="noopener noreferrer" title="Falar com suporte" aria-label="Falar com suporte">${iconeHeadset()}</a>`
      );
    }

    const urlPublica = montarUrlPublica(pagina);
    if (urlPublica) {
      acoes.push(
        `<button class="status-action-btn icon-only" type="button" id="status-copy-link" data-link="${esc(urlPublica)}" title="Copiar link público" aria-label="Copiar link público">${iconeCopiar()}</button>`
      );
    }

    wrap.innerHTML = acoes.join('');

    const botaoCopiar = document.getElementById('status-copy-link');
    if (botaoCopiar) {
      botaoCopiar.addEventListener('click', function () {
        const link = botaoCopiar.getAttribute('data-link') || '';
        if (!link) return;
        navigator.clipboard.writeText(link).then(function () {
          botaoCopiar.classList.add('copied');
          botaoCopiar.setAttribute('title', 'Link copiado');
          botaoCopiar.setAttribute('aria-label', 'Link copiado');
          window.setTimeout(function () {
            botaoCopiar.classList.remove('copied');
            botaoCopiar.setAttribute('title', 'Copiar link público');
            botaoCopiar.setAttribute('aria-label', 'Copiar link público');
          }, 1800);
        }).catch(function () {});
      });
    }
  }

  function renderizarResumo(resumo) {
    document.getElementById('sum-total').textContent = resumo.total || 0;
    document.getElementById('sum-online').textContent = resumo.online || 0;
    document.getElementById('sum-warning').textContent = resumo.warning || 0;
    document.getElementById('sum-offline').textContent = resumo.offline || 0;
  }

  function renderizarMonitores(monitores) {
    window.renderizarMonitoresPublicos(monitores);
  }

  function renderizarIncidentes(incidentes) {
    const secao = document.getElementById('status-incidents-section');
    const lista = document.getElementById('status-incidents-list');
    const total = document.getElementById('status-incidents-count');
    if (!lista || !secao) return;

    if (total) total.textContent = `${incidentes.length} registro${incidentes.length !== 1 ? 's' : ''}`;
    if (!incidentes.length) {
      secao.style.display = 'none';
      return;
    }

    secao.style.display = '';
    lista.innerHTML = incidentes.map(function (incidente) {
      return `
        <article class="status-incident-card">
          <div class="status-incident-top">
            <div class="status-incident-title">${esc(incidente.titulo)}</div>
            <div class="status-incident-badges">
              <span class="status-badge tipo-${esc(incidente.tipo)}">${esc(traduzirTipoIncidente(incidente.tipo))}</span>
              <span class="status-badge sev-${esc(incidente.severidade)}">${esc(traduzirSeveridade(incidente.severidade))}</span>
            </div>
          </div>
          <div class="status-incident-meta">Monitor: ${esc(incidente.monitor || '-')}  Início: ${esc(formatarData(incidente.inicio))}</div>
          <div class="status-incident-desc">${esc(incidente.descricao || 'Sem descrição adicional.')}</div>
        </article>`;
    }).join('');
  }

  function renderizarRodape(pagina) {
    const titulo = document.getElementById('status-footer-title');
    const nota = document.getElementById('status-footer-note');
    const links = document.getElementById('status-footer-links');
    if (!titulo || !nota || !links) return;

    const redes = pagina.redes_sociais || {};
    titulo.textContent = pagina.nome_pagina || 'Status';
    nota.textContent = pagina.historico_dias
      ? `Histórico público configurado para ${pagina.historico_dias} dias.`
      : 'Monitoramento público hospedado no zelador.me.';

    const itens = [];
    if (redes.instagram && redes.instagram_ativo !== false) {
      itens.push(`<a class="status-footer-link icon-only" href="${esc(redes.instagram)}" target="_blank" rel="noopener noreferrer" title="Instagram" aria-label="Instagram">${iconeInstagram()}</a>`);
    }
    if (redes.site && redes.site_ativo !== false) {
      itens.push(`<a class="status-footer-link icon-only" href="${esc(redes.site)}" target="_blank" rel="noopener noreferrer" title="Site" aria-label="Site">${iconeGlobo()}</a>`);
    }
    if (redes.github && redes.github_ativo !== false) {
      itens.push(`<a class="status-footer-link icon-only" href="${esc(redes.github)}" target="_blank" rel="noopener noreferrer" title="GitHub" aria-label="GitHub">${iconeGithub()}</a>`);
    }

    links.innerHTML = itens.length
      ? itens.join('')
      : '<span class="status-footer-link">Sem links públicos adicionais</span>';
  }

  function renderizarErro(msg) {
    const shell = document.querySelector('.status-public-shell');
    if (!shell) return;
    shell.innerHTML = `<div class="status-empty">${esc(msg)}</div>`;
  }

  async function carregarPagina() {
    const params = obterParametros();
    if (!params.slug && !params.dominio) {
      renderizarErro('Informe um slug na URL, por exemplo: zelador.me/minha-pagina');
      return;
    }

    const query = new URLSearchParams();
    if (params.slug) query.set('slug', params.slug);
    if (params.dominio) query.set('dominio', params.dominio);

    try {
      const resposta = await fetch(`${API}?${query.toString()}`);
      const dados = await resposta.json().catch(function () { return {}; });
      if (!resposta.ok) throw new Error(dados.erro || 'Não foi possível carregar a página pública.');
      if (dados.pagina?.logo_url?.startsWith('/v1/')) {
        dados.pagina.logo_url = window.getBackendUrl(dados.pagina.logo_url);
      }


      renderizarHero(dados.pagina || {}, dados.resumo || {});
      renderizarAcoes(dados.pagina || {});
      renderizarResumo(dados.resumo || {});
      renderizarMonitores(Array.isArray(dados.monitores) ? dados.monitores : []);
      renderizarIncidentes(Array.isArray(dados.incidentes) ? dados.incidentes : []);
      renderizarRodape(dados.pagina || {});

      const ultimaAtualizacao = dados.atualizado_em || obterUltimaAtualizacao(Array.isArray(dados.monitores) ? dados.monitores : []);
      const elAtualizacao = document.getElementById('status-updated-at');
      if (elAtualizacao) {
        elAtualizacao.textContent = formatarData(ultimaAtualizacao || new Date().toISOString());
      }

      document.title = `${dados.pagina?.nome_pagina || 'Status'}  zelador.me`;
    } catch (erro) {
      renderizarErro(erro.message || 'Falha ao carregar a página pública.');
    }
  }

  carregarPagina();
})();

