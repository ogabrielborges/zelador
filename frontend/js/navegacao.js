/* ============================================================
   /js/navegacao.js
   Roteador principal da SPA.
   - Intercepta cliques do menu lateral via data-rota
   - Carrega HTML das telas via Fetch API
   - Injeta o conteúdo em <div class="conteudo">
   - Atualiza a URL com History API (pushState)
   - Dispara a função de inicialização específica de cada tela
   - Limpa recursos da tela anterior antes de trocar
   ============================================================ */

(function () {
  'use strict';

  /* ── MAPA DE ROTAS ──────────────────────────────────────────
     Cada entrada define:
       arquivo    → caminho do HTML parcial em /telas/
       titulo     → texto exibido no .page-title do topbar
       iniciar    → função global a chamar após injetar o HTML
       destruir   → função global a chamar ANTES de sair da rota
       topbar     → função global que renderiza os controles do topbar
                    (opcional; se omitida, o topbar-right fica vazio)
  ─────────────────────────────────────────────────────────── */
  const rotas = {
    monitores: {
      arquivo:  'telas/monitores.html',
      titulo:   'Monitores',
      iniciar:  'iniciarMonitores',
      destruir: 'destruirMonitores',
      topbar:   'topbarMonitores',
    },
    webhooks: {
      arquivo:  'telas/webhooks.html',
      titulo:   'Automações',
      iniciar:  'iniciarWebhooks',
      destruir: 'destruirWebhooks',
      topbar:   'topbarWebhooks',
    },
    incidentes: {
      arquivo:  'telas/incidentes.html',
      titulo:   'Incidentes',
      iniciar:  'iniciarIncidentes',
      destruir: 'destruirIncidentes',
      topbar:   'topbarIncidentes',
    },
    status: {
      arquivo:  'telas/status.html',
      titulo:   'Página de Status',
      iniciar:  'iniciarStatus',
      destruir: 'destruirStatus',
      topbar:   'topbarStatus',
    },
      relatorios: {
	  arquivo:  'telas/relatorios.html',
	  titulo:   'Relatórios',
	  iniciar:  'iniciarRelatorios',
	  destruir: 'destruirRelatorios',
	  topbar:   'topbarRelatorios',
	},
    perfil: {
      arquivo:  'telas/perfil.html',
      titulo:   'Meu Perfil',
      iniciar:  'iniciarPerfil',
      destruir: 'destruirPerfil',
      topbar:   'topbarPerfil',
    },
  };

  /* Rota exibida no momento */
  let rotaAtual = null;
  let navegacaoId = 0;
  let carregamento = null;

  /* ── UTILITÁRIOS ─────────────────────────────────────────── */

  /** Retorna o nome da rota a partir do pathname da URL.
   *  Ex.: "/monitores" → "monitores", "/" → "monitores" (padrão) */
  function rotaDaURL() {
    const segmento = window.location.pathname.replace(/^\//, '').split('/')[0];
    return rotas[segmento] ? segmento : 'monitores';
  }

  /** Marca o item de nav correspondente como ativo. */
  function atualizarNavAtivo(nomeRota) {
    document.querySelectorAll('.nav-item').forEach((item) => {
      item.classList.toggle('ativo', item.dataset.rota === nomeRota);
    });
  }

  /** Atualiza o título do topbar. */
  function atualizarTitulo(titulo) {
    const el = document.getElementById('titulo-pagina');
    if (el) el.textContent = titulo;
  }

  /** Limpa e (opcionalmente) preenche os controles do topbar direito. */
  function atualizarTopbar(nomeFuncao) {
    const el = document.getElementById('controles-topbar');
    if (!el) return;
    el.innerHTML = '';
    if (nomeFuncao && typeof window[nomeFuncao] === 'function') {
      window[nomeFuncao](el);
    }
  }

  /** Chama a função de destruição da rota atual (limpeza de timers, charts etc.). */
  function destruirRotaAtual() {
    if (!rotaAtual) return;
    const cfg = rotas[rotaAtual];
    if (cfg?.destruir && typeof window[cfg.destruir] === 'function') {
      window[cfg.destruir]();
    }
  }

  /* ── NAVEGAÇÃO PRINCIPAL ─────────────────────────────────── */

  /**
   * navegarPara(rota, [empurrarHistorico])
   *
   * Carrega a tela correspondente à rota informada:
   *   1. Destrói a tela atual (limpa timers, charts, listeners)
   *   2. Exibe feedback visual de carregamento
   *   3. Faz fetch do HTML parcial em /telas/<rota>.html
   *   4. Injeta o HTML em <div class="conteudo">
   *   5. Atualiza título, nav ativo e controles do topbar
   *   6. Empurra a URL no histórico do navegador
   *   7. Chama a função inicializadora da nova tela
   *
   * @param {string}  rota              - Chave do mapa `rotas`
   * @param {boolean} [empurrarHistorico=true] - false ao restaurar via popstate
   */
  async function navegarPara(rota, empurrarHistorico = true) {
    const cfg = rotas[rota];
    if (!cfg) {
      console.warn(`[navegacao] Rota desconhecida: "${rota}"`);
      return;
    }

    /* Evita recarregar a mesma tela */
    if (rota === rotaAtual && !carregamento) return;
    const id = ++navegacaoId;
    carregamento?.abort();
    const controlador = new AbortController();
    carregamento = controlador;

    if (typeof window.fecharMenuMobile === 'function') {
      window.fecharMenuMobile();
    }

    /* 1. Limpa a tela anterior */
    destruirRotaAtual();
    rotaAtual = null;

    /* 2. Feedback imediato de carregamento */
    const elConteudo = document.getElementById('conteudo');
    elConteudo.innerHTML = `
      <div class="estado-carregando">
        <div class="spinner-carregando"></div>
      </div>`;

    /* 3. Fetch do HTML parcial */
    let html;
    try {
      const resposta = await fetch(cfg.arquivo, { cache: 'no-cache', signal: controlador.signal });
      if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
      html = await resposta.text();
    } catch (erro) {
      if (id !== navegacaoId || erro.name === 'AbortError') return;
      carregamento = null;
      console.error(`[navegacao] Erro ao carregar "${cfg.arquivo}":`, erro);
      elConteudo.innerHTML = `
        <div class="estado-erro">
          <p>Não foi possível carregar a tela <strong>${cfg.titulo}</strong>.</p>
          <p style="font-size:12px;margin-top:6px;opacity:.6">${erro.message}</p>
        </div>`;
      return;
    }

    if (id !== navegacaoId) return;
    carregamento = null;

    /* 4. Injeta o HTML */
    elConteudo.innerHTML = html;

    /* 5. Atualiza UI do shell */
    atualizarTitulo(cfg.titulo);
    atualizarNavAtivo(rota);
    atualizarTopbar(cfg.topbar);

    /* 6. Atualiza a URL (sem recarregar a página) */
    if (empurrarHistorico) {
      window.history.pushState({ rota }, cfg.titulo, `/${rota}`);
    }

    /* 7. Inicializa a lógica da nova tela */
    rotaAtual = rota;
    if (cfg.iniciar && typeof window[cfg.iniciar] === 'function') {
      window[cfg.iniciar]();
    }
  }

  /* ── DELEGAÇÃO DE CLIQUES DO MENU ────────────────────────── */
  document.addEventListener('click', function (e) {
    const item = e.target.closest('.nav-item[data-rota]');
    if (!item) return;
    e.preventDefault();
    navegarPara(item.dataset.rota);
  });

  /* ── NAVEGAÇÃO PELO BOTÃO VOLTAR/AVANÇAR DO BROWSER ──────── */
  window.addEventListener('popstate', function (e) {
    const rota = e.state?.rota || rotaDaURL();
    navegarPara(rota, false /* não empurrar de novo no histórico */);
  });

  /* ── INICIALIZAÇÃO ───────────────────────────────────────── */
  /* Aguarda todos os scripts com defer carregarem antes de navegar */
  document.addEventListener('DOMContentLoaded', function () {
    const rotaInicial = rotaDaURL();

    /* Substitui o estado atual no histórico para que popstate funcione
       corretamente ao voltar para a rota de entrada. */
    window.history.replaceState({ rota: rotaInicial }, '', `/${rotaInicial}`);

    navegarPara(rotaInicial, false);
  });

  /* ── EXPORTA PARA USO EXTERNO (ex: redirects em outros módulos) ── */
  window.navegarPara = navegarPara;

})();
