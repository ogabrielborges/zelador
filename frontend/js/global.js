/* ============================================================
   /js/global.js
   Responsabilidades:
   - Animação de partículas no canvas #estrelas
   - Configuração do Gravatar e nome do usuário logado
   - Sistema de Toast (notificações rápidas)
   - Lógica dos modais globais (add, edit, delete)
     → os listeners ficam aqui; as ações CRUD ficam em monitores.js
   - Função utilitária de escape HTML (esc)
   ============================================================ */
(function guardaSessao() {
  if (!localStorage.getItem('zelador_auth')) {
    // Substitui a entrada do histórico pela auth.html
    // Assim "Voltar" não retorna ao painel
    window.location.replace('auth.html');
    return;
  }
 
  // Bloqueia popstate: se o usuário navegar "para trás" e
  // chegar aqui sem token, expulsa imediatamente
  window.addEventListener('popstate', function () {
    if (!localStorage.getItem('zelador_auth')) {
      window.location.replace('auth.html');
    }
  });
})();
 
/* ── Botão de sair ─────────────────────────────────────────
   Adicione id="btn-logout" no botão de sair do painel.
────────────────────────────────────────────────────────── */
// Cole no global.js — substitui todo o bloco de guarda anterior
window.addEventListener('pageshow', function (e) {
  // e.persisted = true quando vem do bfcache (botão Voltar)
  if (!localStorage.getItem('zelador_auth')) {
    window.location.replace('auth.html');
  }
});

document.addEventListener('DOMContentLoaded', function () {
  document.getElementById('btn-logout')?.addEventListener('click', function () {
    window.efetuarLogout?.();
  });
});

if (!localStorage.getItem('zelador_auth')) {
  window.location.href = '/auth.html';
}

window.efetuarLogout = function efetuarLogout() {
  localStorage.removeItem('zelador_auth');
  localStorage.removeItem('zelador_user');
  window.location.replace('auth.html');
};

document.addEventListener('click', function (e) {
  const botaoLogout = e.target.closest('.btn-logout');
  if (!botaoLogout) return;
  e.preventDefault();
  window.efetuarLogout();
});

