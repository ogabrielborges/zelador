/* ============================================================
   /js/auth.js — zelador.me Auth
   ============================================================ */

(function () {
  'use strict';

  /* ─────────────────────────────────────────────────────────
     ESTADO
  ───────────────────────────────────────────────────────── */
  const estado = {
    senhaForca:       0,
    termosUsoAceito:  false,
    termosRespAceito: false,
    /* Modal */
    termosModalTipo:  null,   // 'uso' | 'resp'
    termosModalModo:  null,   // 'leitura' | 'aceite'
    termosUsoLido:    false,
    termosRespLido:   false,
  };

  /* ─────────────────────────────────────────────────────────
     CONTEÚDO DOS TERMOS
  ───────────────────────────────────────────────────────── */
  const CONTEUDO_TERMOS = {
    uso: {
      titulo: 'Termos de Uso',
      html: `
        <h3>1. Aceitação dos Termos</h3>
        <p>Ao acessar e utilizar a plataforma zelador.me ("Plataforma"), você concorda em cumprir e estar vinculado a estes Termos de Uso. Se você não concordar com qualquer parte destes termos, não poderá acessar a Plataforma.</p>
        <h3>2. Descrição do Serviço</h3>
        <p>O zelador.me é uma plataforma de monitoramento de uptime e desempenho de serviços digitais. A Plataforma permite que usuários cadastrados monitorem a disponibilidade de URLs, APIs e servidores, recebam alertas e acessem relatórios históricos.</p>
        <h3>3. Conta de Usuário</h3>
        <p>Para utilizar os serviços, você deve criar uma conta fornecendo informações precisas e completas. Você é responsável por manter a confidencialidade de suas credenciais e por todas as atividades realizadas em sua conta.</p>
        <h3>4. Uso Aceitável</h3>
        <p>Você concorda em utilizar a Plataforma somente para fins legais. É expressamente proibido: (i) monitorar serviços de terceiros sem autorização; (ii) realizar ataques de negação de serviço; (iii) tentar obter acesso não autorizado; (iv) revender o acesso à Plataforma.</p>
        <h3>5. Propriedade Intelectual</h3>
        <p>Todo o conteúdo da Plataforma, incluindo textos, gráficos, logotipos, ícones, imagens e software, é de propriedade do zelador.me e está protegido por leis de propriedade intelectual.</p>
        <h3>6. Limitação de Responsabilidade</h3>
        <p>A Plataforma é fornecida "como está", sem garantias de qualquer tipo. O zelador.me não garante que o serviço será ininterrupto ou completamente livre de erros. Em nenhuma circunstância seremos responsáveis por danos indiretos ou consequenciais.</p>
        <h3>7. Privacidade e Dados</h3>
        <p>A coleta e uso de informações pessoais são regidos por nossa Política de Privacidade. Ao utilizar a Plataforma, você consente com a coleta e uso de suas informações conforme descrito na referida política.</p>
        <h3>8. Modificações</h3>
        <p>Reservamo-nos o direito de modificar estes Termos a qualquer momento. O uso contínuo da Plataforma após a publicação das alterações constitui aceitação dos novos termos.</p>
        <h3>9. Encerramento</h3>
        <p>Podemos encerrar ou suspender sua conta imediatamente, sem aviso prévio, por qualquer motivo, incluindo violação destes Termos.</p>
        <h3>10. Lei Aplicável</h3>
        <p>Estes Termos serão regidos pelas leis da República Federativa do Brasil. Qualquer disputa será submetida à jurisdição exclusiva dos tribunais competentes do Brasil.</p>`,
    },
    resp: {
      titulo: 'Termo de Responsabilidade',
      html: `
        <h3>1. Declaração de Responsabilidade</h3>
        <p>Ao utilizar os serviços de monitoramento do zelador.me, você declara ter plena capacidade civil para assumir as obrigações previstas neste instrumento, respondendo civil e criminalmente por qualquer conduta contrária à lei ou a estes termos.</p>
        <h3>2. Uso Responsável dos Recursos</h3>
        <p>Você se compromete a utilizar os recursos de monitoramento de forma responsável, respeitando os limites do plano contratado e não realizando chamadas excessivas que possam impactar outros usuários.</p>
        <h3>3. Confidencialidade das Credenciais</h3>
        <p>Você assume total responsabilidade pela guarda e sigilo de suas credenciais de acesso (e-mail, senha e chaves de API). Qualquer ação realizada com suas credenciais será de sua exclusiva responsabilidade.</p>
        <h3>4. Veracidade das Informações</h3>
        <p>Você declara que todas as informações fornecidas no cadastro e durante o uso da Plataforma são verdadeiras, precisas e atualizadas. A prestação de informações falsas pode resultar no cancelamento imediato da conta.</p>
        <h3>5. Conformidade Legal</h3>
        <p>Você declara estar em conformidade com todas as leis e regulamentos aplicáveis ao seu uso da Plataforma, incluindo a LGPD e quaisquer outras normas pertinentes à sua atividade.</p>
        <h3>6. Indenização</h3>
        <p>Você concorda em indenizar e isentar o zelador.me, seus diretores, funcionários e parceiros de quaisquer reclamações, danos ou despesas decorrentes do seu uso da Plataforma ou violação deste Termo.</p>
        <h3>7. Aceitação Eletrônica</h3>
        <p>A marcação do checkbox correspondente a este Termo constitui sua assinatura eletrônica e tem plena validade jurídica, nos termos da legislação brasileira vigente sobre documentos eletrônicos.</p>`,
    },
  };

  /* ─────────────────────────────────────────────────────────
     PARTÍCULAS DE FUNDO
  ───────────────────────────────────────────────────────── */
  (function iniciarParticulas() {
    const canvas = document.getElementById('estrelas-auth');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let W, H, pts = [];

    function resize() { W = canvas.width = innerWidth; H = canvas.height = innerHeight; }
    function criarPontos() {
      pts = [];
      for (let i = 0; i < 110; i++) pts.push({
        x: Math.random() * 1000, y: Math.random() * 800,
        r: Math.random() * .9 + .2, a: Math.random(),
        da: (Math.random() - .5) * .004,
        dx: (Math.random() - .5) * .06, dy: (Math.random() - .5) * .04,
      });
    }
    function draw() {
      ctx.clearRect(0, 0, W, H);
      pts.forEach(p => {
        p.a += p.da; if (p.a < 0 || p.a > 1) p.da = -p.da;
        p.x = (p.x + p.dx + 1000) % 1000; p.y = (p.y + p.dy + 800) % 800;
        ctx.beginPath(); ctx.arc(p.x * W / 1000, p.y * H / 800, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(180,200,255,${p.a * .5})`; ctx.fill();
      });
      requestAnimationFrame(draw);
    }
    resize(); criarPontos(); addEventListener('resize', resize); draw();
  })();

  /* ─────────────────────────────────────────────────────────
     Confirmação de e-mail pela URL
  ───────────────────────────────────────────────────────── */
  (function capturarConfirmacaoEmail() {
    const params     = new URLSearchParams(window.location.search);
    const confirmado = params.get('email_confirmado');
    const verificar  = params.get('verificar');

    // Link de confirmação de e-mail clicado no e-mail
    // Bate na API e exibe resultado quando o DOM estiver pronto
    if (verificar) {
      window.history.replaceState({}, '', window.location.pathname);
      window.addEventListener('DOMContentLoaded', function () {
        window.alternarPainel('login');
        exibirMensagem('login', 'info', 'Verificando seu e-mail…');

        fetch(window.getApiUrl('/api/auth/verificar-email?token=' + verificar))
          .then(function (res) {
            // A API redireciona (302) para auth.html?email_confirmado=1
            // mas como o fetch segue o redirect, pode cair aqui ou
            // a página já ter recarregado. Tratamos ambos os casos.
            if (res.ok || res.redirected) {
              exibirMensagem('login', 'sucesso', 'E-mail confirmado! Agora você já pode entrar.');
            } else {
              return res.json().then(function (d) {
                exibirMensagem('login', 'erro', d.erro || 'Link inválido ou já utilizado.');
              });
            }
          })
          .catch(function () {
            exibirMensagem('login', 'erro', 'Não foi possível confirmar. Tente novamente.');
          });
      });
      return;
    }

    // Redirecionamento da API após verificação bem-sucedida
    if (confirmado === '1') {
      window.history.replaceState({}, '', window.location.pathname);
      window.addEventListener('DOMContentLoaded', function () {
        window.alternarPainel('login');
        exibirMensagem('login', 'sucesso', 'E-mail confirmado! Agora você já pode entrar.');
      });
      return;
    }

  })();

  /* ─────────────────────────────────────────────────────────
     FIX 3: bloqueia history.back() após logout
     Garante que pressionar Voltar não retorna ao painel.
  ───────────────────────────────────────────────────────── */
  window.history.replaceState(null, '', window.location.href);
  window.addEventListener('popstate', function () {
    window.location.replace('auth.html');
  });

  /* ─────────────────────────────────────────────────────────
     PERSISTÊNCIA DE PAINEL (F5 mantém a tela)
  ───────────────────────────────────────────────────────── */
  const CHAVE_PAINEL = 'zelador_auth_painel';

  /* ─────────────────────────────────────────────────────────
     ALTERNÂNCIA DE PAINÉIS
  ───────────────────────────────────────────────────────── */
  window.alternarPainel = function (qual) {
    ['login', 'cadastro', 'recuperar'].forEach(p => {
      document.getElementById(`painel-${p}`)?.classList.remove('ativo');
    });
    document.getElementById(`painel-${qual}`)?.classList.add('ativo');

    /* Card alargado só no cadastro */
    const card = document.getElementById('auth-card');
    if (card) card.classList.toggle('modo-cadastro', qual === 'cadastro');

    /* Limpa mensagens */
    ['login', 'cadastro', 'recuperar'].forEach(limparMensagem);

    /* Persiste para o F5 */
    try { sessionStorage.setItem(CHAVE_PAINEL, qual); } catch (_) {}

    /* Atualiza título da aba */
    const titulos = { login: 'Entrar', cadastro: 'Criar conta', recuperar: 'Recuperar senha' };
    document.title = `zelador.me — ${titulos[qual] || 'Auth'}`;
  };

  /* Restaura o painel ao carregar/F5 */
  document.addEventListener('DOMContentLoaded', function () {
    let painel = 'login';
    try { painel = sessionStorage.getItem(CHAVE_PAINEL) || 'login'; } catch (_) {}
    window.alternarPainel(painel);

    /* Eventos de input para atualizar botão cadastrar */
    ['cad-nome', 'cad-apelido', 'cad-email'].forEach(id => {
      document.getElementById(id)?.addEventListener('input', atualizarBotaoCadastro);
    });

    /* Enter nos campos submete o form correto */
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      const painel = document.querySelector('.auth-painel.ativo')?.id;
      if (painel === 'painel-login')     submeterLogin();
      if (painel === 'painel-recuperar') submeterRecuperacao();
    });

    /* Fecha modal com Esc */
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') fecharTermos();
    });

    /* Fecha modal clicando no overlay */
    document.getElementById('modal-termos')?.addEventListener('click', function (e) {
      if (e.target === this) fecharTermos();
    });
  });

  /* ─────────────────────────────────────────────────────────
     MOSTRAR/OCULTAR SENHA
  ───────────────────────────────────────────────────────── */
  const SVG_OLHO_ABERTO = `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>`;
  const SVG_OLHO_FECHADO = `<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>`;

  window.alternarSenha = function (inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const visivel = input.type === 'text';
    input.type = visivel ? 'password' : 'text';
    const svg = btn.querySelector('svg');
    if (svg) svg.innerHTML = visivel ? SVG_OLHO_ABERTO : SVG_OLHO_FECHADO;
  };

  /* ─────────────────────────────────────────────────────────
     FORÇA DA SENHA
  ───────────────────────────────────────────────────────── */
  window.avaliarSenha = function (val) {
    const wrap  = document.getElementById('senha-forca-wrap');
    const barra = document.getElementById('senha-forca-barra');
    const texto = document.getElementById('senha-forca-texto');
    if (!barra) return;

    if (wrap) wrap.style.display = val.length ? 'block' : 'none';
    if (!val) { estado.senhaForca = 0; barra.className = 'senha-forca-barra'; atualizarBotaoCadastro(); return; }

    const temTamanho  = val.length >= 8;
    const temLetra    = /[a-zA-Z]/.test(val);
    const temNumero   = /\d/.test(val);
    const temEspecial = /[^a-zA-Z0-9]/.test(val);

    document.getElementById('req-tamanho')?.classList.toggle('ok', temTamanho);
    document.getElementById('req-letra')?.classList.toggle('ok', temLetra);
    document.getElementById('req-numero')?.classList.toggle('ok', temNumero);
    document.getElementById('req-especial')?.classList.toggle('ok', temEspecial);

    const pts = [temTamanho, temLetra, temNumero, temEspecial].filter(Boolean).length;
    estado.senhaForca = pts;

    const labels = ['', 'Muito fraca', 'Fraca', 'Moderada', 'Forte'];
    barra.className = `senha-forca-barra${pts ? ` nivel-${pts}` : ''}`;
    if (texto) { texto.className = `senha-forca-texto${pts ? ` nivel-${pts}` : ''}`; texto.textContent = labels[pts] || ''; }

    const inp = document.getElementById('cad-senha');
    if (inp) { inp.classList.toggle('valido', pts === 4); inp.classList.toggle('invalido', pts < 2 && val.length > 0); }

    verificarConfirmacao();
    atualizarBotaoCadastro();
  };

  window.verificarConfirmacao = function () {
    const senha = document.getElementById('cad-senha')?.value || '';
    const conf  = document.getElementById('cad-confirmar');
    if (!conf || !conf.value) return;
    conf.classList.toggle('valido',   senha === conf.value);
    conf.classList.toggle('invalido', senha !== conf.value);
    atualizarBotaoCadastro();
  };

  function atualizarBotaoCadastro() {
    const btn  = document.getElementById('btn-cadastrar');
    if (!btn) return;
    const nome  = (document.getElementById('cad-nome')?.value  || '').trim();
    const email = (document.getElementById('cad-email')?.value || '').trim();
    const senha = document.getElementById('cad-senha')?.value  || '';
    const conf  = document.getElementById('cad-confirmar')?.value || '';
    btn.disabled = !(
      nome.length >= 2 &&
      email.includes('@') &&
      estado.senhaForca === 4 &&
      senha === conf && conf.length > 0 &&
      estado.termosUsoAceito &&
      estado.termosRespAceito
    );
  }

  /* ─────────────────────────────────────────────────────────
     SISTEMA DE TERMOS — modal único reutilizável

     DOIS MODOS:
       'leitura' → aberto pelo link do nome do termo
                   Sem botão Concordo, só "Fechar"
                   Não marca checkbox ao fechar

       'aceite'  → aberto pelo clique na checkbox
                   Com barra de progresso e botão "Concordo"
                   Só habilita Concordo ao rolar até o fim
                   Ao clicar Concordo: marca a checkbox e fecha
  ───────────────────────────────────────────────────────── */

  /* Abrir em modo LEITURA (clique no link do nome) */
  window.abrirTermosLeitura = function (tipo) {
    abrirModal(tipo, 'leitura');
  };

  /* Abrir em modo ACEITE (clique na checkbox) */
  window.clicarCheckbox = function (tipo) {
    const jaAceito = tipo === 'uso' ? estado.termosUsoAceito : estado.termosRespAceito;
    if (jaAceito) {
      /* Desmarcar */
      if (tipo === 'uso')  estado.termosUsoAceito  = false;
      if (tipo === 'resp') estado.termosRespAceito = false;
      /* Reseta leitura para forçar rolar novamente na próxima vez */
      if (tipo === 'uso')  estado.termosUsoLido  = false;
      if (tipo === 'resp') estado.termosRespLido = false;
      atualizarCheckboxVisual(tipo, false);
      atualizarBotaoCadastro();
      return;
    }
    abrirModal(tipo, 'aceite');
  };

  function abrirModal(tipo, modo) {
    const overlay   = document.getElementById('modal-termos');
    const tituloEl  = document.getElementById('termos-titulo-modal');
    const corpo     = document.getElementById('termos-corpo-conteudo');
    const badge     = document.getElementById('termos-modo-badge');
    const progBarra = document.getElementById('termos-progresso-barra');
    const aviso     = document.getElementById('termos-aviso-leitura');
    const btnConc   = document.getElementById('termos-btn-concordar');
    const btnCanc   = document.getElementById('termos-btn-cancelar');
    const footer    = document.getElementById('termos-footer');
    if (!overlay) return;

    estado.termosModalTipo = tipo;
    estado.termosModalModo = modo;

    /* Preenche conteúdo */
    const dados = CONTEUDO_TERMOS[tipo];
    if (tituloEl) tituloEl.textContent = dados.titulo;
    if (corpo)    corpo.innerHTML = dados.html;

    /* Reseta scroll */
    if (corpo) corpo.scrollTop = 0;

    /* Configura badge */
    if (badge) {
      badge.textContent = modo === 'leitura' ? 'Leitura' : 'Aceite';
      badge.className   = `termos-modo-badge ${modo}`;
    }

    /* Barra de progresso */
    const jaLido = tipo === 'uso' ? estado.termosUsoLido : estado.termosRespLido;
    if (progBarra) progBarra.style.transform = jaLido ? 'scaleX(1)' : 'scaleX(0)';

    if (modo === 'leitura') {
      /* MODO LEITURA: esconde área de aceite, mostra só Fechar */
      if (aviso)   aviso.style.display   = 'none';
      if (btnConc) btnConc.style.display = 'none';
      if (btnCanc) { btnCanc.textContent = 'Fechar'; }
      if (footer)  footer.classList.add('modo-leitura');
    } else {
      /* MODO ACEITE: mostra tudo */
      if (aviso)   { aviso.style.display = ''; aviso.classList.toggle('concluido', jaLido); }
      if (btnConc) { btnConc.style.display = ''; btnConc.disabled = !jaLido; }
      if (btnCanc) { btnCanc.textContent = 'Cancelar'; }
      if (footer)  footer.classList.remove('modo-leitura');
    }

    overlay.classList.add('aberto');
  }

  /* Rolar o corpo do modal atualiza a barra de progresso */
  window.verificarLeitura = function () {
    const corpo     = document.getElementById('termos-corpo-conteudo');
    const progBarra = document.getElementById('termos-progresso-barra');
    const aviso     = document.getElementById('termos-aviso-leitura');
    const btnConc   = document.getElementById('termos-btn-concordar');
    if (!corpo) return;

    const { scrollTop, scrollHeight, clientHeight } = corpo;
    const prog = Math.min(1, scrollTop / Math.max(1, scrollHeight - clientHeight));
    if (progBarra) progBarra.style.transform = `scaleX(${prog})`;

    /* Só processa leitura completa no modo aceite */
    if (estado.termosModalModo !== 'aceite') return;

    if (prog >= 0.98) {
      const tipo = estado.termosModalTipo;
      if (tipo === 'uso')  estado.termosUsoLido  = true;
      if (tipo === 'resp') estado.termosRespLido = true;
      if (btnConc) btnConc.disabled = false;
      if (aviso)   aviso.classList.add('concluido');
    }
  };

  window.fecharTermos = function () {
    const overlay = document.getElementById('modal-termos');
    if (overlay) overlay.classList.remove('aberto');
    estado.termosModalTipo = null;
    estado.termosModalModo = null;
  };

  window.concordarTermos = function () {
    const tipo = estado.termosModalTipo;
    if (!tipo) return;
    if (tipo === 'uso')  estado.termosUsoAceito  = true;
    if (tipo === 'resp') estado.termosRespAceito = true;
    atualizarCheckboxVisual(tipo, true);
    fecharTermos();
    atualizarBotaoCadastro();
  };

  function atualizarCheckboxVisual(tipo, marcada) {
    const el = document.getElementById(`checkbox-${tipo}`);
    if (el) el.classList.toggle('marcada', marcada);
  }

  /* ─────────────────────────────────────────────────────────
     MENSAGENS
  ───────────────────────────────────────────────────────── */
  const ICONES = {
    erro:    `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`,
    sucesso: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>`,
    info:    `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
  };

  function exibirMensagem(painel, tipo, texto) {
    const el = document.getElementById(`msg-${painel}`);
    if (!el) return;
    el.className  = `auth-mensagem ${tipo}`;
    el.innerHTML = ICONES[tipo] || '';
    const mensagem = document.createElement('span');
    mensagem.textContent = String(texto);
    el.append(mensagem);
  }
  function limparMensagem(painel) {
    const el = document.getElementById(`msg-${painel}`);
    if (el) el.className = 'auth-mensagem';
  }

  /* ─────────────────────────────────────────────────────────
     URL BASE DA API
  ───────────────────────────────────────────────────────── */
  const API = window.getApiUrl('/api/auth');

  async function reenviarVerificacao(email) {
    if (!email || !email.includes('@')) {
      exibirMensagem('login', 'erro', 'Informe um e-mail valido para reenviar a confirmacao.');
      return;
    }

    try {
      const dados = await apiPost('/resend-verification', { email });
      exibirMensagem('login', 'sucesso', dados.mensagem || 'Se o e-mail existir, um novo link sera enviado.');
    } catch (e) {
      exibirMensagem('login', 'erro', e.message);
    }
  }

  window.reenviarVerificacao = reenviarVerificacao;

  /* Helper: POST JSON → retorna dados ou lança erro com msg da API */
  async function apiPost(rota, corpo) {
    const res  = await fetch(`${API}${rota}`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(corpo),
    });
    const dados = await res.json();
    if (!res.ok) {
      const err = new Error(dados.erro || 'Erro desconhecido.');
      err.codigo = dados.codigo || null;
      throw err;
    }
    return dados;
  }

  /* ─────────────────────────────────────────────────────────
     SUBMISSÃO: LOGIN
  ───────────────────────────────────────────────────────── */
window.submeterLogin = async function () {
   const email = (document.getElementById('login-email')?.value || '').trim();
   const senha = document.getElementById('login-senha')?.value || '';
   const btn   = document.getElementById('btn-entrar');
   
   limparMensagem('login');

   if (!email || !email.includes('@')) { exibirMensagem('login', 'erro', 'Informe um e-mail válido.'); return; }
   if (!senha) { exibirMensagem('login', 'erro', 'Informe sua senha.'); return; }

   if (btn) { btn.disabled = true; btn.textContent = 'Entrando…'; }

   try {
     const resposta = await fetch(window.getApiUrl('/api/auth/login'), {
       method: 'POST',
       headers: { 'Content-Type': 'application/json' },
       body: JSON.stringify({ email, senha }) 
     });

     const dados = await resposta.json();

     if (!resposta.ok) {
       // Tratamento específico para e-mail não verificado (conforme sua lógica)
       if (dados.erro?.includes('verificado') || dados.codigo === 'EMAIL_NAO_VERIFICADO') {
         throw new Error('CONFIRMAR_EMAIL');
       }
       throw new Error(dados.erro || 'Erro ao entrar.');
     }

     // SALVAMENTO CRÍTICO: Token e Dados do Usuário
     localStorage.setItem('zelador_auth', dados.token);
     localStorage.setItem('zelador_user', JSON.stringify(dados.usuario)); 

     exibirMensagem('login', 'sucesso', 'Login realizado! Redirecionando…');
     
     setTimeout(() => { 
       // Ajuste para o nome correto do seu arquivo principal
       window.location.href = 'index.html'; 
     }, 800);

   } catch (e) {
     if (btn) { btn.disabled = false; btn.textContent = 'Entrar'; }
     
     if (e.message === 'CONFIRMAR_EMAIL') {
       exibirMensagem('login', 'info', 'Confirme seu e-mail antes de entrar. ');
       const reenviar = document.createElement('button');
       reenviar.type = 'button';
       reenviar.className = 'auth-label-link';
       reenviar.textContent = 'Reenviar confirmacao';
       reenviar.addEventListener('click', () => reenviarVerificacao(email));
       document.getElementById('msg-login')?.append(reenviar);
     } else {
       exibirMensagem('login', 'erro', e.message);
     }
   }
 };

  /* ─────────────────────────────────────────────────────────
     SUBMISSÃO: CADASTRO
  ───────────────────────────────────────────────────────── */
  window.submeterCadastro = async function () {
    const nome    = (document.getElementById('cad-nome')?.value    || '').trim();
    const apelido = (document.getElementById('cad-apelido')?.value || '').trim();
    const email   = (document.getElementById('cad-email')?.value   || '').trim();
    const senha   = document.getElementById('cad-senha')?.value    || '';
    const conf    = document.getElementById('cad-confirmar')?.value || '';
    const btn     = document.getElementById('btn-cadastrar');
    limparMensagem('cadastro');

    if (nome.length < 2)       { exibirMensagem('cadastro', 'erro', 'Informe seu nome completo.'); return; }
    if (!email.includes('@'))  { exibirMensagem('cadastro', 'erro', 'Informe um e-mail válido.'); return; }
    if (estado.senhaForca < 4) { exibirMensagem('cadastro', 'erro', 'A senha deve atender aos quatro requisitos.'); return; }
    if (senha !== conf)        { exibirMensagem('cadastro', 'erro', 'As senhas não coincidem.'); return; }
    if (!estado.termosUsoAceito || !estado.termosRespAceito) {
      exibirMensagem('cadastro', 'erro', 'Aceite os dois termos para continuar.'); return;
    }

    if (btn) { btn.disabled = true; btn.textContent = 'Criando conta…'; }

    try {
      const dados = await apiPost('/register', {
        nome_completo:  nome,
        apelido:        apelido || nome.split(' ')[0].toLowerCase(),
        email,
        senha,
        termos_aceitos: true,
      });
      exibirMensagem('cadastro', 'sucesso', dados.mensagem || `Conta criada! Enviamos um link de confirmação para ${email}. Verifique sua caixa de entrada.`);
      if (btn) { btn.disabled = false; btn.textContent = 'Criar Conta'; }
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = 'Criar Conta'; }
      exibirMensagem('cadastro', 'erro', e.message);
    }
  };

  /* ─────────────────────────────────────────────────────────
     SUBMISSÃO: RECUPERAÇÃO DE SENHA
  ───────────────────────────────────────────────────────── */
  window.submeterRecuperacao = async function () {
    const email = (document.getElementById('rec-email')?.value || '').trim();
    const btn   = document.getElementById('btn-recuperar');
    limparMensagem('recuperar');

    if (!email || !email.includes('@')) {
      exibirMensagem('recuperar', 'erro', 'Informe um e-mail válido.');
      document.getElementById('rec-email')?.focus();
      return;
    }

    if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }

    try {
      await apiPost('/forgot-password', { email });
      exibirMensagem('recuperar', 'sucesso', `Link enviado para ${email}. Verifique sua caixa de entrada.`);
      document.getElementById('rec-email').value = '';
    } catch (e) {
      exibirMensagem('recuperar', 'erro', e.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Enviar link de redefinição'; }
    }
  };

})();

