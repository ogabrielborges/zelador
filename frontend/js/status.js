/* ============================================================
   /js/status.js
   Logica da tela de configuracao da Pagina de Status -- conectada a API.

   Expoe globalmente:
     window.topbarStatus(el)
     window.iniciarStatus()
     window.destruirStatus()
   ============================================================ */

(function () {
  'use strict';

  const API_STATUS = window.getApiUrl('/status-config');
  const API_MONITORES = window.getApiUrl('/monitors');
  const API_STATUS_LOGO = window.getApiUrl('/status-config/logo');
  let controladorAbort = null;
  let configAtual      = null;
  let monitoresAtuais  = [];

  /* -- CAMADA DE API ----------------------------------------- */
  function obterToken() {
    return localStorage.getItem('zelador_auth');
  }

  async function apiFetch(opcoes) {
    opcoes = opcoes || {};
    var token = obterToken();
    var cabecalhos = { 'Content-Type': 'application/json' };
    if (token) cabecalhos.Authorization = 'Bearer ' + token;
    var res = await fetch(API_STATUS, Object.assign({}, opcoes, {
      headers: Object.assign({}, cabecalhos, opcoes.headers || {}),
      signal: controladorAbort ? controladorAbort.signal : undefined
    }));
    var dados = await res.json().catch(function () { return {}; });
    if (res.status === 401) {
      localStorage.removeItem('zelador_auth');
      localStorage.removeItem('zelador_user');
      window.location.href = 'auth.html';
      throw new Error('Sessao expirada.');
    }
    if (!res.ok) throw new Error(dados.erro || 'Erro na requisicao.');
    return dados;
  }

  async function apiFetchMonitores() {
    var token = obterToken();
    var cabecalhos = { 'Content-Type': 'application/json' };
    if (token) cabecalhos.Authorization = 'Bearer ' + token;
    var res = await fetch(API_MONITORES, {
      method: 'GET',
      headers: cabecalhos,
      signal: controladorAbort ? controladorAbort.signal : undefined
    });
    var dados = await res.json().catch(function () { return {}; });
    if (res.status === 401) {
      localStorage.removeItem('zelador_auth');
      localStorage.removeItem('zelador_user');
      window.location.href = 'auth.html';
      throw new Error('Sessao expirada.');
    }
    if (!res.ok) throw new Error(dados.erro || 'Erro ao buscar monitores.');
    return dados;
  }

  async function uploadLogoArquivo(arquivo) {
    var token = obterToken();
    var form = new FormData();
    form.append('logo', arquivo);

    var res = await fetch(API_STATUS_LOGO, {
      method: 'POST',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      body: form,
      signal: controladorAbort ? controladorAbort.signal : undefined
    });

    var dados = await res.json().catch(function () { return {}; });
    if (res.status === 401) {
      localStorage.removeItem('zelador_auth');
      localStorage.removeItem('zelador_user');
      window.location.href = 'auth.html';
      throw new Error('Sessao expirada.');
    }
    if (!res.ok) throw new Error(dados.erro || 'Erro ao enviar a logo.');
    return dados;
  }

  function ehDataUrl(valor) {
    return /^data:/i.test(String(valor || '').trim());
  }

  function descricaoTipoMonitor(tipo) {
    return {
      HTTP: 'HTTP/HTTPS',
      ICMP: 'ICMP Ping',
      CRON: 'Heartbeat / Cron'
    }[String(tipo || '').toUpperCase()] || (tipo || 'Monitor');
  }

  function classeStatusMonitor(status) {
    return {
      up: 'up',
      warn: 'warn',
      down: 'down',
      paused: 'info'
    }[String(status || '').toLowerCase()] || 'info';
  }

  function renderizarServicosVisiveis(selecionados) {
    var lista = document.getElementById('status-servicos-lista');
    if (!lista) return;

    selecionados = Array.isArray(selecionados) ? selecionados : [];

    if (!monitoresAtuais.length) {
      lista.innerHTML = '<div class="info-box">' +
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">' +
        '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>' +
        '</svg><span>Nenhum monitor cadastrado ainda. Crie monitores para exibi-los publicamente.</span></div>';
    } else {
      lista.innerHTML = monitoresAtuais.map(function (monitor) {
        var checked = selecionados.indexOf(monitor.name) >= 0 ? 'checked' : '';
        return '<div class="toggle-item">' +
          '<div class="toggle-info">' +
            '<div class="toggle-dot ' + classeStatusMonitor(monitor.current_status) + '"></div>' +
            '<div>' +
              '<div class="toggle-title">' + window.esc(monitor.name) + '</div>' +
              '<div class="toggle-desc">' + window.esc(descricaoTipoMonitor(monitor.type)) + '</div>' +
            '</div>' +
          '</div>' +
          '<label class="switch">' +
            '<input type="checkbox" data-servico="' + window.esc(monitor.name) + '" ' + checked + '/>' +
            '<span class="slider"></span>' +
          '</label>' +
        '</div>';
      }).join('');
    }

    var incidentesChecked = selecionados.indexOf('Histórico de Incidentes') >= 0 ? 'checked' : '';
    lista.insertAdjacentHTML('beforeend',
      '<div class="toggle-item">' +
        '<div class="toggle-info">' +
          '<div class="toggle-dot info"></div>' +
          '<div>' +
            '<div class="toggle-title">Histórico de Incidentes</div>' +
            '<div class="toggle-desc">Exibir incidentes na página pública</div>' +
          '</div>' +
        '</div>' +
        '<label class="switch">' +
          '<input type="checkbox" data-servico="Histórico de Incidentes" ' + incidentesChecked + '/>' +
          '<span class="slider"></span>' +
        '</label>' +
      '</div>'
    );
  }

  async function carregarMonitores() {
    try {
      var dados = await apiFetchMonitores();
      monitoresAtuais = dados.monitors || [];
      renderizarServicosVisiveis((configAtual && configAtual.servicos_visiveis) || []);
    } catch (e) {
      var lista = document.getElementById('status-servicos-lista');
      if (lista) {
        lista.innerHTML = '<div class="info-box">' +
          '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">' +
          '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>' +
          '</svg><span>Não foi possível carregar os monitores.</span></div>';
      }
      if (e.name !== 'AbortError') window.mostrarToast && window.mostrarToast(e.message);
    }
  }

  async function carregarConfig() {
    try {
      var dados = await apiFetch({ method: 'GET' });
      configAtual = dados.configuracao || {};
      preencherFormulario(configAtual);
    } catch (e) {
      if (e.name !== 'AbortError') window.mostrarToast && window.mostrarToast(e.message);
    }
  }

  function preencherFormulario(cfg) {
    function setVal(id, val) { var el = document.getElementById(id); if (el) el.value = val || ''; }
    var logoSalva = String(cfg.logo_url || '').trim();
    var logoEhUrlExterna = /^https?:\/\//i.test(logoSalva);
    var logoEhDataUrl = ehDataUrl(logoSalva);
    setVal('status-nome', cfg.nome_pagina);
    setVal('status-descricao', cfg.descricao);
    var corEl  = document.getElementById('status-cor');
    var corHex = document.getElementById('status-cor-hex');
    if (corEl)  corEl.value       = cfg.cor_marca || '#5b6af5';
    if (corHex) corHex.textContent = cfg.cor_marca || '#5b6af5';
    setVal('logo-url-input', logoEhUrlExterna ? logoSalva : '');
    if (logoSalva) previewUrlLogo(logoSalva); else limparPreview();
    setVal('status-link-suporte', cfg.link_suporte || '');
    var selHist = document.getElementById('status-historico-dias');
    if (selHist) selHist.value = String(cfg.historico_dias || 30);
    var redes       = cfg.redes_sociais || {};
    var inputsRede  = document.querySelectorAll('.social-row input[type="url"]');
    var chaves      = ['instagram', 'site', 'github'];
    var chavesAtivo = ['instagram_ativo', 'site_ativo', 'github_ativo'];
    inputsRede.forEach(function (inp, i) {
      inp.value = redes[chaves[i]] || '';
      var toggle = inp.closest && inp.closest('.social-row') && inp.closest('.social-row').querySelector('.social-toggle');
      if (toggle) {
        var ativo = redes[chavesAtivo[i]] !== false;
        toggle.classList.toggle('inactive', !ativo);
        inp.classList.toggle('social-input-inativo', !ativo);
      }
    });
    toggleDomain(cfg.tipo_dominio || 'subdominio');
    var inputSlug = document.getElementById('status-slug');
    if (inputSlug) inputSlug.value = cfg.slug || '';
    var inputDom = document.getElementById('status-dominio');
    if (inputDom) inputDom.value = cfg.dominio_personalizado || '';
    if (logoEhUrlExterna) {
      toggleLogoType('url');
    } else {
      toggleLogoType('arquivo');
      if (!logoEhDataUrl) {
        var inputLogoUrl = document.getElementById('logo-url-input');
        if (inputLogoUrl) inputLogoUrl.value = '';
      }
    }
    renderizarServicosVisiveis(cfg.servicos_visiveis || []);
  }

  function coletarDados() {
    var nomePagina = (document.getElementById('status-nome') && document.getElementById('status-nome').value.trim()) || '';
    var descricao = (document.getElementById('status-descricao') && document.getElementById('status-descricao').value.trim()) || '';
    var corMarca   = (document.getElementById('status-cor') && document.getElementById('status-cor').value) || '#5b6af5';
    var btnLogoUrl = document.getElementById('btn-logo-url');
    var tipoLogo   = (btnLogoUrl && btnLogoUrl.classList.contains('active')) ? 'url' : 'arquivo';
    var logoUrl    = tipoLogo === 'url'
      ? ((document.getElementById('logo-url-input') && document.getElementById('logo-url-input').value.trim()) || null)
      : ((configAtual && configAtual.logo_url) || null);
    var linkSup = (document.getElementById('status-link-suporte') && document.getElementById('status-link-suporte').value.trim()) || null;
    var selHist = document.getElementById('status-historico-dias');
    var historicoDias = Number(selHist ? selHist.value : 30) || 30;
    var inputsRede   = document.querySelectorAll('.social-row input[type="url"]');
    var chaves       = ['instagram', 'site', 'github'];
    var chavesAtivo  = ['instagram_ativo', 'site_ativo', 'github_ativo'];
    var redesSociais = {};
    inputsRede.forEach(function (inp, i) {
      redesSociais[chaves[i]]      = inp.value.trim();
      var toggle = inp.closest && inp.closest('.social-row') && inp.closest('.social-row').querySelector('.social-toggle');
      redesSociais[chavesAtivo[i]] = !(toggle && toggle.classList.contains('inactive'));
    });
    var servicosVisiveis = [];
    document.querySelectorAll('#status-servicos-lista input[type="checkbox"][data-servico]').forEach(function (chk) {
      var titulo = chk.getAttribute('data-servico');
      if (titulo && chk.checked) servicosVisiveis.push(titulo);
    });
    var btnPersonalizado = document.getElementById('btn-personalizado');
    var tipoDominio = (btnPersonalizado && btnPersonalizado.classList.contains('active')) ? 'personalizado' : 'subdominio';
    var inputSlug = document.getElementById('status-slug');
    var slug = inputSlug ? inputSlug.value.trim() : '';
    var inputDom = document.getElementById('status-dominio');
    var dominioPersonalizado = inputDom ? inputDom.value.trim() : '';
    return {
      nome_pagina: nomePagina, descricao: descricao, cor_marca: corMarca, logo_url: logoUrl,
      link_suporte: linkSup, historico_dias: historicoDias,
      redes_sociais: redesSociais, servicos_visiveis: servicosVisiveis,
      tipo_dominio: tipoDominio, slug: slug, dominio_personalizado: dominioPersonalizado
    };
  }

  async function salvarConfig() {
    var btn   = document.getElementById('btn-salvar-status');
    var dados = coletarDados();
    var btnLogoUrl = document.getElementById('btn-logo-url');
    var usandoLogoPorUrl = btnLogoUrl && btnLogoUrl.classList.contains('active');
    var inputArquivo = document.getElementById('logo-file-input');
    var arquivoSelecionado = inputArquivo && inputArquivo.files && inputArquivo.files[0] ? inputArquivo.files[0] : null;
    if (!dados.nome_pagina) { window.mostrarToast && window.mostrarToast('Informe o nome da pagina'); return; }
    if (dados.tipo_dominio === 'subdominio' && !dados.slug) {
      window.mostrarToast && window.mostrarToast('Informe o slug da pagina publica');
      return;
    }
    if (dados.tipo_dominio === 'personalizado' && !dados.dominio_personalizado) {
      window.mostrarToast && window.mostrarToast('Informe o dominio personalizado');
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = 'Salvando...'; }
    try {
      if (!usandoLogoPorUrl && arquivoSelecionado) {
        btn.textContent = 'Enviando logo...';
        var upload = await uploadLogoArquivo(arquivoSelecionado);
        // O upload ja persiste a logo no backend; reenviar o Base64 no PUT estoura o payload.
        dados.logo_url = null;
        if (!configAtual) configAtual = {};
        configAtual.logo_url = upload.logo_url;
      } else if (!usandoLogoPorUrl && ehDataUrl(dados.logo_url)) {
        // Mantem a logo atual sem reenviar o conteudo salvo anteriormente.
        dados.logo_url = null;
      }

      if (usandoLogoPorUrl && !dados.logo_url && configAtual && /^https?:\/\//i.test(configAtual.logo_url || '')) {
        dados.logo_url = null;
      }

      btn.textContent = 'Salvando...';
      var res = await apiFetch({ method: 'PUT', body: JSON.stringify(dados) });
      configAtual = res.configuracao;
      preencherFormulario(configAtual);
      if (inputArquivo) inputArquivo.value = '';
      window.mostrarToast && window.mostrarToast('Configuracoes salvas com sucesso!');
    } catch (e) {
      if (e.name !== 'AbortError') window.mostrarToast && window.mostrarToast(e.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Salvar Alteracoes';
      }
    }
  }

  /* -- UI: DOMINIO ------------------------------------------- */
  function toggleDomain(tipo) {
    var btnSub  = document.getElementById('btn-subdominio');
    var btnCus  = document.getElementById('btn-personalizado');
    var wrapSub = document.getElementById('wrap-subdominio');
    var wrapCus = document.getElementById('wrap-personalizado');
    if (!btnSub) return;
    if (tipo === 'subdominio') {
      btnSub.classList.add('active');   btnCus.classList.remove('active');
      wrapSub.style.display = 'block';  wrapCus.style.display = 'none';
    } else {
      btnCus.classList.add('active');   btnSub.classList.remove('active');
      wrapCus.style.display = 'block';  wrapSub.style.display = 'none';
    }
  }

  /* -- UI: LOGO ---------------------------------------------- */
  function toggleLogoType(tipo) {
    var btnArquivo = document.getElementById('btn-logo-arquivo');
    var btnUrl     = document.getElementById('btn-logo-url');
    var wrapArq    = document.getElementById('wrap-logo-arquivo');
    var wrapUrl    = document.getElementById('wrap-logo-url');
    if (!btnArquivo) return;
    if (tipo === 'arquivo') {
      btnArquivo.classList.add('active'); btnUrl.classList.remove('active');
      wrapArq.style.display = 'flex';    wrapUrl.style.display = 'none';
      var fi = document.getElementById('logo-file-input');
      if (fi && fi.files && fi.files.length) {
        previewLocalLogo(fi);
      } else if (configAtual && configAtual.logo_url) {
        previewUrlLogo(configAtual.logo_url);
      } else {
        limparPreview();
      }
    } else {
      btnUrl.classList.add('active');    btnArquivo.classList.remove('active');
      wrapUrl.style.display = 'flex';   wrapArq.style.display = 'none';
      var urlInput = document.getElementById('logo-url-input');
      previewUrlLogo(urlInput ? urlInput.value : '');
    }
  }

  function limparPreview() {
    var img = document.getElementById('logo-preview-img');
    var ph  = document.getElementById('logo-placeholder');
    if (!img) return;
    img.style.display = 'none'; img.src = '';
    if (ph) ph.style.display = 'flex';
  }

  function previewUrlLogo(url) {
    var img = document.getElementById('logo-preview-img');
    var ph  = document.getElementById('logo-placeholder');
    if (!img) return;
    if (!url) { limparPreview(); return; }
    if (ph) ph.style.display = 'none';
    img.style.display = 'block'; img.src = url;
    img.onerror = limparPreview;
  }

  function previewLocalLogo(input) {
    var img = document.getElementById('logo-preview-img');
    var ph  = document.getElementById('logo-placeholder');
    if (!img) return;
    if (input.files && input.files[0]) {
      var reader = new FileReader();
      reader.onload = function (e) {
        if (ph) ph.style.display = 'none';
        img.style.display = 'block'; img.src = e.target.result;
        window.mostrarToast && window.mostrarToast('Preview local carregado. Para salvar de forma persistente, use uma URL de imagem.');
      };
      reader.readAsDataURL(input.files[0]);
    } else { limparPreview(); }
  }

  /* -- UI: REDES SOCIAIS ------------------------------------- */
  function toggleSocial(btn) {
    btn.classList.toggle('inactive');
    var inp = btn.nextElementSibling ? btn.nextElementSibling.querySelector('input') : null;
    if (!inp) return;
    inp.classList.toggle('social-input-inativo', btn.classList.contains('inactive'));
  }

  /* -- TOPBAR ------------------------------------------------ */
  function topbarStatus(container) {
    container.innerHTML = '<button class="status-btn-salvar" id="btn-salvar-status">' +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>' +
      '<polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>' +
      ' Salvar Alteracoes</button>' +
      '<button class="btn-logout" id="btn-sair-status" title="Sair">' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>' +
      '<polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>' +
      '</svg></button>';
    var btnSalvar = document.getElementById('btn-salvar-status');
    if (btnSalvar) btnSalvar.addEventListener('click', salvarConfig);
  }

  /* -- INICIALIZAR ------------------------------------------- */
  async function iniciarStatus() {
    destruirStatus();
    window.toggleDomain     = toggleDomain;
    window.toggleLogoType   = toggleLogoType;
    window.previewUrlLogo   = previewUrlLogo;
    window.previewLocalLogo = previewLocalLogo;
    window.toggleSocial     = toggleSocial;
    controladorAbort = new AbortController();
    var sinal = { signal: controladorAbort.signal };
    var corEl = document.getElementById('status-cor');
    if (corEl) corEl.addEventListener('input', function () {
      var hex = document.getElementById('status-cor-hex');
      if (hex) hex.textContent = this.value;
    }, sinal);
    await carregarConfig();
    await carregarMonitores();
  }

  /* -- DESTRUIR ---------------------------------------------- */
  function destruirStatus() {
    delete window.toggleDomain;
    delete window.toggleLogoType;
    delete window.previewUrlLogo;
    delete window.previewLocalLogo;
    delete window.toggleSocial;
    configAtual = null;
    monitoresAtuais = [];
    if (controladorAbort) { controladorAbort.abort(); controladorAbort = null; }
  }

  /* -- EXPOSICAO GLOBAL -------------------------------------- */
  window.topbarStatus   = topbarStatus;
  window.iniciarStatus  = iniciarStatus;
  window.destruirStatus = destruirStatus;

})();