(function () {
  'use strict';

  const PUBLIC_STATUS_ORIGIN = window.location.origin;

  /* ── USUÁRIO LOGADO ──────────────────────────────────────── */
  /* Em produção, esses valores viriam de uma sessão/cookie/API */
  function lerUsuarioSalvo() {
    try {
      const bruto = localStorage.getItem('zelador_user');
      return bruto ? JSON.parse(bruto) : null;
    } catch (_) {
      return null;
    }
  }

  /* ── PARTÍCULAS ──────────────────────────────────────────── */
  (function iniciarParticulas() {
    const canvas = document.getElementById('estrelas');
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    let largura, altura;
    let pontos = [];

    function redimensionar() {
      largura = canvas.width  = window.innerWidth;
      altura  = canvas.height = window.innerHeight;
    }

    function criarPontos() {
      pontos = [];
      for (let i = 0; i < 110; i++) {
        pontos.push({
          x:  Math.random() * 1000,
          y:  Math.random() * 800,
          r:  Math.random() * 0.9 + 0.2,
          a:  Math.random(),
          da: (Math.random() - 0.5) * 0.004,
          dx: (Math.random() - 0.5) * 0.06,
          dy: (Math.random() - 0.5) * 0.04,
        });
      }
    }

    function desenhar() {
      ctx.clearRect(0, 0, largura, altura);
      pontos.forEach((p) => {
        p.a += p.da;
        if (p.a < 0 || p.a > 1) p.da = -p.da;
        p.x = (p.x + p.dx + 1000) % 1000;
        p.y = (p.y + p.dy + 800)  % 800;

        ctx.beginPath();
        ctx.arc(
          (p.x * largura)  / 1000,
          (p.y * altura) / 800,
          p.r, 0, Math.PI * 2
        );
        ctx.fillStyle = `rgba(180,200,255,${p.a * 0.5})`;
        ctx.fill();
      });
      requestAnimationFrame(desenhar);
    }

    redimensionar();
    criarPontos();
    window.addEventListener('resize', redimensionar);
    desenhar();
  })();

  /* ── GRAVATAR ────────────────────────────────────────────── */
  /**
   * Aguarda o CryptoJS carregar (pode ser chamada antes do defer terminar)
   * e então preenche avatar + apelido na sidebar.
   */
  function configurarGravatar() {
    if (typeof CryptoJS === 'undefined') {
      /* CryptoJS ainda nao carregou (defer); tenta novamente em breve */
      setTimeout(configurarGravatar, 80);
      return;
    }

    const usuario = lerUsuarioSalvo();
    const emailNormalizado = (usuario?.email || '').trim().toLowerCase();
    const nomeExibicao = usuario?.apelido || usuario?.nome_completo || 'Minha conta';
    const hash = emailNormalizado ? CryptoJS.MD5(emailNormalizado).toString() : null;
    const src = hash
      ? `https://www.gravatar.com/avatar/${hash}?d=identicon&s=64`
      : 'https://www.gravatar.com/avatar/?d=identicon&s=64';

    const elAvatar = document.querySelector('.user-avatar');
    const elApelido = document.querySelector('.user-nickname');

    if (elAvatar) elAvatar.src = src;
    if (elApelido) elApelido.textContent = nomeExibicao;
  }

  async function sincronizarUsuario() {
    const token = localStorage.getItem('zelador_auth');
    if (!token) {
      configurarGravatar();
      return;
    }

    try {
      const res = await fetch(window.getApiUrl('/api/auth/me'), {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Falha ao buscar perfil.');

      const dados = await res.json();
      if (dados.usuario) {
        localStorage.setItem('zelador_user', JSON.stringify(dados.usuario));
      }
    } catch (_) {
      /* Mantem o cache local se a sincronizacao falhar. */
    } finally {
      configurarGravatar();
    }
  }

  async function abrirPaginaPublicaStatus(e) {
    if (e) e.preventDefault();

    const token = localStorage.getItem('zelador_auth');
    if (!token) {
      window.location.replace('auth.html');
      return;
    }

    try {
      const res = await fetch(window.getApiUrl('/status-config'), {
        headers: { Authorization: `Bearer ${token}` }
      });
      const dados = await res.json().catch(function () { return {}; });

      if (res.status === 401) {
        localStorage.removeItem('zelador_auth');
        localStorage.removeItem('zelador_user');
        window.location.replace('auth.html');
        return;
      }

      if (!res.ok) {
        throw new Error(dados.erro || 'Nao foi possivel carregar a configuracao da pagina publica.');
      }

      const config = dados.configuracao || {};
      let destino = '';

      if (config.tipo_dominio === 'personalizado' && config.dominio_personalizado) {
        destino = `https://${config.dominio_personalizado}`;
      } else if (config.slug) {
        destino = `${PUBLIC_STATUS_ORIGIN}/${encodeURIComponent(config.slug)}`;
      } else {
        mostrarToast('Salve primeiro o slug da pagina publica');
        return;
      }

      window.open(destino, '_blank', 'noopener,noreferrer');
    } catch (erro) {
      mostrarToast(erro.message || 'Erro ao abrir a pagina publica');
    }
  }

  function abrirMenuMobile() {
    document.body.classList.add('menu-mobile-aberto');
  }

  function fecharMenuMobile() {
    document.body.classList.remove('menu-mobile-aberto');
  }

  /* ── TOAST ───────────────────────────────────────────────── */
  let timerToast;

  /**
   * Exibe uma notificação temporária no rodapé da tela.
   * @param {string} mensagem - Texto a exibir
   * @param {number} [duracao=2400] - Tempo em ms antes de sumir
   */
  function mostrarToast(mensagem, duracao = 2400) {
    const el = document.getElementById('toastEl');
    if (!el) return;
    el.textContent = mensagem;
    el.classList.add('show');
    clearTimeout(timerToast);
    timerToast = setTimeout(() => el.classList.remove('show'), duracao);
  }

  /* ── UTILITÁRIO: ESCAPE HTML ─────────────────────────────── */
  /**
   * Escapa caracteres especiais de HTML para evitar XSS ao
   * inserir strings de usuário via innerHTML.
   * @param {string} str
   * @returns {string}
   */
  function esc(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  /* ── MODAIS GLOBAIS ──────────────────────────────────────── */
  /*
   * Os modais de add/edit/delete vivem no index.html e são usados
   * exclusivamente pela tela de Monitores.
   *
   * Aqui registramos apenas os comportamentos GENÉRICOS dos modais
   * (fechar ao clicar no overlay, fechar ao pressionar Esc).
   * As ações de submissão (submitAdd, submitEdit, submitDelete) e
   * a abertura com dados pré-preenchidos são registradas em
   * monitores.js dentro da função iniciarMonitores().
   *
   * Isso garante que os handlers de CRUD só existam enquanto a tela
   * de monitores estiver ativa — evitando vazamentos de memória.
   */

  /** Fecha um modal pelo seu tipo ('add' | 'edit' | 'delete'). */
  function fecharModal(tipo) {
    const el = document.getElementById(`modal-${tipo}`);
    if (el) el.classList.remove('aberto');
  }

  /** Abre um modal pelo seu tipo. */
  function abrirModal(tipo) {
    const el = document.getElementById(`modal-${tipo}`);
    if (el) el.classList.add('aberto');
  }

  /* Fechar ao clicar no fundo do overlay */
  document.addEventListener('click', function (e) {
    if (e.target.classList.contains('modal-overlay')) {
      /* Descobre qual modal está sendo clicado pelo id */
      const tipo = e.target.id.replace('modal-', '');
      fecharModal(tipo);
    }
  });

  /* Fechar todos os modais com a tecla Esc */
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    ['add', 'edit', 'delete'].forEach(fecharModal);
  });

  /* Botões de cancelar (existem no HTML; registramos aqui globalmente) */
  document.getElementById('btn-cancelar-add')?.addEventListener('click',    () => fecharModal('add'));
  document.getElementById('btn-cancelar-edit')?.addEventListener('click',   () => fecharModal('edit'));
  document.getElementById('btn-cancelar-delete')?.addEventListener('click', () => fecharModal('delete'));

  /* Seletor de tipo de monitor no modal de adicionar */
  document.addEventListener('click', function (e) {
    const opt = e.target.closest('.type-opt');
    if (!opt) return;
    document.querySelectorAll('.type-opt').forEach((o) => o.classList.remove('selected'));
    opt.classList.add('selected');
  });

  /* ── ESTADO DO TIPO SELECIONADO ──────────────────────────── */
  /*
   * tipoSelecionado é lido por monitores.js ao submeter o form de adição.
   * Fica aqui porque o seletor de tipo vive no modal global do index.html.
   */
  let tipoSelecionado = 'HTTP/HTTPS';

  function obterTipoSelecionado() {
    const opt = document.querySelector('.type-opt.selected');
    return opt?.dataset.tipo || 'HTTP/HTTPS';
  }

  function resetarSeletorTipo() {
    document.querySelectorAll('.type-opt').forEach((o) => {
      o.classList.toggle('selected', o.dataset.tipo === 'HTTP/HTTPS');
    });
  }

  /* ── EXPOSIÇÃO PÚBLICA ───────────────────────────────────── */
  /*
   * Funções e valores que outros módulos precisam acessar
   * são anexados ao objeto window de forma explícita e documentada.
   */
  window.mostrarToast        = mostrarToast;
  window.esc                 = esc;
  window.abrirModal          = abrirModal;
  window.fecharModal         = fecharModal;
  window.obterTipoSelecionado = obterTipoSelecionado;
  window.resetarSeletorTipo  = resetarSeletorTipo;
  window.fecharMenuMobile    = fecharMenuMobile;

  /* ── INICIALIZAÇÃO ───────────────────────────────────────── */
  document.addEventListener('DOMContentLoaded', sincronizarUsuario);
  document.addEventListener('DOMContentLoaded', function () {
    document.querySelector('.btn-visit-page')?.addEventListener('click', abrirPaginaPublicaStatus);
    document.getElementById('btn-menu-mobile')?.addEventListener('click', abrirMenuMobile);
    document.getElementById('mobile-backdrop')?.addEventListener('click', fecharMenuMobile);
  });

  document.addEventListener('click', function (e) {
    if (e.target.closest('.nav-item[data-rota]')) {
      fecharMenuMobile();
    }
  });

})();

