(function () {
  'use strict';

  const API = window.getApiUrl('/api/auth');
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token');
  const uid = params.get('uid');

  let forcaSenha = 0;
  let linkValido = false;

  const SVG_OLHO_ABERTO = `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>`;
  const SVG_OLHO_FECHADO = `<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>`;

  function setMensagem(tipo, texto) {
    const el = document.getElementById('msg-redefinir');
    if (!el) return;
    el.className = `auth-mensagem ${tipo}`;
    el.textContent = String(texto);
  }

  function alternarSenha(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;

    const visivel = input.type === 'text';
    input.type = visivel ? 'password' : 'text';
    const svg = btn.querySelector('svg');
    if (svg) svg.innerHTML = visivel ? SVG_OLHO_ABERTO : SVG_OLHO_FECHADO;
  }

  function atualizarBotao() {
    const btn = document.getElementById('btn-redefinir');
    const nova = document.getElementById('nova-senha')?.value || '';
    const confirmar = document.getElementById('confirmar-senha')?.value || '';
    if (!btn) return;

    btn.disabled = !linkValido || forcaSenha < 4 || !nova || nova !== confirmar;
  }

  function avaliarSenha(val) {
    const wrap = document.getElementById('senha-forca-wrap');
    const barra = document.getElementById('senha-forca-barra');
    const texto = document.getElementById('senha-forca-texto');
    if (!barra) return;

    if (wrap) wrap.style.display = val.length ? 'block' : 'none';
    if (!val) {
      forcaSenha = 0;
      barra.className = 'senha-forca-barra';
      if (texto) {
        texto.className = 'senha-forca-texto';
        texto.textContent = '';
      }
      ['req-tamanho', 'req-letra', 'req-numero', 'req-especial'].forEach((id) => {
        document.getElementById(id)?.classList.remove('ok');
      });
      atualizarBotao();
      return;
    }

    const temTamanho = val.length >= 8;
    const temLetra = /[a-zA-Z]/.test(val);
    const temNumero = /\d/.test(val);
    const temEspecial = /[^a-zA-Z0-9]/.test(val);

    document.getElementById('req-tamanho')?.classList.toggle('ok', temTamanho);
    document.getElementById('req-letra')?.classList.toggle('ok', temLetra);
    document.getElementById('req-numero')?.classList.toggle('ok', temNumero);
    document.getElementById('req-especial')?.classList.toggle('ok', temEspecial);

    const pts = [temTamanho, temLetra, temNumero, temEspecial].filter(Boolean).length;
    forcaSenha = pts;

    const labels = ['', 'Muito fraca', 'Fraca', 'Moderada', 'Forte'];
    barra.className = `senha-forca-barra${pts ? ` nivel-${pts}` : ''}`;
    if (texto) {
      texto.className = `senha-forca-texto${pts ? ` nivel-${pts}` : ''}`;
      texto.textContent = labels[pts] || '';
    }

    atualizarBotao();
  }

  async function validarLink() {
    const form = document.getElementById('form-redefinir');
    const subtitulo = document.getElementById('redefinir-subtitulo');

    if (!token || !uid) {
      linkValido = false;
      if (form) form.style.display = 'none';
      if (subtitulo) subtitulo.textContent = 'O link recebido nao possui os dados necessarios para redefinir sua senha.';
      setMensagem('erro', 'Link invalido. Solicite uma nova recuperacao de senha.');
      return;
    }

    try {
      const res = await fetch(`${API}/reset-password/validate?token=${encodeURIComponent(token)}&uid=${encodeURIComponent(uid)}`);
      const dados = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(dados.erro || 'Link invalido ou expirado.');

      linkValido = true;
      if (subtitulo) subtitulo.textContent = 'Defina uma nova senha segura para voltar ao painel.';
      setMensagem('info', 'Link validado. Agora e so escolher sua nova senha.');
      atualizarBotao();
    } catch (err) {
      linkValido = false;
      if (form) form.style.display = 'none';
      if (subtitulo) subtitulo.textContent = 'Este link expirou ou ja nao e mais valido.';
      setMensagem('erro', err.message);
    }
  }

  async function redefinirSenha() {
    const btn = document.getElementById('btn-redefinir');
    const nova = document.getElementById('nova-senha')?.value || '';
    const confirmar = document.getElementById('confirmar-senha')?.value || '';

    if (!linkValido) {
      setMensagem('erro', 'Seu link nao esta valido para redefinir a senha.');
      return;
    }

    if (nova !== confirmar) {
      setMensagem('erro', 'As senhas nao coincidem.');
      return;
    }

    if (forcaSenha < 4) {
      setMensagem('erro', 'A senha deve atender aos quatro requisitos.');
      return;
    }

    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Salvando...';
      }

      const res = await fetch(`${API}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid, token, novaSenha: nova })
      });
      const dados = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(dados.erro || 'Nao foi possivel redefinir a senha.');

      setMensagem('sucesso', 'Senha redefinida com sucesso. Voce sera levado para o login.');
      document.getElementById('form-redefinir')?.setAttribute('aria-busy', 'true');
      setTimeout(function () {
        window.location.href = 'auth.html';
      }, 1800);
    } catch (err) {
      setMensagem('erro', err.message);
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Redefinir senha';
      }
    }
  }

  (function iniciarParticulas() {
    const canvas = document.getElementById('estrelas-auth');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let largura;
    let altura;
    let pontos = [];

    function resize() {
      largura = canvas.width = window.innerWidth;
      altura = canvas.height = window.innerHeight;
    }

    function criarPontos() {
      pontos = [];
      for (let i = 0; i < 110; i += 1) {
        pontos.push({
          x: Math.random() * 1000,
          y: Math.random() * 800,
          r: Math.random() * 0.9 + 0.2,
          a: Math.random(),
          da: (Math.random() - 0.5) * 0.004,
          dx: (Math.random() - 0.5) * 0.06,
          dy: (Math.random() - 0.5) * 0.04
        });
      }
    }

    function draw() {
      ctx.clearRect(0, 0, largura, altura);
      pontos.forEach(function (p) {
        p.a += p.da;
        if (p.a < 0 || p.a > 1) p.da = -p.da;
        p.x = (p.x + p.dx + 1000) % 1000;
        p.y = (p.y + p.dy + 800) % 800;

        ctx.beginPath();
        ctx.arc((p.x * largura) / 1000, (p.y * altura) / 800, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(180,200,255,${p.a * 0.5})`;
        ctx.fill();
      });
      requestAnimationFrame(draw);
    }

    resize();
    criarPontos();
    window.addEventListener('resize', resize);
    draw();
  })();

  document.addEventListener('DOMContentLoaded', function () {
    document.getElementById('btn-toggle-nova')?.addEventListener('click', function () {
      alternarSenha('nova-senha', this);
    });
    document.getElementById('btn-toggle-confirmar')?.addEventListener('click', function () {
      alternarSenha('confirmar-senha', this);
    });
    document.getElementById('nova-senha')?.addEventListener('input', function (e) {
      avaliarSenha(e.target.value);
    });
    document.getElementById('confirmar-senha')?.addEventListener('input', atualizarBotao);
    document.getElementById('btn-redefinir')?.addEventListener('click', redefinirSenha);
    validarLink();
  });
})();

