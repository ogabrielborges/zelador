/* ============================================================
   /js/webhooks.js
   Lógica completa da tela de Automações.
   ============================================================ */

(function () {
  'use strict';

  const API_WEBHOOKS = window.getApiUrl('/webhooks');
  const API_LOGS = window.getApiUrl('/webhooks/logs');
  const API_MONITORS = window.getApiUrl('/monitors');

  const EVENTO_OPCOES = [
    { value: 'monitor.down', label: 'Monitor Fora do Ar', subtitle: 'Dispara quando um monitor cai' },
    { value: 'monitor.up', label: 'Monitor Recuperado', subtitle: 'Dispara quando um monitor volta ao normal' },
    { value: 'monitor.warn', label: 'Monitor com Lentidão', subtitle: 'Dispara quando um monitor entra em alerta' },
    { value: 'incident.created', label: 'Incidente Criado', subtitle: 'Dispara quando um incidente é aberto' },
    { value: 'incident.resolved', label: 'Incidente Resolvido', subtitle: 'Dispara quando um incidente é encerrado' }
  ];

  const PLACEHOLDERS = [
    { key: '{{event}}', desc: 'Nome amigável do evento, como "Novo Incidente".' },
    { key: '{{event_code}}', desc: 'Código interno do evento, como incident.created.' },
    { key: '{{disparado_em}}', desc: 'Data e hora do disparo do webhook.' },
    { key: '{{origem}}', desc: 'Origem do evento, como zelador.me.' },
    { key: '{{webhook_id}}', desc: 'ID interno da automação que disparou.' },
    { key: '{{payload.id}}', desc: 'ID único da execução do payload.' },
    { key: '{{dados.monitor.id}}', desc: 'ID do monitor relacionado ao evento.' },
    { key: '{{dados.monitor.nome}}', desc: 'Nome do monitor.' },
    { key: '{{dados.monitor.tipo}}', desc: 'Tipo do monitor, como HTTP, ICMP ou CRON.' },
    { key: '{{dados.monitor.status}}', desc: 'Status amigável em maiúsculo: ONLINE, OFFLINE, LENTO.' },
    { key: '{{dados.monitor.url}}', desc: 'URL do monitor, quando existir.' },
    { key: '{{dados.monitor.detalhe}}', desc: 'Detalhe técnico do último check.' },
    { key: '{{dados.monitor.verificado_em}}', desc: 'Horário da última verificação do monitor.' },
    { key: '{{dados.incidente.id}}', desc: 'ID do incidente relacionado.' },
    { key: '{{dados.incidente.titulo}}', desc: 'Título do incidente.' },
    { key: '{{dados.incidente.tipo}}', desc: 'Tipo do incidente em maiúsculo.' },
    { key: '{{dados.incidente.severidade}}', desc: 'Severidade do incidente em maiúsculo.' },
    { key: '{{dados.incidente.monitor}}', desc: 'Nome do monitor afetado no incidente.' },
    { key: '{{dados.incidente.monitor_id}}', desc: 'ID do monitor afetado no incidente.' },
    { key: '{{dados.incidente.descricao}}', desc: 'Descrição do incidente.' },
    { key: '{{dados.incidente.inicio}}', desc: 'Data/hora de início do incidente.' },
    { key: '{{dados.incidente.resolvido_em}}', desc: 'Data/hora de resolução do incidente.' }
  ];

  let webhooks = [];
  let logsDisparos = [];
  let monitores = [];
  let controladorAbort = null;
  let estadoFormulario = criarEstadoFormulario();
  let webhookEmEdicaoId = null;
  let logsExpandidos = new Set();

  function criarEstadoFormulario() {
    return {
      eventos: ['monitor.down'],
      monitor_ids: []
    };
  }

  function obterToken() {
    return localStorage.getItem('zelador_auth');
  }

  function obterValorSeguro(v, fallback) {
    return v == null || v === '' ? fallback : v;
  }

  async function apiFetch(url, opcoes) {
    const token = obterToken();
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;

    const res = await fetch(url, {
      ...(opcoes || {}),
      headers: { ...headers, ...((opcoes && opcoes.headers) || {}) },
      signal: controladorAbort && controladorAbort.signal
    });

    const dados = await res.json().catch(function () { return {}; });

    if (res.status === 401) {
      localStorage.removeItem('zelador_auth');
      localStorage.removeItem('zelador_user');
      window.location.href = 'auth.html';
      throw new Error('Sessão expirada.');
    }

    if (!res.ok) throw new Error(dados.erro || 'Erro na requisição.');
    return dados;
  }

  function formatarQuando(valor) {
    if (!valor) return '-';
    const data = new Date(valor);
    if (Number.isNaN(data.getTime())) return String(valor);
    return data.toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
    });
  }

  function hostDaUrl(url) {
    try {
      return new URL(url).hostname;
    } catch (_) {
      return url;
    }
  }

  function resumoEventosSelecionados(eventos) {
    if (!Array.isArray(eventos) || !eventos.length) return 'Selecione os eventos';
    const labels = eventos.map(function (evento) {
      const item = EVENTO_OPCOES.find(function (opt) { return opt.value === evento; });
      return item ? item.label : evento;
    });
    if (labels.length <= 2) return labels.join(', ');
    return labels.slice(0, 2).join(', ') + ' +' + (labels.length - 2);
  }

  function obterLabelEvento(evento) {
    const item = EVENTO_OPCOES.find(function (opt) { return opt.value === evento; });
    return item ? item.label : evento;
  }

  function resumoMonitoresSelecionados(ids) {
    if (!Array.isArray(ids) || !ids.length) return 'Todos os monitores';

    const nomes = ids
      .map(function (id) {
        const monitor = monitores.find(function (item) { return item.id === id; });
        return monitor ? monitor.name : null;
      })
      .filter(Boolean);

    if (!nomes.length) return ids.length + ' monitor(es)';
    return nomes.join(', ');
  }

  function resumoMonitoresSelecionadosLista(ids) {
    if (!Array.isArray(ids) || !ids.length) return 'Todos os monitores';

    const nomes = ids
      .map(function (id) {
        const monitor = monitores.find(function (item) { return item.id === id; });
        return monitor ? monitor.name : null;
      })
      .filter(Boolean);

    if (!nomes.length) return ids.length + ' monitor(es)';
    return nomes.join(', ');
  }

  function renderizarDropdownChecklist(config) {
    const host = document.getElementById(config.hostId);
    if (!host) return;

    const selecionados = Array.isArray(estadoFormulario[config.stateKey]) ? estadoFormulario[config.stateKey] : [];
    const opcoes = Array.isArray(config.options) ? config.options : [];
    const resumo = config.summary(selecionados);
    const aberto = host.classList.contains('aberto');

    host.className = 'inc-filtro-dropdown inc-filtro-dropdown--full wh-multi-dropdown-host' + (aberto ? ' aberto' : '');
    host.innerHTML = `
      <button type="button" class="inc-filtro-btn inc-filtro-btn--field wh-multi-dropdown-btn" data-dropdown="${window.esc(config.hostId)}">
        <span data-role="label">${window.esc(resumo)}</span>
        <svg class="inc-filtro-chevron" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
          <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
      </button>
      <div class="inc-filtro-menu inc-filtro-menu--full wh-multi-dropdown-menu">
        ${opcoes.length ? opcoes.map(function (item) {
          const marcado = selecionados.includes(item.value);
          return `
            <label class="inc-filtro-opt wh-multi-opt">
              <input type="checkbox" data-checklist="${window.esc(config.stateKey)}" value="${window.esc(item.value)}" ${marcado ? 'checked' : ''}/>
              <span class="wh-multi-opt-info">
                <span class="wh-multi-opt-titulo">${window.esc(item.label)}</span>
                ${item.subtitle ? '<span class="wh-multi-opt-subtitulo">' + window.esc(item.subtitle) + '</span>' : ''}
              </span>
            </label>`;
        }).join('') : '<div class="inc-filtro-opt">Nenhuma opção disponível.</div>'}
      </div>`;
  }

  function atualizarResumoChecklist(hostId, texto) {
    const host = document.getElementById(hostId);
    const label = host?.querySelector('[data-role="label"]');
    if (label) label.textContent = texto;
  }

  function renderizarDropdownsChecklist() {
    renderizarDropdownChecklist({
      hostId: 'wh-eventos-dropdown-host',
      stateKey: 'eventos',
      summary: resumoEventosSelecionados,
      options: EVENTO_OPCOES
    });

    renderizarDropdownChecklist({
      hostId: 'wh-monitor-dropdown-host',
      stateKey: 'monitor_ids',
      summary: resumoMonitoresSelecionados,
      options: monitores.map(function (monitor) {
        return {
          value: monitor.id,
          label: monitor.name || 'Monitor sem nome',
          subtitle: obterValorSeguro(monitor.url, monitor.type || '')
        };
      })
    });
  }

  function alternarDropdownChecklist(hostId) {
    document.querySelectorAll('.wh-multi-dropdown-host.aberto').forEach(function (item) {
      if (item.id !== hostId) item.classList.remove('aberto');
    });

    const host = document.getElementById(hostId);
    if (host) host.classList.toggle('aberto');
  }

  function fecharDropdownsChecklist() {
    document.querySelectorAll('.wh-multi-dropdown-host.aberto').forEach(function (item) {
      item.classList.remove('aberto');
    });
  }

  function alternarChecklistValor(chave, valor, marcado) {
    const atual = Array.isArray(estadoFormulario[chave]) ? estadoFormulario[chave].slice() : [];
    const existe = atual.includes(valor);

    if (marcado && !existe) atual.push(valor);
    if (!marcado && existe) atual.splice(atual.indexOf(valor), 1);

    estadoFormulario[chave] = atual;

    if (chave === 'eventos') {
      atualizarResumoChecklist('wh-eventos-dropdown-host', resumoEventosSelecionados(atual));
    }
    if (chave === 'monitor_ids') {
      atualizarResumoChecklist('wh-monitor-dropdown-host', resumoMonitoresSelecionados(atual));
    }
  }

  function renderizarWebhooks() {
    const el = document.getElementById('lista-webhooks');
    const contagem = document.getElementById('contagem-webhooks');
    if (!el) return;

    if (contagem) {
      contagem.textContent = webhooks.length + ' configurada' + (webhooks.length !== 1 ? 's' : '');
    }

    if (!webhooks.length) {
      el.innerHTML = `
        <div class="empty-state" style="padding:20px 0;">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" style="margin:0 auto 8px;opacity:.2;display:block;">
            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
          </svg>
          Nenhuma automação configurada ainda. Adicione uma URL para começar a disparar eventos automaticamente.
        </div>`;
      return;
    }

    el.innerHTML = webhooks.map(function (w) {
      const labelAtivo = w.ativo
        ? '<span class="wh-badge wh-badge-ativo">Ativo</span>'
        : '<span class="wh-badge wh-badge-inativo">Pausado</span>';

      const resumoEventos = resumoEventosSelecionados(w.eventos || (w.evento ? [w.evento] : []));
      const pills = [];
      if (Array.isArray(w.monitor_ids) && w.monitor_ids.length) {
        pills.push('<span class="wh-meta-pill wh-meta-pill--monitores" title="' + window.esc(resumoMonitoresSelecionadosLista(w.monitor_ids)) + '">' + window.esc(resumoMonitoresSelecionadosLista(w.monitor_ids)) + '</span>');
      }

      return `
        <div class="wh-webhook-row" id="wh-row-${window.esc(w.id)}">
          <div class="wh-webhook-info">
            <div class="wh-webhook-url">${window.esc(w.url)}</div>
            <div class="wh-webhook-meta">
              <code class="wh-evento-tag" title="${window.esc(resumoEventos)}">${window.esc(resumoEventos)}</code>
              ${labelAtivo}
            </div>
            ${pills.length ? '<div class="wh-meta-pills" style="margin-top:7px;">' + pills.join('') + '</div>' : ''}
          </div>
          <div class="wh-webhook-acoes">
            <button class="wh-btn-icone wh-toggle-btn" data-id="${window.esc(w.id)}" title="${w.ativo ? 'Pausar' : 'Ativar'} automação">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                ${w.ativo ? '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>' : '<polygon points="5 3 19 12 5 21 5 3"/>'}
              </svg>
            </button>
            <button class="wh-btn-icone wh-testar-btn" data-id="${window.esc(w.id)}" title="Testar automação">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
              </svg>
            </button>
            <button class="wh-btn-icone wh-editar-btn" data-id="${window.esc(w.id)}" title="Editar automação">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M12 20h9"/>
                <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/>
              </svg>
            </button>
            <button class="wh-btn-icone wh-remover-btn" data-id="${window.esc(w.id)}" title="Remover automação">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <polyline points="3 6 5 6 21 6"/>
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
              </svg>
            </button>
          </div>
        </div>`;
    }).join('');
  }

  function renderizarLog() {
    const el = document.getElementById('log-disparos');
    if (!el) return;

    if (!logsDisparos.length) {
      el.innerHTML = '<div class="empty-state" style="padding:18px 0;">Nenhum disparo registrado ainda.</div>';
      return;
    }

    el.innerHTML = logsDisparos.map(function (log) {
      const resumoStatus = log.status != null ? String(log.status) : (log.ok ? 'OK' : 'ERRO');
      const duracao = log.duracao_ms != null ? log.duracao_ms + 'ms' : '-';
      const detalhe = log.erro || log.resposta || (log.payload ? JSON.stringify(log.payload, null, 2) : '');
      const expandido = logsExpandidos.has(String(log.id));
      const monitorDisparo = log.payload?.data?.monitor?.nome
        || log.payload?.data?.incidente?.monitor
        || '-';
      const botaoDetalhe = detalhe
        ? `<button class="wh-log-toggle" data-log-id="${window.esc(String(log.id))}">
            ${expandido ? 'Ocultar detalhes' : 'Ver detalhes'}
          </button>`
        : '';

      return `
        <div class="wh-log-row">
          <div class="wh-log-topo">
            <span class="wh-log-ts">${window.esc(formatarQuando(log.created_at))}</span>
            <code class="wh-evento-tag">${window.esc(log.evento)}</code>
            <span class="wh-log-url">${window.esc(hostDaUrl(log.url))}</span>
            <span class="wh-log-status ${log.ok ? 'ok' : 'erro'}">${window.esc(resumoStatus)}</span>
          </div>
          <div class="wh-log-meta-extra">
            <span>ID #${window.esc(String(log.id))}</span>
            <span>Duração: ${window.esc(duracao)}</span>
            <span>Automação: ${window.esc(log.webhook_id || 'manual/teste')}</span>
            <span>Monitor: ${window.esc(monitorDisparo)}</span>
            ${botaoDetalhe}
          </div>
          ${detalhe && expandido ? '<pre class="wh-log-detalhe">' + window.esc(String(detalhe)) + '</pre>' : ''}
        </div>`;
    }).join('');
  }

  function alternarDetalhesLog(id) {
    const chave = String(id);
    if (logsExpandidos.has(chave)) logsExpandidos.delete(chave);
    else logsExpandidos.add(chave);
    renderizarLog();
  }

  function abrirAjudaPlaceholders() {
    document.getElementById('wh-modal-placeholders')?.classList.add('aberto');
  }

  function fecharAjudaPlaceholders() {
    document.getElementById('wh-modal-placeholders')?.classList.remove('aberto');
  }

  function renderizarAjudaPlaceholders() {
    const lista = document.getElementById('wh-placeholders-lista');
    if (!lista) return;

    lista.innerHTML = PLACEHOLDERS.map(function (item) {
      return '<div class="wh-ph-item"><code>' + window.esc(item.key) + '</code><span>' + window.esc(item.desc) + '</span></div>';
    }).join('');
  }

  async function carregarDados() {
    try {
      const dados = await Promise.all([
        apiFetch(API_WEBHOOKS),
        apiFetch(API_LOGS),
        apiFetch(API_MONITORS)
      ]);

      webhooks = Array.isArray(dados[0].webhooks) ? dados[0].webhooks : [];
      logsDisparos = Array.isArray(dados[1].logs) ? dados[1].logs : [];
      monitores = Array.isArray(dados[2].monitors) ? dados[2].monitors : [];

      renderizarDropdownsChecklist();
      renderizarWebhooks();
      renderizarLog();
    } catch (e) {
      if (e.name === 'AbortError') return;
      webhooks = [];
      logsDisparos = [];
      monitores = [];
      renderizarDropdownsChecklist();
      renderizarWebhooks();
      renderizarLog();
      window.mostrarToast?.(e.message || 'Erro ao carregar automações.');
    }
  }

  function mostrarFormulario() {
    const form = document.getElementById('form-novo-webhook');
    const btn = document.getElementById('btn-adicionar-webhook');
    if (form) form.style.display = 'block';
    if (btn) btn.style.display = 'none';
    const titulo = form?.querySelector('.sec-head');
    const botaoSalvar = document.getElementById('btn-salvar-wh');
    if (titulo) titulo.textContent = webhookEmEdicaoId ? 'Editar Automação' : 'Nova Automação';
    if (botaoSalvar) botaoSalvar.lastChild.textContent = webhookEmEdicaoId ? ' Salvar Alterações' : ' Salvar Automação';
    renderizarDropdownsChecklist();
    document.getElementById('wh-input-url')?.focus();
  }

  function ocultarFormulario() {
    const form = document.getElementById('form-novo-webhook');
    const btn = document.getElementById('btn-adicionar-webhook');
    if (form) form.style.display = 'none';
    if (btn) btn.style.display = '';

    webhookEmEdicaoId = null;
    estadoFormulario = criarEstadoFormulario();

    const input = document.getElementById('wh-input-url');
    const textarea = document.getElementById('wh-input-custom-payload');
    if (input) input.value = '';
    if (textarea) textarea.value = '';

    const titulo = form?.querySelector('.sec-head');
    const botaoSalvar = document.getElementById('btn-salvar-wh');
    if (titulo) titulo.textContent = 'Nova Automação';
    if (botaoSalvar) botaoSalvar.lastChild.textContent = ' Salvar Automação';

    renderizarDropdownsChecklist();
    fecharDropdownsChecklist();
  }

  function abrirEdicaoWebhook(id) {
    const webhook = webhooks.find(function (item) { return item.id === id; });
    if (!webhook) {
      window.mostrarToast?.('Automação não encontrada.');
      return;
    }

    webhookEmEdicaoId = id;
    estadoFormulario = {
      eventos: Array.isArray(webhook.eventos) && webhook.eventos.length ? webhook.eventos.slice() : [webhook.evento].filter(Boolean),
      monitor_ids: Array.isArray(webhook.monitor_ids) ? webhook.monitor_ids.slice() : []
    };

    const input = document.getElementById('wh-input-url');
    const textarea = document.getElementById('wh-input-custom-payload');
    if (input) input.value = webhook.url || '';
    if (textarea) textarea.value = webhook.custom_payload_json ? JSON.stringify(webhook.custom_payload || JSON.parse(webhook.custom_payload_json), null, 2) : '';

    mostrarFormulario();
  }

  async function salvarWebhook() {
    const url = document.getElementById('wh-input-url')?.value.trim();
    const payloadCustomizadoBruto = document.getElementById('wh-input-custom-payload')?.value.trim() || '';
    let payloadCustomizado = null;

    if (!url) {
      window.mostrarToast?.('Informe a URL de destino');
      return;
    }

    if (!estadoFormulario.eventos.length) {
      window.mostrarToast?.('Selecione ao menos um evento disparado.');
      return;
    }

    try {
      new URL(url);
    } catch (_) {
      window.mostrarToast?.('URL inválida — inclua http:// ou https://');
      return;
    }

    if (payloadCustomizadoBruto) {
      try {
        payloadCustomizado = JSON.parse(payloadCustomizadoBruto);
      } catch (_) {
        window.mostrarToast?.('O JSON personalizado está inválido.');
        return;
      }
    }

    try {
      const dados = await apiFetch(webhookEmEdicaoId ? (API_WEBHOOKS + '/' + encodeURIComponent(webhookEmEdicaoId)) : API_WEBHOOKS, {
        method: webhookEmEdicaoId ? 'PUT' : 'POST',
        body: JSON.stringify({
          url: url,
          eventos: estadoFormulario.eventos,
          custom_payload: payloadCustomizado,
          monitor_ids: estadoFormulario.monitor_ids
        })
      });

      const novos = Array.isArray(dados.webhooks) && dados.webhooks.length ? dados.webhooks : (dados.webhook ? [dados.webhook] : []);
      if (webhookEmEdicaoId) {
        webhooks = webhooks.map(function (item) {
          return item.id === webhookEmEdicaoId ? (novos[0] || item) : item;
        });
      } else {
        webhooks = novos.concat(webhooks);
      }
      renderizarWebhooks();
      ocultarFormulario();
      window.mostrarToast?.(dados.mensagem || (webhookEmEdicaoId ? 'Automação atualizada.' : 'Automação salva.'));
    } catch (e) {
      if (e.name !== 'AbortError') window.mostrarToast?.(e.message || 'Erro ao salvar automação.');
    }
  }

  async function alternarWebhook(id) {
    try {
      const dados = await apiFetch(API_WEBHOOKS + '/' + encodeURIComponent(id) + '/status', { method: 'PATCH' });
      webhooks = webhooks.map(function (item) {
        return item.id === id ? { ...item, ativo: !!dados.ativo } : item;
      });
      renderizarWebhooks();
      window.mostrarToast?.(dados.mensagem || 'Automação atualizada.');
    } catch (e) {
      if (e.name !== 'AbortError') window.mostrarToast?.(e.message || 'Erro ao alterar automação.');
    }
  }

  async function testarWebhook(id) {
    try {
      const dados = await apiFetch(API_WEBHOOKS + '/' + encodeURIComponent(id) + '/test', { method: 'POST' });
      const mensagem = dados.resultado?.ok
        ? (dados.mensagem || 'Teste enviado.')
        : (dados.resultado?.body || dados.mensagem || 'Falha ao testar automacao.');
      window.mostrarToast?.(mensagem);
      await carregarDados();
    } catch (e) {
      if (e.name !== 'AbortError') window.mostrarToast?.(e.message || 'Erro ao testar automação.');
    }
  }

  async function removerWebhook(id) {
    try {
      const dados = await apiFetch(API_WEBHOOKS + '/' + encodeURIComponent(id), { method: 'DELETE' });
      webhooks = webhooks.filter(function (item) { return item.id !== id; });
      renderizarWebhooks();
      window.mostrarToast?.(dados.mensagem || 'Automação removida.');
    } catch (e) {
      if (e.name !== 'AbortError') window.mostrarToast?.(e.message || 'Erro ao remover automação.');
    }
  }

  function registrarListeners() {
    controladorAbort = new AbortController();
    const sinal = { signal: controladorAbort.signal };

    document.getElementById('btn-adicionar-webhook')?.addEventListener('click', mostrarFormulario, sinal);
    document.getElementById('btn-cancelar-wh')?.addEventListener('click', ocultarFormulario, sinal);
    document.getElementById('btn-salvar-wh')?.addEventListener('click', salvarWebhook, sinal);
    document.getElementById('btn-wh-placeholders')?.addEventListener('click', abrirAjudaPlaceholders, sinal);
    document.getElementById('btn-fechar-placeholders')?.addEventListener('click', fecharAjudaPlaceholders, sinal);
    document.getElementById('wh-modal-placeholders')?.addEventListener('click', function (e) {
      if (e.target.id === 'wh-modal-placeholders' || e.target.closest('[data-close-placeholders]')) {
        fecharAjudaPlaceholders();
      }
    }, sinal);

    document.getElementById('wh-input-url')?.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') salvarWebhook();
    }, sinal);

    document.getElementById('form-novo-webhook')?.addEventListener('click', function (e) {
      const btnChecklist = e.target.closest('.wh-multi-dropdown-btn');
      if (btnChecklist) {
        e.preventDefault();
        e.stopPropagation();
        alternarDropdownChecklist(btnChecklist.dataset.dropdown);
      }
    }, sinal);

    document.getElementById('form-novo-webhook')?.addEventListener('mousedown', function (e) {
      if (e.target.closest('.wh-multi-dropdown-menu')) {
        e.stopPropagation();
      }
    }, sinal);

    document.getElementById('form-novo-webhook')?.addEventListener('change', function (e) {
      const checkbox = e.target.closest('input[type="checkbox"][data-checklist]');
      if (!checkbox) return;
      alternarChecklistValor(checkbox.dataset.checklist, checkbox.value, checkbox.checked);
    }, sinal);

    document.addEventListener('click', function (e) {
      if (!e.target.closest('.wh-multi-dropdown-host')) fecharDropdownsChecklist();
    }, sinal);

    document.getElementById('lista-webhooks')?.addEventListener('click', function (e) {
      const toggle = e.target.closest('.wh-toggle-btn');
      const testar = e.target.closest('.wh-testar-btn');
      const editar = e.target.closest('.wh-editar-btn');
      const remover = e.target.closest('.wh-remover-btn');
      if (toggle) alternarWebhook(toggle.dataset.id);
      if (testar) testarWebhook(testar.dataset.id);
      if (editar) abrirEdicaoWebhook(editar.dataset.id);
      if (remover) removerWebhook(remover.dataset.id);
    }, sinal);

    document.getElementById('log-disparos')?.addEventListener('click', function (e) {
      const botao = e.target.closest('.wh-log-toggle');
      if (botao) alternarDetalhesLog(botao.dataset.logId);
    }, sinal);
  }

  function iniciarWebhooks() {
    destruirWebhooks();
    estadoFormulario = criarEstadoFormulario();
    renderizarAjudaPlaceholders();
    renderizarDropdownsChecklist();
    renderizarWebhooks();
    renderizarLog();
    registrarListeners();
    carregarDados();
  }

  function destruirWebhooks() {
    if (controladorAbort) {
      controladorAbort.abort();
      controladorAbort = null;
    }
  }

  function topbarWebhooks(container) {
    container.innerHTML = `
      <button class="btn-topbar btn-ghost" id="btn-topbar-add-webhook">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
          <line x1="12" y1="5" x2="12" y2="19"></line>
          <line x1="5" y1="12" x2="19" y2="12"></line>
        </svg>
        Nova Automação
      </button>
      <button class="btn-logout" title="Sair">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
          <polyline points="16 17 21 12 16 7"></polyline>
          <line x1="21" y1="12" x2="9" y2="12"></line>
        </svg>
      </button>`;

    document.getElementById('btn-topbar-add-webhook')?.addEventListener('click', function () {
      mostrarFormulario();
    });
  }

  window.iniciarWebhooks = iniciarWebhooks;
  window.destruirWebhooks = destruirWebhooks;
  window.topbarWebhooks = topbarWebhooks;
})();


