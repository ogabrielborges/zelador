/* ============================================================
   /js/perfil.js
   Logica completa da tela de edicao de perfil.
   ============================================================ */

(function () {
  'use strict';

  const API_URL = window.getApiUrl('/api/auth');

  let controladorAbort = null;
  let forcaSenha = 0;

  const SVG_OLHO_ABERTO = `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>`;
  const SVG_OLHO_FECHADO = `<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>`;

  function obterToken() {
    return localStorage.getItem('zelador_auth');
  }

  function obterUsuarioLocal() {
    try {
      const bruto = localStorage.getItem('zelador_user');
      return bruto ? JSON.parse(bruto) : null;
    } catch (_) {
      return null;
    }
  }

  function salvarUsuarioLocal(usuario) {
    localStorage.setItem('zelador_user', JSON.stringify(usuario));
  }

  function limparSessao() {
    localStorage.removeItem('zelador_auth');
    localStorage.removeItem('zelador_user');
  }

  function redirecionarLogin() {
    limparSessao();
    window.location.href = 'auth.html';
  }

  async function apiFetch(rota, opcoes = {}) {
    const token = obterToken();
    const headers = {
      'Content-Type': 'application/json',
      ...(opcoes.headers || {})
    };

    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${API_URL}${rota}`, {
      ...opcoes,
      headers,
      signal: controladorAbort?.signal
    });

    const dados = await res.json().catch(() => ({}));

    if (res.status === 401) {
      redirecionarLogin();
      throw new Error('Sua sessao expirou. Faca login novamente.');
    }

    if (!res.ok) {
      throw new Error(dados.erro || 'Nao foi possivel concluir a operacao.');
    }

    return dados;
  }

  function topbarPerfil(container) {
    container.innerHTML = `
      <button class="btn-logout" id="btn-sair-perfil" title="Sair">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none"
             stroke="currentColor" stroke-width="1.8"
             stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
          <polyline points="16 17 21 12 16 7"/>
          <line x1="21" y1="12" x2="9" y2="12"/>
        </svg>
      </button>`;

    document.getElementById('btn-sair-perfil')?.addEventListener('click', redirecionarLogin);
  }

  function atualizarBadgeVerificacao(usuario) {
    const badge = document.getElementById('badge-email-pendente');
    if (!badge) return;
    badge.style.display = usuario?.email_verificado ? 'none' : 'inline-flex';
  }

  function atualizarAvatar(user) {
    const img = document.getElementById('perfil-avatar-img');
    if (!img) return;

    if (typeof CryptoJS !== 'undefined' && user?.email) {
      const emailLimpo = user.email.trim().toLowerCase();
      const hash = CryptoJS.MD5(emailLimpo).toString();
      img.src = `https://www.gravatar.com/avatar/${hash}?d=identicon&s=160`;
      return;
    }

    img.src = 'https://www.gravatar.com/avatar/?d=identicon&s=160';
  }

  function preencherDados(usuario = obterUsuarioLocal()) {
    if (!usuario) return;

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val || '';
    };
    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val || '';
    };

    atualizarAvatar(usuario);
    setTxt('perfil-avatar-nome', usuario.apelido || usuario.nome_completo || 'Minha conta');
    setTxt('perfil-avatar-email', usuario.email || '');

    setVal('perfil-nome', usuario.nome_completo);
    setVal('perfil-apelido', usuario.apelido);
    setVal('perfil-email', usuario.email);

    atualizarBadgeVerificacao(usuario);
  }

  window.alternarSenhaPerfil = function (inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;

    const visivel = input.type === 'text';
    input.type = visivel ? 'password' : 'text';

    const svg = btn.querySelector('svg');
    if (svg) svg.innerHTML = visivel ? SVG_OLHO_ABERTO : SVG_OLHO_FECHADO;
  };

  window.avaliarSenhaPerfil = function (val) {
    const wrap = document.getElementById('perfil-senha-forca');
    const barra = document.getElementById('perfil-senha-barra');
    const texto = document.getElementById('perfil-senha-texto');
    if (!barra) return;

    if (wrap) wrap.classList.toggle('visivel', val.length > 0);
    if (!val) {
      forcaSenha = 0;
      barra.className = 'perfil-senha-barra';
      if (texto) {
        texto.className = 'perfil-senha-texto';
        texto.textContent = '';
      }
      return;
    }

    const pts = [
      val.length >= 8,
      /[a-zA-Z]/.test(val),
      /\d/.test(val),
      /[^a-zA-Z0-9]/.test(val)
    ].filter(Boolean).length;

    forcaSenha = pts;

    const labels = ['', 'Muito fraca', 'Fraca', 'Moderada', 'Forte'];
    barra.className = `perfil-senha-barra${pts ? ` nivel-${pts}` : ''}`;

    if (texto) {
      texto.className = `perfil-senha-texto${pts ? ` nivel-${pts}` : ''}`;
      texto.textContent = labels[pts] || '';
    }

    verificarSenhaPerfil();
  };

  window.verificarSenhaPerfil = function () {
    const nova = document.getElementById('perfil-senha-nova')?.value || '';
    const conf = document.getElementById('perfil-senha-confirmar');
    if (!conf || !conf.value) return;

    conf.classList.toggle('perfil-input-valido', nova === conf.value);
    conf.classList.toggle('perfil-input-invalido', nova !== conf.value);
  };

  window.salvarDados = async function () {
    const apelido = document.getElementById('perfil-apelido')?.value.trim();
    const emailNovo = document.getElementById('perfil-email')?.value.trim();
    const btn = document.getElementById('btn-salvar-dados');

    limparMensagem('dados');

    if (!apelido) return exibirMensagem('dados', 'erro', 'O apelido e obrigatorio.');
    if (!emailNovo) return exibirMensagem('dados', 'erro', 'O e-mail e obrigatorio.');

    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Salvando...';
      }

      const dados = await apiFetch('/update-profile', {
        method: 'PUT',
        body: JSON.stringify({ apelido, email: emailNovo })
      });

      if (dados.usuario) {
        salvarUsuarioLocal(dados.usuario);
        preencherDados(dados.usuario);
      }

      exibirMensagem('dados', dados.emailAlterado ? 'info' : 'sucesso', dados.mensagem || 'Informacoes atualizadas!');

      if (dados.emailAlterado) {
        setTimeout(redirecionarLogin, 2500);
      }
    } catch (err) {
      exibirMensagem('dados', 'erro', err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Salvar Informacoes';
      }
    }
  };

  window.salvarSenha = async function () {
    const atual = document.getElementById('perfil-senha-atual')?.value || '';
    const nova = document.getElementById('perfil-senha-nova')?.value || '';
    const confirmar = document.getElementById('perfil-senha-confirmar')?.value || '';
    const btn = document.getElementById('btn-salvar-senha');

    limparMensagem('senha');

    if (!atual) return exibirMensagem('senha', 'erro', 'Informe sua senha atual.');
    if (nova !== confirmar) return exibirMensagem('senha', 'erro', 'As senhas nao coincidem.');
    if (forcaSenha < 4) return exibirMensagem('senha', 'erro', 'Nova senha muito fraca.');

    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Atualizando...';
      }

      const dados = await apiFetch('/change-password', {
        method: 'PUT',
        body: JSON.stringify({ senhaAtual: atual, novaSenha: nova })
      });

      if (dados.token) localStorage.setItem('zelador_auth', dados.token);
      exibirMensagem('senha', 'sucesso', dados.mensagem || 'Senha atualizada com sucesso!');
      ['perfil-senha-atual', 'perfil-senha-nova', 'perfil-senha-confirmar'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });

      const forca = document.getElementById('perfil-senha-forca');
      const barra = document.getElementById('perfil-senha-barra');
      const texto = document.getElementById('perfil-senha-texto');
      if (forca) forca.classList.remove('visivel');
      if (barra) barra.className = 'perfil-senha-barra';
      if (texto) {
        texto.className = 'perfil-senha-texto';
        texto.textContent = '';
      }
      forcaSenha = 0;
    } catch (err) {
      exibirMensagem('senha', 'erro', err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Atualizar Senha';
      }
    }
  };


  window.abrirModalExcluirConta = function () {
    const email = document.getElementById('perfil-email')?.value || 'seu e-mail';
    const confirmacao = confirm('Por seguranca, a exclusao de conta deve ser solicitada via e-mail. Deseja abrir o suporte?');
    if (confirmacao) {
      window.location.href = `mailto:suporte@zelador.me?subject=Exclusao de Conta - ${email}&body=Ola, desejo excluir minha conta e todos os dados associados.`;
    }
  };

  async function sincronizarPerfil() {
    const token = obterToken();
    if (!token) {
      redirecionarLogin();
      return;
    }

    try {
      const dados = await apiFetch('/me', { method: 'GET' });
      if (dados.usuario) {
        salvarUsuarioLocal(dados.usuario);
        preencherDados(dados.usuario);
      }
    } catch (err) {
      if (!/sessao expirou/i.test(err.message)) {
        exibirMensagem('dados', 'erro', err.message);
        preencherDados();
      }
    }
  }

  function exibirMensagem(secao, tipo, html) {
    const el = document.getElementById(`msg-${secao}`);
    if (!el) return;
    el.className = `perfil-mensagem ${tipo}`;
    el.textContent = String(html);
  }

  function limparMensagem(secao) {
    const el = document.getElementById(`msg-${secao}`);
    if (el) {
      el.className = 'perfil-mensagem';
      el.innerHTML = '';
    }
  }

  function iniciarPerfil() {
    destruirPerfil();
    controladorAbort = new AbortController();
    preencherDados();
    sincronizarPerfil();
  }

  function destruirPerfil() {
    if (controladorAbort) controladorAbort.abort();
    controladorAbort = null;
    forcaSenha = 0;
  }

  window.topbarPerfil = topbarPerfil;
  window.iniciarPerfil = iniciarPerfil;
  window.destruirPerfil = destruirPerfil;
})();

