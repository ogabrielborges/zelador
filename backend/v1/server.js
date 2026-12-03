'use strict';
require('dotenv').config();

const express = require('express');
const app = express();
// Express 4 precisa encaminhar explicitamente rejeicoes de handlers async.
for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
  const register = app[method].bind(app);
  app[method] = (route, ...handlers) => {
    if (!handlers.length) return register(route);
    return register(route, ...handlers.flat().map(handler => (req, res, next) => {
      try { return Promise.resolve(handler(req, res, next)).catch(next); }
      catch (error) { return next(error); }
    }));
  };
}
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { spawn } = require('node:child_process');
const { v4: uuid } = require('uuid');
const rateLimit = require('express-rate-limit');
const cors = require('cors');
const multer = require('multer');
const banco = require('./banco');
const { migrarBanco } = require('./migrations');
const { validarUrlHttp, resolverDestino, safeFetch } = require('./network-policy');
const { enviarRedefinicao, enviarVerificacao, smtpConfigurado } = require('./email');
const { logInfo, logWarn, logError } = require('./logger');

const PORT = process.env.PORT || 3000;
const FRONTEND_DIR = process.env.FRONTEND_DIR || path.join(__dirname, '..', '..', 'frontend');
const STATUS_PAGE_HTML_PATH = path.join(FRONTEND_DIR, 'status-page.html');

function obterOrigensCorsPermitidas() {
  const origens = new Set([
    'http://localhost',
    'http://localhost:3000',
    'http://localhost:8080',
    'http://127.0.0.1',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:8080'
  ]);
  const extras = [
    process.env.FRONTEND_URL,
    ...(process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : [])
  ];
  for (const item of extras) {
    const limpo = String(item || '').trim().replace(/\/+$/, '');
    if (limpo) origens.add(limpo);
  }
  return origens;
}

const CORS_ORIGINS_PERMITIDAS = obterOrigensCorsPermitidas();

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: false, limit: '5mb' }));
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (CORS_ORIGINS_PERMITIDAS.has('*') || CORS_ORIGINS_PERMITIDAS.has(origin)) {
      return callback(null, true);
    }
    try {
      const { hostname } = new URL(origin);
      if (hostname === 'localhost' || hostname === '127.0.0.1') {
        return callback(null, true);
      }
    } catch (_) {}
    return callback(new Error('CORS origin denied'));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true
}));
app.disable('x-powered-by');
app.use((req, res, next) => {
  if (req.body == null) req.body = {};
  if (typeof req.body !== 'object' || Array.isArray(req.body)) return res.status(400).json({ erro: 'Envie um objeto JSON valido.' });
  const fields = req.path.startsWith('/v1/api/auth/')
    ? ['nome_completo', 'apelido', 'email', 'senha', 'senhaAtual', 'novaSenha', 'token', 'uid']
    : req.path === '/v1/status-config' ? ['nome_pagina', 'slug', 'dominio_personalizado', 'logo_url'] : [];
  if (fields.some(field => req.body[field] != null && typeof req.body[field] !== 'string')) {
    return res.status(400).json({ erro: 'Os campos de texto devem ser strings.' });
  }
  if (req.path.startsWith('/v1/api/auth/') && ['token', 'uid'].some(field => req.query[field] != null && typeof req.query[field] !== 'string')) {
    return res.status(400).json({ erro: 'Parametros invalidos.' });
  }
  return next();
});

app.set('trust proxy', 1);
const limLogin = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, message: { erro: 'Muitas tentativas. Aguarde 15 min.' } });
const limRegister = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, message: { erro: 'Muitos cadastros. Aguarde 1h.' } });
const limForgot = rateLimit({ windowMs: 15 * 60 * 1000, max: 3, message: { erro: 'Muitas solicitacoes. Aguarde 15 min.' } });
const limResend = rateLimit({ windowMs: 15 * 60 * 1000, max: 3, message: { erro: 'Muitos reenvios. Aguarde 15 min.' } });
const limMonitorTest = rateLimit({ windowMs: 60 * 1000, max: 20, message: { erro: 'Muitos testes em pouco tempo. Aguarde um minuto.' } });
const limStatusLogoUpload = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, message: { erro: 'Muitos uploads em pouco tempo. Aguarde alguns minutos.' } });

const uploadStatusLogo = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 2 * 1024 * 1024
  },
  fileFilter: (_, file, cb) => {
    const tiposAceitos = new Set([
      'image/png',
      'image/jpeg',
      'image/svg+xml',
      'image/webp'
    ]);

    if (!tiposAceitos.has(file.mimetype)) {
      cb(new Error('Formato de logo invalido. Use PNG, JPG, SVG ou WEBP.'));
      return;
    }

    cb(null, true);
  }
});

const assinarJWT = (id, versao = 0) => jwt.sign({ sub: id, sv: Number(versao) }, process.env.JWT_SECRET, { expiresIn: '7d' });

function validarSenha(senha) {
  if (typeof senha !== 'string' || senha.length < 8) return 'Minimo 8 caracteres.';
  if (!/[a-zA-Z]/.test(senha)) return 'Precisa de pelo menos uma letra.';
  if (!/[0-9]/.test(senha)) return 'Precisa de pelo menos um numero.';
  if (!/[^a-zA-Z0-9]/.test(senha)) return 'Precisa de pelo menos um simbolo.';
  return null;
}

function validarEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function gerarTokenHex(tamanho = 32) {
  return crypto.randomBytes(tamanho).toString('hex');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function expiraEmMinutos(minutos) {
  return new Date(Date.now() + minutos * 60 * 1000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch (_) {
    return fallback;
  }
}

function toMysqlDate(date = new Date()) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function criarDataLocal(date = new Date()) {
  const valor = new Date(date);
  return Number.isNaN(valor.getTime()) ? new Date() : valor;
}

function inicioDoDiaLocal(date = new Date()) {
  const valor = criarDataLocal(date);
  valor.setHours(0, 0, 0, 0);
  return valor;
}

function inicioDoMesLocal(date = new Date()) {
  const valor = inicioDoDiaLocal(date);
  valor.setDate(1);
  return valor;
}

function formatarChaveDiaLocal(date) {
  const valor = criarDataLocal(date);
  const ano = String(valor.getFullYear());
  const mes = String(valor.getMonth() + 1).padStart(2, '0');
  const dia = String(valor.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

function formatarDiaLabel(date) {
  return criarDataLocal(date).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit'
  });
}

function calcularSlaChecks(checks = []) {
  if (!checks.length) return null;
  const total = checks.length;
  const disponiveis = checks.filter((item) => item.status !== 'down').length;
  return Number(((disponiveis / total) * 100).toFixed(2));
}

function statusPorSla(sla = null, fallback = 'no-data') {
  if (sla == null) return fallback;
  if (sla <= 0) return 'down';
  if (sla <= 70) return 'warn';
  return 'up';
}

function construirSerieSlaDiaria(checks = [], quantidadeDias = 30, fallback = 'no-data') {
  const totalDias = Math.max(1, Math.min(Number(quantidadeDias) || 30, 90));
  const dias = [];
  const mapaDias = new Map();

  for (let i = totalDias - 1; i >= 0; i -= 1) {
    const dia = inicioDoDiaLocal();
    dia.setDate(dia.getDate() - i);
    const chave = formatarChaveDiaLocal(dia);
    dias.push(chave);
    mapaDias.set(chave, {
      date: chave,
      label: formatarDiaLabel(dia),
      total_checks: 0,
      up_checks: 0
    });
  }

  checks.forEach((item) => {
    const chave = formatarChaveDiaLocal(item.checked_at);
    const dia = mapaDias.get(chave);
    if (!dia) return;
    dia.total_checks += 1;
    if (item.status !== 'down') dia.up_checks += 1;
  });

  const serie = dias.map((chave) => {
    const item = mapaDias.get(chave);
    const sla = item.total_checks
      ? Number(((item.up_checks / item.total_checks) * 100).toFixed(2))
      : null;

    return {
      date: item.date,
      label: item.label,
      sla,
      total_checks: item.total_checks,
      up_checks: item.up_checks,
      status: statusPorSla(sla, fallback)
    };
  });

  return {
    serie,
    historico: serie.map((item) => item.status),
    historicoSla: serie.map((item) => item.sla)
  };
}

function obterDataMinimaSlaDashboard() {
  const inicioMes = inicioDoMesLocal();
  const inicio30Dias = inicioDoDiaLocal();
  inicio30Dias.setDate(inicio30Dias.getDate() - 29);
  return inicioMes < inicio30Dias ? inicioMes : inicio30Dias;
}

function calcularSlaMesAtual(checks = []) {
  const inicioMes = inicioDoMesLocal();
  const checksDoMes = checks.filter((item) => {
    const data = criarDataLocal(item.checked_at);
    return data >= inicioMes;
  });

  return calcularSlaChecks(checksDoMes);
}

function normalizarUsuarioRow(row) {
  if (!row) return null;

  return {
    id: row.Ide,
    nome_completo: row.Nome,
    apelido: row.Apelido,
    email: row.Email,
    senha_hash: row.Senha,
    provider: row.Login || 'local',
    email_verificado: !!row.VerificadoEmail,
    verificacao_token: row.TokenVerificacao || null,
    criado_em: row.Data_Cadastro,
    status: Number(row.Status ?? 0)
  };
}

function normalizarUrlMonitorBruta(url = '') {
  const valor = String(url).trim();
  if (!valor) return '';
  if (/^https?:\/\//i.test(valor)) return valor;
  return `https://${valor}`;
}

function obterHostMonitor(url = '') {
  try {
    return new URL(normalizarUrlMonitorBruta(url)).hostname;
  } catch (_) {
    return String(url).trim();
  }
}

function normalizarMonitorRow(row) {
  return {
    id: row.Ide ?? row.id,
    user_id: row.Usuario__Ide ?? row.user_id,
    name: row.Nome ?? row.name,
    url: row.URL ?? row.url,
    type: row.Tipo_Monitor ?? row.type,
    metodo: row.Metodo_HTTP ?? row.method,
    timeout: row.Timeout ?? row.timeout_ms,
    sslCheck: !!(row.VerificaSSL ?? row.ssl_check),
    statusCodes: parseJson(row.Codigo_Aceitos ?? row.accepted_status_codes, [200, 201, 301, 302]),
    auth: {
      tipo: row.Tipo_Autenticacao ?? row.auth_type ?? 'NONE',
      ...parseJson(row.Configuracao_Autenticacao ?? row.auth_config, {})
    },
    body: row.Body_Requisicao ?? row.request_body,
    sendJson: !!(row.EnviaJSON ?? row.send_json),
    headers: parseJson(row.HeadersJSON ?? row.headers_json, []),
    graca: row.TimeoutCron ?? row.grace_minutes,
    heartbeat_token: row.CronToken ?? row.heartbeat_token,
    pausado: Number(row.Status ?? row.paused ?? 0) !== 0,
    created_at: row.Data_Cadastro ?? row.created_at,
    updated_at: row.DataAlteracao ?? row.updated_at
  };
}

async function carregarChecksMonitores(monitorIds) {
  const porMonitor = {};
  await mapComConcorrencia(monitorIds, 5, async id => {
    const [rows] = await banco.query(
      `SELECT Monitor__Ide AS monitor_id, Status AS status, Latencia AS latency_ms, Data_Consulta AS checked_at, Ide
         FROM consulta WHERE Monitor__Ide = ? ORDER BY Data_Consulta DESC, Ide DESC LIMIT 30`, [id]
    );
    porMonitor[id] = rows.reverse();
  });
  return porMonitor;
}

async function carregarChecksMonitoresPorPeriodo(monitorIds, limitePorMonitor = 30, dataMinima = null) {
  if (!monitorIds.length) return {};
  if (!dataMinima) {
    const result = {};
    const limit = Math.max(1, Math.min(Number(limitePorMonitor) || 30, 1000));
    await mapComConcorrencia(monitorIds, 5, async id => {
      const [rows] = await banco.query(
        `SELECT Monitor__Ide AS monitor_id, Status AS status, Latencia AS latency_ms, Data_Consulta AS checked_at, Ide
           FROM consulta WHERE Monitor__Ide = ? ORDER BY Data_Consulta DESC, Ide DESC LIMIT ?`, [id, limit]);
      result[id] = rows.reverse();
    });
    return result;
  }

  const placeholders = monitorIds.map(() => '?').join(', ');
  const filtros = [`Monitor__Ide IN (${placeholders})`];
  const args = [...monitorIds];

  if (dataMinima) {
    filtros.push('Data_Consulta >= ?');
    args.push(toMysqlDate(dataMinima));
  }

  const [rows] = await banco.query(
    `SELECT Monitor__Ide AS monitor_id, Status AS status, Latencia AS latency_ms, Data_Consulta AS checked_at, Ide
       FROM consulta
      WHERE ${filtros.join(' AND ')}
      ORDER BY Data_Consulta DESC, Ide DESC`,
    args
  );

  const porMonitor = {};
  monitorIds.forEach((id) => {
    porMonitor[id] = [];
  });

  rows.forEach((row) => {
    if (dataMinima || porMonitor[row.monitor_id].length < limitePorMonitor) {
      porMonitor[row.monitor_id].push(row);
    }
  });

  Object.keys(porMonitor).forEach((monitorId) => {
    porMonitor[monitorId].reverse();
  });

  return porMonitor;
}

function construirHistoricoMonitor(checks = [], statusPadrao = 'up') {
  const historico = checks.map((item) => item.status);
  const historicoLatencia = checks.map((item) => item.latency_ms ?? null);

  const effectiveStatusPadrao = checks.length === 0 ? 'no-data' : statusPadrao;

  while (historico.length < 30) historico.unshift(effectiveStatusPadrao);
  while (historicoLatencia.length < 30) historicoLatencia.unshift(null);

  return {
    status: checks.length ? checks[checks.length - 1].status : statusPadrao,
    latencia: checks.length ? checks[checks.length - 1].latency_ms : null,
    historico: historico.slice(-30),
    historicoLatencia: historicoLatencia.slice(-30)
  };
}

function construirHistoricoMonitorPorDias(checks = [], quantidadeDias = 30, statusPadrao = 'up') {
  const totalDias = Math.max(1, Math.min(Number(quantidadeDias) || 30, 90));
  const dias = [];
  const mapaDias = new Map();

  for (let i = totalDias - 1; i >= 0; i -= 1) {
    const dia = new Date();
    dia.setHours(0, 0, 0, 0);
    dia.setDate(dia.getDate() - i);
    const chave = dia.toISOString().slice(0, 10);
    dias.push(chave);
    mapaDias.set(chave, { status: statusPadrao, latency_ms: null, encontrado: false });
  }

  checks.forEach((item) => {
    const data = new Date(item.checked_at);
    if (Number.isNaN(data.getTime())) return;
    const chave = data.toISOString().slice(0, 10);
    if (!mapaDias.has(chave)) return;
    mapaDias.set(chave, {
      status: item.status || statusPadrao,
      latency_ms: item.latency_ms ?? null,
      encontrado: true
    });
  });

  return {
    historico: dias.map((chave) => mapaDias.get(chave)?.status || statusPadrao),
    historicoLatencia: dias.map((chave) => mapaDias.get(chave)?.latency_ms ?? null)
  };
}

async function montarMonitorComEstado(row, checksMap = null, checksPeriodoMap = null) {
  const monitor = normalizarMonitorRow(row);
  const checks = checksMap ? (checksMap[monitor.id] || []) : [];
  const checksPeriodo = checksPeriodoMap ? (checksPeriodoMap[monitor.id] || []) : checks;
  let statusPadrao = 'up';
  let latenciaAtual = null;
  let estadoCron = null;

  if (monitor.type === 'CRON' && !monitor.pausado) {
    try {
      // Usa o mesmo criterio da rotina automatica para evitar divergencia
      // entre o status atual do card e o status registrado nos checks.
      estadoCron = await avaliarMonitorCronParaRegistro(row);
      statusPadrao = estadoCron.status;
      latenciaAtual = estadoCron.latency ?? null;
    } catch (erro) {
      estadoCron = { status: 'down', latency: null, detail: `Erro ao avaliar status do cron: ${erro.message}` };
      statusPadrao = 'down';
      latenciaAtual = null;
    }
  }

  const estado = construirHistoricoMonitor(checks, statusPadrao);
  const serieSlaDiaria = construirSerieSlaDiaria(
    checksPeriodo,
    30,
    monitor.pausado ? 'paused' : 'no-data'
  );
  const slaMesAtual = monitor.pausado ? null : calcularSlaMesAtual(checksPeriodo);
  const slaHoje = serieSlaDiaria.serie.length ? serieSlaDiaria.serie[serieSlaDiaria.serie.length - 1].sla : null;

  return {
    ...monitor,
    current_status: monitor.pausado
      ? 'paused'
      : (monitor.type === 'CRON' && estadoCron ? estadoCron.status : estado.status),
    current_latency: latenciaAtual != null ? latenciaAtual : estado.latencia,
    historico: estado.historico,
    historicoLatencia: estado.historicoLatencia,
    sla_mes_atual: slaMesAtual,
    sla_hoje: slaHoje,
    historico_sla: serieSlaDiaria.historicoSla,
    historico_sla_status: serieSlaDiaria.historico,
    serie_sla_diaria: serieSlaDiaria.serie
  };
}

async function listarMonitoresUsuario(usuarioId) {
  const [rows] = await banco.query(
    `SELECT *
       FROM monitor
      WHERE Usuario__Ide = ?
        AND Status = 0
      ORDER BY Data_Cadastro DESC`,
    [usuarioId]
  );

  const checksMap = await garantirChecksIniciais(rows);
  const monitorIds = rows.map((row) => row.Ide || row.id).filter(Boolean);
  const checksPeriodoMap = await carregarChecksMonitoresPorPeriodo(
    monitorIds,
    30,
    obterDataMinimaSlaDashboard()
  );

  return Promise.all(rows.map((row) => montarMonitorComEstado(row, checksMap, checksPeriodoMap)));
}

async function listarTodosMonitoresAtivos() {
  const [rows] = await banco.query(
    `SELECT *
       FROM monitor
      WHERE Status = 0
      ORDER BY Data_Cadastro DESC`
  );
  return rows;
}

async function garantirChecksIniciais(rows) {
  const monitorIds = rows.map((row) => row.Ide || row.id).filter(Boolean);
  let checksMap = await carregarChecksMonitores(monitorIds);
  let houveBackfill = false;

  for (const row of rows) {
    const monitor = normalizarMonitorRow(row);
    const monitorId = monitor.id;
    const checks = checksMap[monitorId] || [];
    if (checks.length || monitor.pausado || monitor.type === 'CRON') continue;

    try {
      const resultado = await executarTesteMonitor(payloadMonitorPorRow(row));
      await registrarCheck(monitorId, resultado.status, resultado.latency, resultado.detail);
      await sincronizarIncidenteAutomatico(row, resultado);
      houveBackfill = true;
    } catch (erro) {
      const resultadoErro = { status: 'down', latency: null, detail: `Falha ao gerar check inicial: ${erro.message}` };
      await registrarCheck(monitorId, resultadoErro.status, resultadoErro.latency, resultadoErro.detail);
      await sincronizarIncidenteAutomatico(row, resultadoErro);
      houveBackfill = true;
    }
  }

  if (houveBackfill) {
    checksMap = await carregarChecksMonitores(monitorIds);
  }

  return checksMap;
}

function validarTipoMonitor(type) {
  return ['HTTP', 'ICMP', 'CRON'].includes(type);
}

function normalizarPayloadMonitor(body) {
  const type = String(body?.type || 'HTTP').toUpperCase();
  const metodo = String(body?.metodo || 'HEAD').toUpperCase();
  const authEntrada = body?.auth || {};
  const authTipo = String(authEntrada.tipo || 'NONE').toUpperCase();
  const timeout = Math.max(500, Math.min(Number(body?.timeout) || (type === 'ICMP' ? 5000 : 30000), 120000));
  const grace = Math.max(1, Math.min(Number(body?.graca) || 5, 1440));
  const headers = Array.isArray(body?.headers) ? body.headers.filter((item) => item?.nome) : [];
  const statusCodes = Array.isArray(body?.statusCodes) && body.statusCodes.length
    ? body.statusCodes.map((item) => Number(item)).filter((item) => Number.isInteger(item))
    : [200, 201, 301, 302];

  return {
    name: String(body?.name || '').trim(),
    type,
    url: String(body?.url || '').trim(),
    metodo,
    timeout,
    sslCheck: body?.sslCheck !== false,
    statusCodes,
    authTipo,
    authConfig: {
      token: String(authEntrada.token || '').trim(),
      user: String(authEntrada.user || '').trim(),
      pass: String(authEntrada.pass || '').trim()
    },
    body: body?.body ? String(body.body) : null,
    sendJson: !!body?.sendJson,
    headers,
    graca: grace,
    pausado: !!body?.pausado,
    heartbeat_token: body?.heartbeat_token ? String(body.heartbeat_token).trim() : null
  };
}

function validarPayloadMonitor(payload) {
  if (!payload.name) return 'Informe o nome do monitor.';
  if (!validarTipoMonitor(payload.type)) return 'Tipo de monitor invalido.';

  if (payload.type === 'HTTP') {
    if (!payload.url) return 'Informe a URL do monitor.';
    try {
      validarUrlHttp(normalizarUrlMonitorBruta(payload.url));
    } catch (_) {
      return 'Informe uma URL valida.';
    }
  }

  if (payload.type === 'HTTP' && !['HEAD', 'GET', 'POST'].includes(payload.metodo)) {
    return 'Metodo HTTP invalido.';
  }

  if (payload.type === 'ICMP' && !payload.url) {
    return 'Informe o IP ou dominio do monitor ICMP.';
  }

  if (payload.type === 'CRON' && !payload.heartbeat_token) {
    return 'Gere a URL do heartbeat antes de criar o monitor cron.';
  }

  if (payload.type === 'HTTP' && payload.metodo === 'POST' && payload.sendJson && payload.body) {
    try {
      JSON.parse(payload.body);
    } catch (_) {
      return 'O corpo JSON informado e invalido.';
    }
  }

  if (payload.type === 'HTTP' && payload.authTipo === 'BEARER' && !payload.authConfig.token) {
    return 'Informe o token Bearer.';
  }

  if (payload.type === 'HTTP' && ['BASIC', 'DIGEST'].includes(payload.authTipo)) {
    if (!payload.authConfig.user) return 'Informe o usuario da autenticacao.';
    if (!payload.authConfig.pass) return 'Informe a senha da autenticacao.';
  }

  return null;
}

function montarHeadersHttp(payload) {
  const headers = {};
  (payload.headers || []).forEach((item) => {
    if (item?.nome) headers[item.nome] = item.val || '';
  });

  if (payload.authTipo === 'BEARER' && payload.authConfig.token) {
    headers.Authorization = `Bearer ${payload.authConfig.token}`;
  }

  if (payload.authTipo === 'BASIC' && payload.authConfig.user) {
    const token = Buffer
      .from(`${payload.authConfig.user}:${payload.authConfig.pass || ''}`)
      .toString('base64');
    headers.Authorization = `Basic ${token}`;
  }

  return headers;
}

function prepararCorpoHttp(payload, headers) {
  if (payload.metodo !== 'POST' || !payload.body) {
    return undefined;
  }

  if (payload.sendJson) {
    const bodyJson = JSON.stringify(JSON.parse(payload.body));
    const temContentType = Object.keys(headers).some((key) => key.toLowerCase() === 'content-type');
    if (!temContentType) {
      headers['Content-Type'] = 'application/json';
    }
    return bodyJson;
  }

  return payload.body;
}

function executarRequestHttp(urlAlvo, payload, headers, body) {
  return safeFetch(urlAlvo, {
    method: payload.metodo, headers, body, timeout: payload.timeout,
    sslCheck: payload.sslCheck, redirect: 'manual', maxBytes: 65536
  });
}

function parseLatenciaPing(output, fallback) {
  const texto = String(output || '');
  const match = texto.match(/(?:time|tempo)\s*[=<]?\s*([0-9]+(?:[.,][0-9]+)?)\s*ms/i);
  if (!match) return fallback;

  const valor = Number(String(match[1]).replace(',', '.'));
  if (!Number.isFinite(valor)) return fallback;
  return Math.max(1, Math.round(valor));
}

function executarPingSistema(host, timeoutMs) {
  return new Promise((resolve, reject) => {
    const isWindows = process.platform === 'win32';
    const timeoutSeguro = Math.max(1000, Number(timeoutMs) || 5000);
    const args = isWindows
      ? ['-n', '1', '-w', String(timeoutSeguro), host]
      : ['-c', '1', '-W', String(Math.max(1, Math.ceil(timeoutSeguro / 1000))), host];

    const processo = spawn('ping', args, { windowsHide: true });
    const startedAt = Date.now();
    let stdout = '';
    let stderr = '';
    let finalizado = false;

    const encerrarPorTimeout = setTimeout(() => {
      if (finalizado) return;
      finalizado = true;
      processo.kill('SIGTERM');
      reject(new Error('Timeout ao executar ping.'));
    }, timeoutSeguro + 1000);

    processo.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    processo.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    processo.on('error', (erro) => {
      clearTimeout(encerrarPorTimeout);
      if (finalizado) return;
      finalizado = true;
      reject(new Error(`Falha ao iniciar o comando ping: ${erro.message}`));
    });

    processo.on('close', (code) => {
      clearTimeout(encerrarPorTimeout);
      if (finalizado) return;
      finalizado = true;

      const combined = `${stdout}\n${stderr}`.trim();
      if (code !== 0) {
        reject(new Error(combined || `Ping falhou com codigo ${code}.`));
        return;
      }

      resolve({
        latency: parseLatenciaPing(combined, Date.now() - startedAt),
        output: combined
      });
    });
  });
}

async function registrarCheck(monitorId, status, latencyMs = null, detail = null, checkedAt = null) {
  await banco.query(
    `INSERT INTO consulta (Monitor__Ide, Status, Latencia, Descricao, Data_Consulta)
     VALUES (?, ?, ?, ?, ?)`,
    [monitorId, status, latencyMs, detail, checkedAt || toMysqlDate()]
  );
}

function tituloIncidenteAutomatico(monitor, status) {
  if (status === 'warn') return `${monitor.name} com desempenho degradado`;
  return `${monitor.name} fora do ar`;
}

function descricaoIncidenteAutomatico(monitor, resultado) {
  const detalhe = resultado?.detail ? ` Detalhe tecnico: ${resultado.detail}` : '';
  if (resultado.status === 'warn') {
    return `O monitor ${monitor.name} detectou degradacao de desempenho.${detalhe}`.trim();
  }
  return `O monitor ${monitor.name} ficou indisponivel.${detalhe}`.trim();
}

function severidadeIncidenteAutomatico(status) {
  return status === 'warn' ? 1 : 3;
}

function nivelIncidenteParaTexto(nivel) {
  const mapa = {
    0: 'baixo',
    1: 'medio',
    2: 'alto',
    3: 'critico'
  };
  return mapa[Number(nivel)] || 'medio';
}

function tipoIncidenteParaTexto(tipo) {
  const mapa = {
    0: 'ativo',
    1: 'resolvido',
    2: 'monitoramento',
    3: 'manutencao'
  };
  return mapa[Number(tipo)] || 'ativo';
}

function textoTipoIncidenteParaCodigo(tipo) {
  const mapa = {
    ativo: 0,
    resolvido: 1,
    monitoramento: 2,
    manutencao: 3
  };
  return mapa[String(tipo || '').trim().toLowerCase()];
}

function textoSeveridadeIncidenteParaCodigo(severidade) {
  const mapa = {
    baixo: 0,
    medio: 1,
    alta: 2,
    alto: 2,
    critico: 3
  };
  return mapa[String(severidade || '').trim().toLowerCase()];
}

async function resolverMonitorIncidente(usuarioId, monitorInformado) {
  const valor = String(monitorInformado || '').trim();
  if (!valor) return null;

  const [porId] = await banco.query(
    'SELECT Ide, Nome FROM monitor WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
    [valor, usuarioId]
  );
  if (porId.length) return porId[0];

  const [porNome] = await banco.query(
    'SELECT Ide, Nome FROM monitor WHERE Nome = ? AND Usuario__Ide = ? LIMIT 1',
    [valor, usuarioId]
  );
  return porNome[0] || null;
}

async function buscarIncidenteAutomaticoAtivo(userId, monitorId) {
  const [rows] = await banco.query(
    `SELECT Ide AS id, Data_Inicio AS inicio, Tipo AS tipo, Titulo AS titulo, Nivel AS severidade
       FROM incidente
      WHERE Usuario__Ide = ?
        AND Monitor__Ide = ?
        AND Status = 1
        AND Tipo = 0
      ORDER BY Data_Inicio DESC
      LIMIT 1`,
    [userId, monitorId]
  );

  return rows[0] || null;
}

async function listarIncidentesAutomaticosAtivos(userId, monitorId) {
  const [rows] = await banco.query(
    `SELECT Ide AS id, Data_Inicio AS inicio, Tipo AS tipo, Titulo AS titulo, Nivel AS severidade
       FROM incidente
      WHERE Usuario__Ide = ?
        AND Monitor__Ide = ?
        AND Status = 1
        AND Tipo = 0
      ORDER BY Data_Inicio DESC`,
    [userId, monitorId]
  );

  return rows;
}

async function abrirOuAtualizarIncidenteAutomatico(monitorRow, resultado, checkedAt) {
  const monitorId = monitorRow.Ide ?? monitorRow.id;
  const usuarioId = monitorRow.Usuario__Ide ?? monitorRow.user_id;
  const monitorNome = monitorRow.Nome ?? monitorRow.name;
  const existente = await buscarIncidenteAutomaticoAtivo(usuarioId, monitorId);
  const titulo = tituloIncidenteAutomatico({ name: monitorNome }, resultado.status);
  const descricao = descricaoIncidenteAutomatico({ name: monitorNome }, resultado);
  const severidade = severidadeIncidenteAutomatico(resultado.status);
  const dataMysql = toMysqlDate(checkedAt);

  if (existente) {
    await banco.query(
      `UPDATE incidente
          SET Titulo = ?, Nivel = ?, Descricao = ?, DataAlteracao = ?
        WHERE Ide = ?`,
      [titulo, severidade, descricao, dataMysql, existente.id]
    );
    return {
      id: existente.id,
      created: false,
      severityChanged: existente.severidade !== severidade,
      previousSeverity: existente.severidade
    };
  }

  const id = uuid();
  await banco.query(
    `INSERT INTO incidente (
      Ide, Usuario__Ide, Titulo, Monitor__Ide, Nivel, Tipo,
      Descricao, Visivel, Status, Data_Inicio, Data_Concluido, Duracao, Data_Cadastro, DataAlteracao
    ) VALUES (?, ?, ?, ?, ?, 0, ?, 1, 1, ?, NULL, NULL, ?, ?)`,
    [
      id,
      usuarioId,
      titulo,
      monitorId,
      severidade,
      descricao,
      dataMysql,
      dataMysql,
      dataMysql
    ]
  );

  return {
    id,
    created: true,
    severityChanged: false,
    previousSeverity: null
  };
}

async function resolverIncidentesAutomaticosDoMonitor(monitorRow, detalhe = null, checkedAt = new Date()) {
  const monitorId = monitorRow.Ide ?? monitorRow.id;
  const usuarioId = monitorRow.Usuario__Ide ?? monitorRow.user_id;
  const monitorNome = monitorRow.Nome ?? monitorRow.name;
  const dataMysql = toMysqlDate(checkedAt);
  const [ativos] = await banco.query(
    `SELECT Ide AS id
       FROM incidente
      WHERE Usuario__Ide = ?
        AND Monitor__Ide = ?
        AND Status = 1
        AND Tipo = 0`,
    [usuarioId, monitorId]
  );

  if (!ativos.length) return 0;

  const descricaoResolucao = detalhe
    ? `Monitor normalizado. Detalhe tecnico: ${detalhe}`
    : 'Monitor normalizado.';

  await banco.query(
    `UPDATE incidente
        SET Tipo = 1,
            Titulo = ?,
            Descricao = ?,
            Data_Concluido = ?,
            Duracao = GREATEST(TIMESTAMPDIFF(MINUTE, Data_Inicio, ?), 0),
            DataAlteracao = ?
      WHERE Usuario__Ide = ?
        AND Monitor__Ide = ?
        AND Status = 1
        AND Tipo = 0`,
    [
      `${monitorNome} normalizado`,
      descricaoResolucao,
      dataMysql,
      dataMysql,
      dataMysql,
      usuarioId,
      monitorId
    ]
  );

  return ativos.map((item) => item.id);
}

async function sincronizarIncidenteAutomatico(monitorRow, resultado, checkedAt = new Date()) {
  const monitorId = monitorRow.Ide ?? monitorRow.id;
  const usuarioId = monitorRow.Usuario__Ide ?? monitorRow.user_id;
  const monitorNome = monitorRow.Nome ?? monitorRow.name;
  if (!usuarioId || !monitorId || !resultado?.status) return;

  if (resultado.status === 'down' || resultado.status === 'warn') {
    const incidente = await abrirOuAtualizarIncidenteAutomatico(monitorRow, resultado, checkedAt);
    const eventoMonitor = resultado.status === 'down' ? 'monitor.down' : 'monitor.warn';

    if (incidente.created || incidente.severityChanged) {
      await dispararWebhooksEvento(
        usuarioId,
        eventoMonitor,
        payloadEventoMonitor(monitorRow, resultado, {
          incidente_id: incidente.id,
          checked_at: checkedAt.toISOString()
        })
      );
    }

    if (incidente.created) {
      const [rows] = await banco.query('SELECT * FROM incidente WHERE Ide = ? LIMIT 1', [incidente.id]);
      if (rows.length) {
        await dispararWebhooksEvento(
          usuarioId,
          'incident.created',
          payloadEventoIncidente(normalizarIncidenteRow(rows[0]), {
            origem: 'monitor_automatico'
          })
        );
      }
    }
    return;
  }

  if (resultado.status === 'up') {
    const incidentesResolvidos = await resolverIncidentesAutomaticosDoMonitor(monitorRow, resultado.detail, checkedAt);
    if (incidentesResolvidos.length) {
      logInfo(
        `[incidentes-auto] ${monitorNome} -> up | resolvendo ${incidentesResolvidos.length} incidente(s): ${incidentesResolvidos.join(', ')}`
      );
      await dispararWebhooksEvento(
        usuarioId,
        'monitor.up',
        payloadEventoMonitor(monitorRow, resultado, {
          incidentes_resolvidos: incidentesResolvidos,
          checked_at: checkedAt.toISOString()
        })
      );

      for (const incidenteId of incidentesResolvidos) {
        const [rows] = await banco.query('SELECT * FROM incidente WHERE Ide = ? LIMIT 1', [incidenteId]);
        if (rows.length) {
          await dispararWebhooksEvento(
            usuarioId,
            'incident.resolved',
            payloadEventoIncidente(normalizarIncidenteRow(rows[0]), {
              origem: 'monitor_automatico'
            })
          );
        }
      }
    }
  }
}

function payloadMonitorPorRow(row) {
  const monitor = normalizarMonitorRow(row);
  return {
    name: monitor.name,
    type: monitor.type,
    url: monitor.url,
    metodo: monitor.metodo || 'HEAD',
    timeout: monitor.timeout || (monitor.type === 'ICMP' ? 5000 : 30000),
    sslCheck: monitor.sslCheck,
    statusCodes: monitor.statusCodes,
    authTipo: monitor.auth?.tipo || 'NONE',
    authConfig: {
      token: String(monitor.auth?.token || '').trim(),
      user: String(monitor.auth?.user || '').trim(),
      pass: String(monitor.auth?.pass || '').trim()
    },
    body: monitor.body,
    sendJson: !!monitor.sendJson,
    headers: monitor.headers || [],
    graca: monitor.graca || 5,
    heartbeat_token: monitor.heartbeat_token
  };
}

async function executarTesteMonitor(payload) {
  const startedAt = Date.now();

  if (payload.type === 'HTTP') {
    try {
      const urlAlvo = normalizarUrlMonitorBruta(payload.url);
      const headers = montarHeadersHttp(payload);
      const body = prepararCorpoHttp(payload, headers);
      let response;

      if (payload.authTipo === 'DIGEST' && payload.authConfig.user) {
        const { default: DigestClient } = await import('digest-fetch');
        const cliente = new DigestClient(payload.authConfig.user, payload.authConfig.pass || '');
        const signal = AbortSignal.timeout(payload.timeout);
        cliente.getClient = async () => (url, options) => safeFetch(url, {
          ...options, signal, timeout: payload.timeout, sslCheck: payload.sslCheck,
          redirect: 'manual', maxBytes: 65536
        });
        response = await cliente.fetch(urlAlvo, {
          method: payload.metodo,
          headers,
          body
        });
      } else {
        response = await executarRequestHttp(urlAlvo, payload, headers, body);
      }

      const latency = Date.now() - startedAt;

      const statusCode = Number(response.status ?? response.statusCode ?? 0);

      if (!payload.statusCodes.includes(statusCode)) {
        return {
          status: 'down',
          latency,
          detail: `O endpoint respondeu com HTTP ${statusCode} em ${latency}ms, mas esse codigo nao esta na lista aceita (${payload.statusCodes.join(', ')}).`,
          statusCode
        };
      }

      return {
        status: latency > 800 ? 'warn' : 'up',
        latency,
        detail: latency > 800
          ? `O endpoint respondeu com HTTP ${statusCode} em ${latency}ms. A resposta foi valida, mas excedeu o limite de desempenho de 800ms.`
          : `O endpoint respondeu com HTTP ${statusCode} em ${latency}ms dentro do tempo esperado.`,
        statusCode
      };
    } catch (e) {
      return {
        status: 'down',
        latency: null,
        detail: `Falha ao consultar a URL: ${e.message}`
      };
    }
  }

  if (payload.type === 'ICMP') {
    const host = obterHostMonitor(payload.url);
    try {
      const destino = await resolverDestino(host);
      const resultadoPing = await executarPingSistema(destino.address, payload.timeout);
      const latency = resultadoPing.latency ?? (Date.now() - startedAt);
      return {
        status: latency > 250 ? 'warn' : 'up',
        latency,
        detail: latency > 250
          ? `O host ${host} respondeu ao ping em ${latency}ms, acima do limite de desempenho de 250ms.`
          : `O host ${host} respondeu ao ping em ${latency}ms dentro do tempo esperado.`
      };
    } catch (e) {
      return {
        status: 'down',
        latency: null,
        detail: `Nao foi possivel pingar ${host}: ${e.message}`
      };
    }
  }

  return {
    status: 'down',
    latency: null,
    detail: 'Monitor cron aguardando heartbeat.'
  };
}

async function avaliarMonitorCron(row) {
  const [rows] = await banco.query(
    `SELECT Status AS status, Latencia AS latency_ms, Descricao AS detail, Data_Consulta AS checked_at
       FROM consulta
      WHERE Monitor__Ide = ?
      ORDER BY Data_Consulta DESC, Ide DESC
      LIMIT 1`,
    [row.Ide || row.id]
  );

  const ultimoCheck = rows[0] || null;
  const agora = Date.now();
  const toleranciaMs = Math.max(1, Number(row.TimeoutCron ?? row.grace_minutes) || 5) * 60 * 1000;
  const referencia = ultimoCheck?.checked_at
    ? (() => {
        try {
          const ref = new Date(ultimoCheck.checked_at).getTime();
          return isNaN(ref) ? null : ref;
        } catch {
          return null;
        }
      })()
    : new Date(row.Data_Cadastro ?? row.created_at).getTime();

  logInfo(`[avaliar-cron] ${row.Nome}: ultimoCheck=${!!ultimoCheck}, referencia=${referencia ? new Date(referencia).toISOString() : 'null'}, agora=${new Date(agora).toISOString()}, tolerancia=${toleranciaMs}ms, atraso=${referencia ? (agora - referencia) : 'N/A'}ms`);

  if (!ultimoCheck || referencia === null) {
    logInfo(`[avaliar-cron] ${row.Nome}: status=down (sem check valido)`);
    return {
      status: 'down',
      latency: null,
      detail: 'Nenhum heartbeat valido foi recebido ainda para este monitor cron.'
    };
  }

  if ((agora - referencia) > toleranciaMs) {
    logInfo(`[avaliar-cron] ${row.Nome}: status=down (atrasado)`);
    return {
      status: 'down',
      latency: null,
      detail: 'Heartbeat atrasado alem da tolerancia configurada.'
    };
  }

  logInfo(`[avaliar-cron] ${row.Nome}: status=up`);
  return {
    status: 'up',
    latency: ultimoCheck.latency_ms ?? null,
    detail: ultimoCheck.detail || 'Heartbeat recebido dentro da tolerancia.'
  };
}

async function limparReservasHeartbeatExpiradas() {
  await banco.query(
    `DELETE FROM url_temporaria
      WHERE Data_Expiracao <= ?`,
    [toMysqlDate()]
  );
}

async function buscarReservaHeartbeatValida(token, usuarioId = null) {
  await limparReservasHeartbeatExpiradas();

  const params = [token];
  let sql = `
    SELECT Ide AS id, Usuario__Ide AS user_id, Token AS token, Data_Expiracao AS expires_at,
           Ultima_Consulta AS last_heartbeat_at, Data_Consumo AS consumed_at
      FROM url_temporaria
     WHERE Token = ?
       AND Data_Consumo IS NULL
       AND Data_Expiracao > ?`;

  params.push(toMysqlDate());

  if (usuarioId) {
    sql += ' AND Usuario__Ide = ?';
    params.push(usuarioId);
  }

  sql += ' LIMIT 1';

  const [rows] = await banco.query(sql, params);
  return rows[0] || null;
}

async function invalidarReservasHeartbeatUsuario(usuarioId) {
  await banco.query(
    `DELETE FROM url_temporaria
      WHERE Usuario__Ide = ?
        AND Data_Consumo IS NULL`,
    [usuarioId]
  );
}

async function reservarHeartbeatTemporario(usuarioId, req) {
  await invalidarReservasHeartbeatUsuario(usuarioId);

  const token = gerarTokenHex(16);
  const agora = new Date();
  const expiraAt = new Date(agora.getTime() + (15 * 60 * 1000));

  await banco.query(
    `INSERT INTO url_temporaria (
      Ide, Usuario__Ide, Token, Data_Expiracao, Ultima_Consulta, Data_Consumo, Data_Cadastro, DataAlteracao
     ) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)`,
    [uuid(), usuarioId, token, toMysqlDate(expiraAt), toMysqlDate(agora), toMysqlDate(agora)]
  );

  return {
    token,
    heartbeat_url: `${req.protocol}://${req.get('host')}/v1/heartbeat/${token}`,
    expira_em_minutos: 15,
    expira_em: expiraAt.toISOString()
  };
}

async function consumirReservaHeartbeat(token, usuarioId) {
  const reserva = await buscarReservaHeartbeatValida(token, usuarioId);
  if (!reserva) return null;

  await banco.query(
    `UPDATE url_temporaria
        SET Data_Consumo = ?, DataAlteracao = ?
      WHERE Ide = ?`,
    [toMysqlDate(), toMysqlDate(), reserva.id]
  );

  return reserva;
}

async function testarMonitorCronPorHeartbeat(payload, usuarioId) {
  const heartbeatToken = String(payload?.heartbeat_token || '').trim();
  if (!heartbeatToken) {
    return {
      status: 'down',
      latency: null,
      detail: 'Nenhum token de heartbeat foi informado para testar o monitor cron.'
    };
  }

  const [monitorRows] = await banco.query(
    `SELECT Ide, Usuario__Ide, Nome, Tipo_Monitor, TimeoutCron, Data_Cadastro
       FROM monitor
      WHERE CronToken = ?
        AND Usuario__Ide = ?
      LIMIT 1`,
    [heartbeatToken, usuarioId]
  );

  if (!monitorRows.length) {
    const reserva = await buscarReservaHeartbeatValida(heartbeatToken, usuarioId);
    if (!reserva) {
      return {
        status: 'down',
        latency: null,
        detail: 'A URL de heartbeat expirou ou nao pertence a este usuario. Gere uma nova para testar.',
        checked_at: null
      };
    }

    if (!reserva.last_heartbeat_at) {
      return {
        status: 'down',
        latency: null,
        detail: 'Nao ha retorno registrado deste monitor cron ainda.',
        checked_at: null
      };
    }

    return {
      status: 'up',
      latency: null,
      detail: `Ultimo heartbeat recebido em ${reserva.last_heartbeat_at}.`,
      checked_at: reserva.last_heartbeat_at
    };
  }

  const monitorRow = monitorRows[0];
  const [checkRows] = await banco.query(
    `SELECT Status AS status, Latencia AS latency_ms, Descricao AS detail, Data_Consulta AS checked_at
       FROM consulta
      WHERE Monitor__Ide = ?
        AND Descricao = 'Heartbeat recebido.'
      ORDER BY Data_Consulta DESC, Ide DESC
      LIMIT 1`,
    [monitorRow.Ide]
  );

  const ultimoHeartbeat = checkRows[0] || null;
  if (!ultimoHeartbeat) {
    return {
      status: 'down',
      latency: null,
      detail: 'Nao ha retorno registrado deste monitor cron ainda.',
      checked_at: null
    };
  }

  const statusAtual = await avaliarMonitorCron(monitorRow);
  return {
    status: statusAtual.status,
    latency: null,
    detail: `Ultimo heartbeat recebido em ${ultimoHeartbeat.checked_at}.`,
    checked_at: ultimoHeartbeat.checked_at
  };
}

async function avaliarMonitorCronParaRegistro(row) {
  const [rows] = await banco.query(
    `SELECT Latencia AS latency_ms, Data_Consulta AS checked_at FROM consulta
      WHERE Monitor__Ide = ? AND Descricao = 'Heartbeat recebido.'
      ORDER BY Data_Consulta DESC, Ide DESC LIMIT 1`, [row.Ide || row.id]);
  const heartbeat = rows[0];
  const timestamp = heartbeat ? new Date(heartbeat.checked_at).getTime() : NaN;
  const tolerancia = Math.max(1, Number(row.TimeoutCron ?? row.grace_minutes) || 5) * 60000;
  const valido = Number.isFinite(timestamp) && Date.now() - timestamp <= tolerancia;
  return {
    status: valido ? 'up' : 'down', latency: valido ? heartbeat.latency_ms ?? null : null,
    detail: valido ? 'Heartbeat recebido dentro da tolerancia configurada.'
      : heartbeat ? 'Heartbeat atrasado alem da tolerancia configurada.' : 'Nenhum heartbeat foi recebido ainda para este monitor cron.'
  };
}

async function mapComConcorrencia(items, limit, operation) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      await operation(items[index], index);
    }
  }));
}

let rotinaMonitoresEmExecucao = false;

async function executarRotinaMonitores() {
  if (rotinaMonitoresEmExecucao) return;
  rotinaMonitoresEmExecucao = true;

  try {
    const rows = await listarTodosMonitoresAtivos();
    logInfo(`[monitors-routine] Iniciando checagem de ${rows.length} monitor(es) em ${toMysqlDate()}`);
    await mapComConcorrencia(rows, Math.max(1, Math.min(Number(process.env.MONITOR_CONCURRENCY) || 5, 20)), async row => {
      const monitor = normalizarMonitorRow(row);
      try {
        const resultado = monitor.type === 'CRON'
          ? await avaliarMonitorCronParaRegistro(row)
          : await executarTesteMonitor(payloadMonitorPorRow(row));
        await registrarCheck(row.Ide || row.id, resultado.status, resultado.latency, resultado.detail);
        await sincronizarIncidenteAutomatico(row, resultado);
        logInfo(`[monitors-routine] ${monitor.name} (${monitor.type}) -> ${resultado.status}${resultado.latency != null ? ` ${resultado.latency}ms` : ''}`);
      } catch (erroCheck) {
        logError(`[monitors-routine] Falha ao persistir/sincronizar ${monitor.name}: ${erroCheck.message}`);
      }
    });
  } catch (erro) {
    logError('[monitors-routine]', erro);
  } finally {
    rotinaMonitoresEmExecucao = false;
  }
}

async function buscarUsuarioPublico(id) {
  const [rows] = await banco.query(
    `SELECT Ide, Nome, Apelido, Email, Login, VerificadoEmail
       FROM usuario
      WHERE Ide = ?
        AND Status = 0
      LIMIT 1`,
    [id]
  );
  return normalizarUsuarioRow(rows[0]);
}

async function autenticar(req, res, next) {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return res.status(401).json({ erro: 'Token ausente.' });
  let claims;
  try {
    claims = jwt.verify(header.slice(7).trim(), process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('Token invalido.');
  } catch (error) {
    return res.status(401).json({ erro: error.name === 'TokenExpiredError' ? 'Sessao expirada.' : 'Token invalido.' });
  }
  const [rows] = await banco.query('SELECT Sessao_Versao, VerificadoEmail FROM usuario WHERE Ide = ? AND Status = 0 LIMIT 1', [claims.sub]);
  if (!rows.length || !rows[0].VerificadoEmail || Number(claims.sv ?? 0) !== Number(rows[0].Sessao_Versao)) {
    return res.status(401).json({ erro: 'Sessao revogada. Faca login novamente.' });
  }
  req.usuarioId = claims.sub;
  req.sessaoVersao = Number(rows[0].Sessao_Versao);
  req.authType = 'jwt';
  return next();
}

app.get('/health', (_, res) => res.json({ ok: true }));

const WEBHOOK_EVENTS = new Set([
  'monitor.down',
  'monitor.up',
  'monitor.warn',
  'incident.created',
  'incident.resolved'
]);

function normalizarWebhookRow(row) {
  const payloadCustomizado = parseJson(row.Payload_JSON ?? row.custom_payload_json, null);
  const monitorIds = parseJson(row.Monitores ?? row.monitor_ids_json, []);
  const eventos = parseJson(row.Eventos ?? row.event_names_json, null);
  const eventosNormalizados = Array.isArray(eventos) && eventos.length
    ? eventos
    : [];

  return {
    id: row.Ide ?? row.id,
    url: row.URL ?? row.target_url,
    evento: eventosNormalizados[0] || null,
    eventos: eventosNormalizados,
    custom_payload: payloadCustomizado,
    custom_payload_json: (row.Payload_JSON ?? row.custom_payload_json) || '',
    monitor_ids: Array.isArray(monitorIds) ? monitorIds : [],
    ativo: !!(row.Ativo ?? row.ativo),
    created_at: row.Data_Cadastro ?? row.created_at,
    updated_at: row.DataAlteracao ?? row.updated_at
  };
}

function normalizarWebhookLogRow(row) {
  return {
    id: row.Ide ?? row.id,
    webhook_id: row.Webhooks__Ide ?? row.webhook_id,
    evento: row.Evento ?? row.event_name,
    url: row.URL ?? row.target_url,
    status: row.Status_Retorno ?? row.response_status,
    ok: !!(row.Enviado ?? row.success),
    duracao_ms: (row.Tempo ?? row.duration_ms) == null ? null : Number(row.Tempo ?? row.duration_ms),
    payload: (row.Request_Payload ?? row.request_payload) ? parseJson(row.Request_Payload ?? row.request_payload, null) : null,
    resposta: (row.Response_Body ?? row.response_body) || null,
    erro: (row.Erro ?? row.error_message) || null,
    created_at: row.Data_Cadastro ?? row.created_at
  };
}

function validarEventoWebhook(evento) {
  return WEBHOOK_EVENTS.has(String(evento || '').trim());
}

function normalizarPayloadCustomizadoWebhook(valor) {
  if (valor == null || valor === '') return { texto: null, objeto: null };

  let objeto = valor;
  if (typeof valor === 'string') {
    try {
      objeto = JSON.parse(valor);
    } catch (_) {
      throw new Error('O JSON personalizado do webhook esta invalido.');
    }
  }

  if (!objeto || typeof objeto !== 'object' || Array.isArray(objeto)) {
    throw new Error('O JSON personalizado do webhook precisa ser um objeto JSON.');
  }

  return {
    texto: JSON.stringify(objeto),
    objeto
  };
}

function normalizarMonitorIdsWebhook(valor) {
  if (!Array.isArray(valor)) return [];

  return Array.from(
    new Set(
      valor
        .map((item) => String(item || '').trim())
        .filter(Boolean)
    )
  );
}

function normalizarEventosWebhook(valor) {
  const bruto = Array.isArray(valor) ? valor : [valor];
  const eventos = Array.from(
    new Set(
      bruto
        .map((item) => String(item || '').trim())
        .filter(Boolean)
    )
  );

  if (!eventos.length) {
    throw new Error('Selecione ao menos um evento disparador.');
  }

  const invalido = eventos.find((item) => !validarEventoWebhook(item));
  if (invalido) {
    throw new Error(`Evento de webhook invalido: ${invalido}.`);
  }

  return eventos;
}

function webhookAceitaEvento(webhook, eventName) {
  const eventos = Array.isArray(parseJson(webhook.Eventos ?? webhook.event_names_json, null))
    ? parseJson(webhook.Eventos ?? webhook.event_names_json, [])
    : [];

  return eventos.includes(eventName);
}

function obterValorPorCaminho(origem, caminho) {
  if (!caminho) return origem;

  const partes = String(caminho)
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((item) => item.trim())
    .filter(Boolean);

  let atual = origem;
  for (const parte of partes) {
    if (atual == null) return undefined;
    atual = atual[parte];
  }

  return atual;
}

function renderizarTemplateString(template, contexto) {
  const bruto = String(template);
  const correspondenciaExata = bruto.match(/^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/);

  if (correspondenciaExata) {
    return obterValorPorCaminho(contexto, correspondenciaExata[1].trim());
  }

  return bruto.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, caminho) => {
    const valor = obterValorPorCaminho(contexto, String(caminho).trim());
    if (valor == null) return '';
    if (typeof valor === 'object') return JSON.stringify(valor);
    return String(valor);
  });
}

function resolverPayloadCustomizado(template, contexto) {
  if (Array.isArray(template)) {
    return template.map((item) => resolverPayloadCustomizado(item, contexto));
  }

  if (template && typeof template === 'object') {
    return Object.fromEntries(
      Object.entries(template).map(([chave, valor]) => [chave, resolverPayloadCustomizado(valor, contexto)])
    );
  }

  if (typeof template === 'string') {
    return renderizarTemplateString(template, contexto);
  }

  return template;
}

function webhookAceitaMonitor(webhook, data = {}) {
  const monitorIds = Array.isArray(parseJson(webhook.Monitores ?? webhook.monitor_ids_json, []))
    ? parseJson(webhook.Monitores ?? webhook.monitor_ids_json, [])
    : [];

  if (!monitorIds.length) return true;

  const monitorId = data?.monitor?.id || data?.incidente?.monitor_id || null;
  if (!monitorId) return false;

  return monitorIds.includes(monitorId);
}

async function registrarLogWebhook({
  userId,
  webhookId = null,
  eventName,
  targetUrl,
  responseStatus = null,
  success = false,
  durationMs = null,
  requestPayload = null,
  responseBody = null,
  errorMessage = null
}) {
  await banco.query(
    `INSERT INTO webhooks_log
      (Usuario__Ide, Webhooks__Ide, Evento, URL, Status_Retorno, Enviado, Tempo, Request_Payload, Response_Body, Erro)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      webhookId,
      eventName,
      targetUrl,
      responseStatus,
      success ? 1 : 0,
      durationMs,
      requestPayload ? JSON.stringify(requestPayload) : null,
      responseBody,
      errorMessage
    ]
  );
}

function montarPayloadWebhook(eventName, webhook, data = {}, extras = {}) {
  return {
    id: uuid(),
    event: eventName,
    triggered_at: new Date().toISOString(),
    source: 'zelador.me',
    webhook_id: webhook.Ide ?? webhook.id,
    ...extras,
    data
  };
}

function tituloEventoWebhook(eventName) {
  const mapa = {
    'monitor.down': 'Monitor Fora do Ar',
    'monitor.warn': 'Monitor com Lentidao',
    'monitor.up': 'Monitor Recuperado',
    'incident.created': 'Novo Incidente',
    'incident.resolved': 'Incidente Resolvido'
  };
  return mapa[eventName] || eventName;
}

function traduzirStatusMonitor(status) {
  const mapa = {
    up: 'ONLINE',
    down: 'OFFLINE',
    warn: 'LENTO',
    paused: 'PAUSADO'
  };
  return mapa[String(status || '').trim().toLowerCase()] || String(status || '-').toUpperCase();
}

function traduzirSeveridadeIncidente(severidade) {
  const mapa = {
    baixo: 'BAIXO',
    baixa: 'BAIXO',
    medio: 'MEDIO',
    média: 'MEDIO',
    media: 'MEDIO',
    alto: 'ALTO',
    alta: 'ALTO',
    critico: 'CRITICO',
    crítica: 'CRITICO',
    critica: 'CRITICO'
  };
  return mapa[String(severidade || '').trim().toLowerCase()] || String(severidade || '-').toUpperCase();
}

function traduzirTipoIncidente(tipo) {
  const mapa = {
    ativo: 'ATIVO',
    resolvido: 'RESOLVIDO',
    manutencao: 'MANUTENCAO'
  };
  return mapa[String(tipo || '').trim().toLowerCase()] || String(tipo || '-').toUpperCase();
}

function montarContextoPlaceholders(payload, webhook, extras = {}) {
  const monitor = payload.data?.monitor || null;
  const incidente = payload.data?.incidente || null;
  const incidenteInicio = incidente?.inicio || incidente?.data_inicio || null;
  const incidenteResolvidoEm = incidente?.resolvido_em || incidente?.resolved_at || incidente?.data_concluido || null;

  return {
    payload: {
      ...payload,
      event: tituloEventoWebhook(payload.event),
      event_code: payload.event
    },
    event: tituloEventoWebhook(payload.event),
    event_code: payload.event,
    disparado_em: payload.triggered_at,
    triggered_at: payload.triggered_at,
    origem: payload.source,
    source: payload.source,
    webhook_id: payload.webhook_id,
    data: {
      monitor: monitor ? {
        ...monitor,
        status: traduzirStatusMonitor(monitor.status),
        checked_at: monitor.checked_at || null
      } : null,
      incidente: incidente ? {
        ...incidente,
        inicio: incidenteInicio,
        resolved_at: incidenteResolvidoEm,
        resolvido_em: incidenteResolvidoEm,
        severidade: traduzirSeveridadeIncidente(incidente.severidade),
        tipo: traduzirTipoIncidente(incidente.tipo)
      } : null
    },
    dados: {
      monitor: monitor ? {
        id: monitor.id || null,
        nome: monitor.nome || null,
        tipo: monitor.tipo || null,
        status: traduzirStatusMonitor(monitor.status),
        url: monitor.url || null,
        detalhe: monitor.detalhe || null,
        verificado_em: monitor.checked_at || null
      } : null,
      incidente: incidente ? {
        id: incidente.id || null,
        titulo: incidente.titulo || null,
        tipo: traduzirTipoIncidente(incidente.tipo),
        severidade: traduzirSeveridadeIncidente(incidente.severidade),
        monitor: incidente.monitor || null,
        monitor_id: incidente.monitor_id || null,
        descricao: incidente.descricao || null,
        inicio: incidenteInicio,
        resolved_at: incidenteResolvidoEm,
        resolvido_em: incidenteResolvidoEm
      } : null
    },
    extras,
    webhook: {
      id: webhook.Ide ?? webhook.id,
      url: webhook.URL ?? webhook.target_url,
      evento: Array.isArray(parseJson(webhook.Eventos ?? webhook.event_names_json, []))
        ? parseJson(webhook.Eventos ?? webhook.event_names_json, [])[0] || null
        : null
    }
  };
}

function descreverErroFetchWebhook(erro) {
  if (!erro) return 'Falha ao conectar com o destino.';

  if (erro.name === 'AbortError') {
    return 'Timeout ao aguardar resposta do destino.';
  }

  const causa = erro.cause || {};
  const codigo = String(causa.code || erro.code || '').trim().toUpperCase();
  const host = causa.hostname || null;

  if (codigo === 'ENOTFOUND') {
    return `Nao foi possivel resolver o dominio${host ? ` ${host}` : ' informado'}.`;
  }

  if (codigo === 'ECONNREFUSED') {
    return 'A conexao foi recusada pelo destino.';
  }

  if (codigo === 'ECONNRESET') {
    return 'A conexao com o destino foi encerrada inesperadamente.';
  }

  if (codigo === 'ETIMEDOUT' || codigo === 'UND_ERR_CONNECT_TIMEOUT' || codigo === 'UND_ERR_HEADERS_TIMEOUT') {
    return 'Timeout ao conectar ou aguardar resposta do destino.';
  }

  if (codigo === 'DEPTH_ZERO_SELF_SIGNED_CERT' || codigo === 'SELF_SIGNED_CERT_IN_CHAIN') {
    return 'O destino apresentou um certificado SSL invalido ou autoassinado.';
  }

  if (codigo === 'CERT_HAS_EXPIRED') {
    return 'O certificado SSL do destino esta expirado.';
  }

  if (codigo === 'ERR_INVALID_URL') {
    return 'A URL do webhook e invalida.';
  }

  const mensagem = String(causa.message || erro.message || '').trim();
  if (!mensagem || mensagem.toLowerCase() === 'fetch failed') {
    return 'Falha ao conectar com o destino do webhook.';
  }

  return mensagem;
}

async function enviarWebhookDestino(webhook, eventName, userId, data = {}, extras = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  const payload = montarPayloadWebhook(eventName, webhook, data, extras);
  const payloadCustomizado = parseJson(webhook.Payload_JSON ?? webhook.custom_payload_json, null);
  const bodyPayload = payloadCustomizado
    ? resolverPayloadCustomizado(payloadCustomizado, montarContextoPlaceholders(payload, webhook, extras))
    : payload;
  const startedAt = Date.now();

  try {
    const destino = webhook.URL ?? webhook.target_url;
    const response = await safeFetch(destino, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'zelador-webhook/1.0',
        'X-Zelador-Event': eventName,
        ...(extras.test ? { 'X-Zelador-Test': 'true' } : {})
      },
      body: JSON.stringify(bodyPayload),
      signal: controller.signal, timeout: 15000, redirect: 'follow', maxBytes: 65536
    });

    clearTimeout(timeout);

    const responseText = await response.text().catch(() => '');
    await registrarLogWebhook({
      userId,
      webhookId: webhook.Ide ?? webhook.id,
      eventName,
      targetUrl: destino,
      responseStatus: response.status,
      success: response.ok,
      durationMs: Date.now() - startedAt,
      requestPayload: bodyPayload,
      responseBody: responseText ? responseText.slice(0, 1000) : null,
      errorMessage: response.ok ? null : `Destino respondeu com status ${response.status}.`
    });

    return {
      ok: response.ok,
      status: response.status,
      body: responseText || null
    };
  } catch (e) {
    clearTimeout(timeout);
    const mensagem = descreverErroFetchWebhook(e);

    await registrarLogWebhook({
      userId,
      webhookId: webhook.Ide ?? webhook.id,
      eventName,
      targetUrl: webhook.URL ?? webhook.target_url,
      responseStatus: null,
      success: false,
      durationMs: Date.now() - startedAt,
      requestPayload: bodyPayload,
      responseBody: null,
      errorMessage: mensagem
    });

    return {
      ok: false,
      status: null,
      body: mensagem
    };
  }
}

async function dispararWebhookManual(webhook, eventName, userId) {
  const eventoTeste = eventName || (Array.isArray(parseJson(webhook.Eventos ?? webhook.event_names_json, null))
    ? parseJson(webhook.Eventos ?? webhook.event_names_json, [])[0]
    : null);
  const agora = new Date();
  const inicioIncidente = new Date(agora.getTime() - (45 * 60 * 1000)).toISOString();
  const resolvidoEm = agora.toISOString();

  return enviarWebhookDestino(
    webhook,
    eventoTeste,
    userId,
    {
      mensagem: 'Evento de teste disparado manualmente pela tela de Automacoes.',
      monitor: {
        id: 'teste-monitor',
        nome: 'Monitor de Exemplo',
        status: eventoTeste.includes('down') ? 'down' : (eventoTeste.includes('warn') ? 'warn' : 'up'),
        url: 'https://exemplo.zelador.me',
        detalhe: 'Monitor de exemplo usado para validar o webhook.'
      },
      incidente: {
        id: 'teste-incidente',
        titulo: 'Incidente de Exemplo',
        monitor: 'Monitor de Exemplo',
        monitor_id: 'teste-monitor',
        severidade: 'medio',
        tipo: eventoTeste === 'incident.resolved' ? 'resolvido' : 'ativo',
        descricao: 'Carga simulada para testar placeholders no JSON personalizado.',
        inicio: inicioIncidente,
        resolved_at: resolvidoEm,
        resolvido_em: resolvidoEm
      }
    },
    { test: true }
  );
}

async function dispararWebhooksEvento(userId, eventName, data = {}) {
  if (!userId || !validarEventoWebhook(eventName)) return [];

  const [rows] = await banco.query(
    `SELECT *
       FROM webhooks
      WHERE Usuario__Ide = ?
        AND Ativo = 1
      ORDER BY Data_Cadastro DESC`,
    [userId]
  );

  if (!rows.length) return [];

  const resultados = [];
  for (const webhook of rows) {
    if (!webhookAceitaEvento(webhook, eventName)) continue;
    if (!webhookAceitaMonitor(webhook, data)) continue;

    const resultado = await enviarWebhookDestino(webhook, eventName, userId, data);
    resultados.push({
      webhook_id: webhook.id,
      url: webhook.URL ?? webhook.target_url,
      ...resultado
    });
  }

  return resultados;
}

function payloadEventoMonitor(monitorRow, resultado, extras = {}) {
  return {
    event_version: 1,
    entity: 'monitor',
    monitor: {
      id: monitorRow.Ide ?? monitorRow.id,
      nome: monitorRow.Nome ?? monitorRow.name,
      tipo: (monitorRow.Tipo_Monitor ?? monitorRow.type) || null,
      url: (monitorRow.URL ?? monitorRow.url) || null,
      status: resultado.status,
      latencia_ms: resultado.latency ?? null,
      detalhe: resultado.detail || null,
      checked_at: extras.checked_at || new Date().toISOString()
    },
    ...extras
  };
}

function payloadEventoIncidente(incidente, extras = {}) {
  return {
    event_version: 1,
    entity: 'incident',
    incidente: {
      id: incidente.id,
      titulo: incidente.titulo,
      monitor: incidente.monitor,
      monitor_id: incidente.monitor_id || null,
      severidade: incidente.severidade,
      tipo: incidente.tipo,
      visivel: incidente.visivel == null ? null : !!incidente.visivel,
      inicio: incidente.inicio || null,
      resolved_at: incidente.resolved_at || null,
      resolvido_em: incidente.resolved_at || incidente.resolvido_em || null,
      duracao: incidente.duracao ?? null,
      descricao: incidente.descricao || ''
    },
    ...extras
  };
}

app.get('/v1/webhooks', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      `SELECT *
         FROM webhooks
        WHERE Usuario__Ide = ?
        ORDER BY Data_Cadastro DESC`,
      [req.usuarioId]
    );

    return res.json({ webhooks: rows.map(normalizarWebhookRow) });
  } catch (e) {
    logError('[webhooks-list]', e);
    return res.status(500).json({ erro: 'Erro ao carregar webhooks.' });
  }
});

app.get('/v1/webhooks/logs', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      `SELECT *
         FROM webhooks_log
        WHERE Usuario__Ide = ?
        ORDER BY Data_Cadastro DESC, Ide DESC
        LIMIT 10`,
      [req.usuarioId]
    );

    return res.json({ logs: rows.map(normalizarWebhookLogRow) });
  } catch (e) {
    logError('[webhooks-logs]', e);
    return res.status(500).json({ erro: 'Erro ao carregar logs de webhook.' });
  }
});

app.post('/v1/webhooks', autenticar, async (req, res) => {
  const url = String(req.body?.url || '').trim();
  const evento = String(req.body?.evento || '').trim();
  const monitorIds = normalizarMonitorIdsWebhook(req.body?.monitor_ids);

  if (!url) return res.status(400).json({ erro: 'Informe a URL do webhook.' });

  try {
    validarUrlHttp(url);
  } catch (_) {
    return res.status(400).json({ erro: 'Informe uma URL valida com http:// ou https://.' });
  }

  try {
    const eventos = normalizarEventosWebhook(req.body?.eventos || evento);
    const payloadCustomizado = normalizarPayloadCustomizadoWebhook(req.body?.custom_payload);
    let monitorIdsValidados = [];

    if (monitorIds.length) {
      const marcadores = monitorIds.map(() => '?').join(', ');
      const [monitoresRows] = await banco.query(
        `SELECT Ide AS id
           FROM monitor
          WHERE Usuario__Ide = ?
            AND Ide IN (${marcadores})`,
        [req.usuarioId, ...monitorIds]
      );

      monitorIdsValidados = monitoresRows.map((row) => row.id);
      const faltantes = monitorIds.filter((id) => !monitorIdsValidados.includes(id));
      if (faltantes.length) {
        return res.status(400).json({ erro: 'Um ou mais monitores selecionados nao existem mais.' });
      }
    }

    const id = uuid();
    await banco.query(
      `INSERT INTO webhooks (Ide, Usuario__Ide, URL, Eventos, Payload_JSON, Monitores, Ativo, Data_Cadastro, DataAlteracao)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        id,
        req.usuarioId,
        url,
        JSON.stringify(eventos),
        payloadCustomizado.texto,
        monitorIdsValidados.length ? JSON.stringify(monitorIdsValidados) : null,
        toMysqlDate(),
        toMysqlDate()
      ]
    );

    const [rows] = await banco.query(
      `SELECT *
         FROM webhooks
        WHERE Usuario__Ide = ?
          AND Ide = ?
        LIMIT 1`,
      [req.usuarioId, id]
    );

    return res.status(201).json({
      mensagem: 'Webhook salvo com sucesso.',
      webhook: normalizarWebhookRow(rows[0]),
      webhooks: rows.map(normalizarWebhookRow)
    });
  } catch (e) {
    logError('[webhooks-create]', e);
    return res.status(e.message && (
      e.message.includes('JSON personalizado') ||
      e.message.includes('Evento de webhook invalido') ||
      e.message.includes('Selecione ao menos um evento disparador')
    ) ? 400 : 500).json({ erro: e.message || 'Erro ao salvar webhook.' });
  }
});

app.patch('/v1/webhooks/:id/status', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      'SELECT Ide AS id, Ativo AS ativo FROM webhooks WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Webhook nao encontrado.' });

    const novoValor = rows[0].ativo ? 0 : 1;
    await banco.query(
      'UPDATE webhooks SET Ativo = ?, DataAlteracao = ? WHERE Ide = ? AND Usuario__Ide = ?',
      [novoValor, toMysqlDate(), req.params.id, req.usuarioId]
    );

    return res.json({
      mensagem: novoValor ? 'Webhook ativado.' : 'Webhook pausado.',
      ativo: !!novoValor
    });
  } catch (e) {
    logError('[webhooks-toggle]', e);
    return res.status(500).json({ erro: 'Erro ao alterar status do webhook.' });
  }
});

app.post('/v1/webhooks/:id/test', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      'SELECT * FROM webhooks WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Webhook nao encontrado.' });

    const webhook = rows[0];
    const resultado = await dispararWebhookManual(webhook, null, req.usuarioId);

    return res.json({
      mensagem: resultado.ok
        ? 'Teste enviado com sucesso.'
        : (resultado.body || 'O destino respondeu com erro no teste.'),
      resultado
    });
  } catch (e) {
    logError('[webhooks-test]', e);
    return res.status(500).json({ erro: 'Erro ao testar webhook.' });
  }
});

app.put('/v1/webhooks/:id', autenticar, async (req, res) => {
  const url = String(req.body?.url || '').trim();
  const evento = String(req.body?.evento || '').trim();
  const monitorIds = normalizarMonitorIdsWebhook(req.body?.monitor_ids);

  if (!url) return res.status(400).json({ erro: 'Informe a URL do webhook.' });

  try {
    validarUrlHttp(url);
  } catch (_) {
    return res.status(400).json({ erro: 'Informe uma URL valida com http:// ou https://.' });
  }

  try {
    const [existente] = await banco.query(
      'SELECT Ide AS id FROM webhooks WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!existente.length) return res.status(404).json({ erro: 'Webhook nao encontrado.' });

    const eventos = normalizarEventosWebhook(req.body?.eventos || evento);
    const payloadCustomizado = normalizarPayloadCustomizadoWebhook(req.body?.custom_payload);
    let monitorIdsValidados = [];

    if (monitorIds.length) {
      const marcadores = monitorIds.map(() => '?').join(', ');
      const [monitoresRows] = await banco.query(
        `SELECT Ide AS id
           FROM monitor
          WHERE Usuario__Ide = ?
            AND Ide IN (${marcadores})`,
        [req.usuarioId, ...monitorIds]
      );

      monitorIdsValidados = monitoresRows.map((row) => row.id);
      const faltantes = monitorIds.filter((id) => !monitorIdsValidados.includes(id));
      if (faltantes.length) {
        return res.status(400).json({ erro: 'Um ou mais monitores selecionados nao existem mais.' });
      }
    }

    await banco.query(
      `UPDATE webhooks
          SET URL = ?,
              Eventos = ?,
              Payload_JSON = ?,
              Monitores = ?,
              DataAlteracao = ?
        WHERE Ide = ?
          AND Usuario__Ide = ?`,
      [
        url,
        JSON.stringify(eventos),
        payloadCustomizado.texto,
        monitorIdsValidados.length ? JSON.stringify(monitorIdsValidados) : null,
        toMysqlDate(),
        req.params.id,
        req.usuarioId
      ]
    );

    const [rows] = await banco.query(
      'SELECT * FROM webhooks WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );

    return res.json({
      mensagem: 'Webhook atualizado com sucesso.',
      webhook: normalizarWebhookRow(rows[0])
    });
  } catch (e) {
    logError('[webhooks-update]', e);
    return res.status(e.message && (
      e.message.includes('JSON personalizado') ||
      e.message.includes('Evento de webhook invalido') ||
      e.message.includes('Selecione ao menos um evento disparador')
    ) ? 400 : 500).json({ erro: e.message || 'Erro ao atualizar webhook.' });
  }
});

app.delete('/v1/webhooks/:id', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      'SELECT Ide AS id FROM webhooks WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Webhook nao encontrado.' });

    await banco.query('DELETE FROM webhooks WHERE Ide = ? AND Usuario__Ide = ?', [req.params.id, req.usuarioId]);
    return res.json({ mensagem: 'Webhook removido com sucesso.' });
  } catch (e) {
    logError('[webhooks-delete]', e);
    return res.status(500).json({ erro: 'Erro ao remover webhook.' });
  }
});

app.post('/v1/api/auth/register', limRegister, async (req, res) => {
  const { nome_completo, apelido, email, senha, termos_aceitos } = req.body;
  const nome = nome_completo?.trim();
  const nick = apelido?.trim();
  const emailNormalizado = email?.toLowerCase().trim();

  if (!nome || !nick || !emailNormalizado || !senha) {
    return res.status(400).json({ erro: 'Todos os campos sao obrigatorios.' });
  }
  if (!termos_aceitos) return res.status(400).json({ erro: 'Aceite os termos para continuar.' });
  if (!validarEmail(emailNormalizado)) return res.status(400).json({ erro: 'E-mail invalido.' });

  const erroSenha = validarSenha(senha);
  if (erroSenha) return res.status(400).json({ erro: erroSenha });

  try {
    const [existe] = await banco.query(
      'SELECT Ide FROM usuario WHERE Email = ? AND Status = 0 LIMIT 1',
      [emailNormalizado]
    );
    if (existe.length) return res.status(409).json({ erro: 'E-mail ja cadastrado.' });

    const id = uuid();
    const senhaHash = await bcrypt.hash(senha, 12);
    const autoVerificar = !smtpConfigurado() || String(process.env.AUTO_VERIFY_EMAIL || '').toLowerCase() === 'true';
    const verificacaoToken = autoVerificar ? null : gerarTokenHex();

    await banco.query(
      `INSERT INTO usuario (Ide, Nome, Apelido, Email, Senha, Login, Termos, VerificadoEmail, TokenVerificacao, Status)
       VALUES (?, ?, ?, ?, ?, 'local', 1, ?, ?, 0)`,
      [id, nome, nick, emailNormalizado, senhaHash, autoVerificar ? 1 : 0, verificacaoToken]
    );

    if (autoVerificar) {
      return res.status(201).json({
        mensagem: 'Conta criada e ativada com sucesso! Voce ja pode fazer login.',
        status: 'verificado'
      });
    }

    await enviarVerificacao(emailNormalizado, verificacaoToken);

    return res.status(201).json({
      mensagem: 'Conta criada! Verifique seu e-mail para ativar o acesso.',
      status: 'pendente_verificacao'
    });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'E-mail ja cadastrado.' });
    logError('[register]', e);
    return res.status(500).json({ erro: 'Erro interno.' });
  }
});

app.post('/v1/api/auth/login', limLogin, async (req, res) => {
  const emailNormalizado = req.body?.email?.toLowerCase().trim();
  const senha = req.body?.senha;

  if (!emailNormalizado || !senha) {
    return res.status(400).json({ erro: 'E-mail e senha obrigatorios.' });
  }

  try {
    const [rows] = await banco.query(
      `SELECT Ide, Nome, Apelido, Email, Senha, Login, VerificadoEmail, Sessao_Versao
         FROM usuario
        WHERE Email = ?
          AND Status = 0
        LIMIT 1`,
      [emailNormalizado]
    );
    if (!rows.length) return res.status(401).json({ erro: 'E-mail ou senha incorretos.' });

    const usuario = normalizarUsuarioRow(rows[0]);
    if (!usuario.senha_hash) {
      return res.status(401).json({ erro: 'Conta sem senha. Use a opcao de redefinir senha para configurar seu acesso.' });
    }
    if (!await bcrypt.compare(senha, usuario.senha_hash)) {
      return res.status(401).json({ erro: 'E-mail ou senha incorretos.' });
    }
    if (!usuario.email_verificado) {
      return res.status(403).json({ erro: 'E-mail nao verificado.', codigo: 'EMAIL_NAO_VERIFICADO' });
    }

    return res.json({
      token: assinarJWT(usuario.id, rows[0].Sessao_Versao),
      usuario: {
        id: usuario.id,
        nome_completo: usuario.nome_completo,
        apelido: usuario.apelido,
        email: usuario.email,
        provider: usuario.provider,
        email_verificado: !!usuario.email_verificado
      }
    });
  } catch (e) {
    logError('[login]', e);
    return res.status(500).json({ erro: 'Erro interno.' });
  }
});

app.get('/v1/api/auth/me', autenticar, async (req, res) => {
  try {
    const usuario = await buscarUsuarioPublico(req.usuarioId);
    if (!usuario) return res.status(404).json({ erro: 'Usuario nao encontrado.' });
    return res.json({ usuario: { ...usuario, email_verificado: !!usuario.email_verificado } });
  } catch (e) {
    logError('[me]', e);
    return res.status(500).json({ erro: 'Erro interno.' });
  }
});

app.post('/v1/api/auth/resend-verification', limResend, async (req, res) => {
  const emailNormalizado = req.body?.email?.toLowerCase().trim();
  if (!emailNormalizado || !validarEmail(emailNormalizado)) {
    return res.status(400).json({ erro: 'Informe um e-mail valido.' });
  }

  try {
    const [rows] = await banco.query(
      `SELECT Ide, VerificadoEmail
         FROM usuario
        WHERE Email = ?
          AND Status = 0
        LIMIT 1`,
      [emailNormalizado]
    );

    if (!rows.length) {
      return res.json({ mensagem: 'Se o e-mail existir, um novo link sera enviado.' });
    }

    if (rows[0].VerificadoEmail) {
      return res.json({ mensagem: 'Este e-mail ja foi confirmado.' });
    }

    const verificacaoToken = gerarTokenHex();
    await banco.query('UPDATE usuario SET TokenVerificacao = ? WHERE Ide = ?', [verificacaoToken, rows[0].Ide]);
    await enviarVerificacao(emailNormalizado, verificacaoToken);

    return res.json({ mensagem: 'Se o e-mail existir, um novo link sera enviado.' });
  } catch (e) {
    logError('[resend-verification]', e);
    return res.status(500).json({ erro: 'Erro interno.' });
  }
});

app.put('/v1/api/auth/update-profile', autenticar, async (req, res) => {
  const apelido = req.body?.apelido?.trim();
  const novoEmail = req.body?.email?.toLowerCase().trim();

  if (!apelido) return res.status(400).json({ erro: 'O apelido e obrigatorio.' });
  if (!novoEmail || !validarEmail(novoEmail)) return res.status(400).json({ erro: 'Informe um e-mail valido.' });

  try {
    const [userRows] = await banco.query(
      'SELECT Email FROM usuario WHERE Ide = ? AND Status = 0 LIMIT 1',
      [req.usuarioId]
    );
    if (!userRows.length) return res.status(404).json({ erro: 'Usuario nao encontrado.' });

    const emailAlterado = userRows[0].Email !== novoEmail;

    if (emailAlterado) {
      const [duplicado] = await banco.query(
        'SELECT Ide FROM usuario WHERE Email = ? AND Ide <> ? AND Status = 0 LIMIT 1',
        [novoEmail, req.usuarioId]
      );
      if (duplicado.length) return res.status(409).json({ erro: 'Este e-mail ja esta em uso.' });

      const verificacaoToken = gerarTokenHex();
      await banco.query(
        'UPDATE usuario SET Apelido = ?, Email = ?, VerificadoEmail = 0, TokenVerificacao = ?, Sessao_Versao = Sessao_Versao + 1 WHERE Ide = ?',
        [apelido, novoEmail, verificacaoToken, req.usuarioId]
      );
      await enviarVerificacao(novoEmail, verificacaoToken);
    } else {
      await banco.query('UPDATE usuario SET Apelido = ? WHERE Ide = ?', [apelido, req.usuarioId]);
    }

    const usuario = await buscarUsuarioPublico(req.usuarioId);
    return res.json({
      mensagem: emailAlterado ? 'Perfil salvo! Verifique seu novo e-mail para reativar a conta.' : 'Perfil atualizado!',
      usuario: { ...usuario, email_verificado: !!usuario.email_verificado },
      emailAlterado
    });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Este e-mail ja esta em uso.' });
    logError('[update-profile]', e);
    return res.status(500).json({ erro: 'Erro ao atualizar perfil.' });
  }
});

app.put('/v1/api/auth/change-password', autenticar, async (req, res) => {
  const { senhaAtual, novaSenha } = req.body;
  if (typeof senhaAtual !== 'string' || !senhaAtual) return res.status(400).json({ erro: 'Informe sua senha atual.' });
  const erroSenha = validarSenha(novaSenha);
  if (erroSenha) return res.status(400).json({ erro: erroSenha });

  try {
    const [rows] = await banco.query(
      'SELECT Senha, Sessao_Versao FROM usuario WHERE Ide = ? AND Status = 0 LIMIT 1',
      [req.usuarioId]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Usuario nao encontrado.' });

    if (!await bcrypt.compare(senhaAtual, rows[0].Senha)) {
      return res.status(401).json({ erro: 'Senha atual incorreta.' });
    }

    const novaHash = await bcrypt.hash(novaSenha, 12);
    const versao = Number(rows[0].Sessao_Versao);
    const [result] = await banco.query('UPDATE usuario SET Senha = ?, Sessao_Versao = Sessao_Versao + 1 WHERE Ide = ? AND Sessao_Versao = ?', [novaHash, req.usuarioId, versao]);
    if (!result.affectedRows) return res.status(409).json({ erro: 'A sessao mudou. Entre novamente.' });
    return res.json({ mensagem: 'Senha alterada com sucesso!', token: assinarJWT(req.usuarioId, versao + 1) });
  } catch (e) {
    logError('[change-password]', e);
    return res.status(500).json({ erro: 'Erro ao alterar senha.' });
  }
});

app.post('/v1/api/auth/forgot-password', limForgot, async (req, res) => {
  const emailNormalizado = req.body?.email?.toLowerCase().trim();
  if (!emailNormalizado || !validarEmail(emailNormalizado)) {
    return res.status(400).json({ erro: 'Informe um e-mail valido.' });
  }

  try {
    const [rows] = await banco.query(
      'SELECT Ide, Email FROM usuario WHERE Email = ? AND Status = 0 LIMIT 1',
      [emailNormalizado]
    );
    if (rows.length) {
      const resetId = uuid();
      const tokenLimpo = gerarTokenHex();
      const tokenHash = hashToken(tokenLimpo);
      const expira = expiraEmMinutos(30);

      await banco.query(
        `INSERT INTO reset_senha (Ide, Email, Token_Hash, Data_Expiracao)
         VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE Ide = VALUES(Ide), Token_Hash = VALUES(Token_Hash), Data_Expiracao = VALUES(Data_Expiracao), Data_Cadastro = CURRENT_TIMESTAMP`,
        [resetId, rows[0].Email, tokenHash, expira]
      );

      await enviarRedefinicao(rows[0].Email, tokenLimpo, rows[0].Ide);
    }

    return res.json({ mensagem: 'Se o e-mail existir, voce recebera instrucoes.' });
  } catch (e) {
    logError('[forgot-password]', e);
    return res.status(500).json({ erro: 'Erro interno.' });
  }
});

app.get('/v1/api/auth/reset-password/validate', async (req, res) => {
  const { token, uid } = req.query;
  if (!token || !uid) return res.status(400).json({ erro: 'Token invalido.' });

  try {
    const [users] = await banco.query(
      'SELECT Email FROM usuario WHERE Ide = ? AND Status = 0 LIMIT 1',
      [uid]
    );
    if (!users.length) return res.status(400).json({ erro: 'Token invalido ou expirado.' });

    const [rows] = await banco.query(
      `SELECT Email
         FROM reset_senha
        WHERE Email = ?
          AND Token_Hash = ?
          AND Data_Expiracao > NOW()
        ORDER BY Data_Cadastro DESC
        LIMIT 1`,
      [users[0].Email, hashToken(token)]
    );
    if (!rows.length) return res.status(400).json({ erro: 'Token invalido ou expirado.' });

    return res.json({ mensagem: 'Token valido.' });
  } catch (e) {
    logError('[reset-password-validate]', e);
    return res.status(500).json({ erro: 'Erro interno.' });
  }
});

app.post('/v1/api/auth/reset-password', async (req, res) => {
  const { uid, token, novaSenha } = req.body;
  if (!uid || !token || !novaSenha) {
    return res.status(400).json({ erro: 'Dados obrigatorios ausentes.' });
  }

  const erroSenha = validarSenha(novaSenha);
  if (erroSenha) return res.status(400).json({ erro: erroSenha });

  const [precheck] = await banco.query(
    `SELECT r.Ide FROM reset_senha r JOIN usuario u ON u.Email = r.Email
      WHERE u.Ide = ? AND u.Status = 0 AND r.Token_Hash = ? AND r.Data_Expiracao > NOW() LIMIT 1`,
    [uid, hashToken(token)]);
  if (!precheck.length) return res.status(400).json({ erro: 'Token invalido ou expirado.' });
  const novaHash = await bcrypt.hash(novaSenha, 12);
  const connection = await banco.getConnection();
  try {
    await connection.beginTransaction();
    const [users] = await connection.query('SELECT Ide, Email FROM usuario WHERE Ide = ? AND Status = 0 FOR UPDATE', [uid]);
    if (!users.length) {
      await connection.rollback();
      return res.status(400).json({ erro: 'Token invalido ou expirado.' });
    }
    const [tokens] = await connection.query(
      'SELECT Ide FROM reset_senha WHERE Email = ? AND Token_Hash = ? AND Data_Expiracao > NOW() FOR UPDATE',
      [users[0].Email, hashToken(token)]);
    if (!tokens.length) {
      await connection.rollback();
      return res.status(400).json({ erro: 'Token invalido ou expirado.' });
    }
    await connection.query('UPDATE usuario SET Senha = ?, Sessao_Versao = Sessao_Versao + 1 WHERE Ide = ?', [novaHash, uid]);
    await connection.query('DELETE FROM reset_senha WHERE Email = ?', [users[0].Email]);
    await connection.commit();
    return res.json({ mensagem: 'Senha redefinida com sucesso.' });
  } catch (e) {
    await connection.rollback();
    logError('[reset-password]', e);
    return res.status(500).json({ erro: 'Erro interno.' });
  } finally {
    connection.release();
  }
});

app.get('/v1/api/auth/verificar-email', async (req, res) => {
  const { token } = req.query;
  if (!token) return res.status(400).json({ erro: 'Link invalido.' });

  try {
    const [rows] = await banco.query(
      `SELECT Ide
         FROM usuario
        WHERE TokenVerificacao = ?
          AND VerificadoEmail = 0
          AND Status = 0
        LIMIT 1`,
      [token]
    );
    if (!rows.length) return res.status(400).json({ erro: 'Link invalido ou ja utilizado.' });

    await banco.query('UPDATE usuario SET VerificadoEmail = 1, TokenVerificacao = NULL WHERE Ide = ?', [rows[0].Ide]);
    return res.json({ mensagem: 'E-mail verificado!' });
  } catch (e) {
    logError('[verificar-email]', e);
    return res.status(500).json({ erro: 'Erro interno.' });
  }
});

app.get('/v1/monitors', autenticar, async (req, res) => {
  try {
    const monitors = await listarMonitoresUsuario(req.usuarioId);
    return res.json({ monitors });
  } catch (e) {
    logError('[monitors-list]', e);
    return res.status(500).json({ erro: 'Erro ao listar monitores.' });
  }
});

app.get('/v1/monitors/resumo', autenticar, async (req, res) => {
  try {
    const monitors = await listarMonitoresUsuario(req.usuarioId);
    const resumo = {
      total: monitors.length,
      online: monitors.filter((item) => item.current_status === 'up').length,
      warning: monitors.filter((item) => item.current_status === 'warn').length,
      offline: monitors.filter((item) => item.current_status === 'down').length,
      paused: monitors.filter((item) => item.current_status === 'paused').length
    };

    logInfo(`[monitors-resumo] total: ${resumo.total}, online: ${resumo.online}, warning: ${resumo.warning}, offline: ${resumo.offline}, paused: ${resumo.paused}`);
    monitors.forEach(m => logInfo(`[monitors-resumo] ${m.name} (${m.type}) -> ${m.current_status}`));

    return res.json({ resumo, monitors });
  } catch (e) {
    logError('[monitors-resumo]', e);
    return res.status(500).json({ erro: 'Erro ao gerar resumo.' });
  }
});

app.post('/v1/monitors/test', autenticar, limMonitorTest, async (req, res) => {
  const payload = normalizarPayloadMonitor(req.body);
  const erro = validarPayloadMonitor(payload);
  if (erro) return res.status(400).json({ erro });

  try {
    const resultado = payload.type === 'CRON'
      ? await testarMonitorCronPorHeartbeat(payload, req.usuarioId)
      : await executarTesteMonitor(payload);
    return res.json({ resultado });
  } catch (e) {
    logError('[monitors-test]', e);
    return res.status(500).json({ erro: 'Erro ao testar monitor.' });
  }
});

app.post('/v1/monitors/cron-token', autenticar, async (req, res) => {
  try {
    const reserva = await reservarHeartbeatTemporario(req.usuarioId, req);
    return res.json(reserva);
  } catch (e) {
    logError('[cron-token]', e);
    return res.status(500).json({ erro: 'Erro ao gerar URL temporaria do heartbeat.' });
  }
});

app.post('/v1/monitors', autenticar, async (req, res) => {
  const payload = normalizarPayloadMonitor(req.body);
  const erro = validarPayloadMonitor(payload);
  if (erro) return res.status(400).json({ erro });

  try {
    let reservaHeartbeat = null;
    if (payload.type === 'CRON') {
      reservaHeartbeat = await consumirReservaHeartbeat(payload.heartbeat_token, req.usuarioId);
      if (!reservaHeartbeat) {
        return res.status(400).json({ erro: 'A URL de heartbeat expirou ou e invalida. Gere uma nova antes de criar o monitor cron.' });
      }
    }

    const id = uuid();
    await banco.query(
      `INSERT INTO monitor (
        Ide, Usuario__Ide, Nome, URL, Tipo_Monitor, Metodo_HTTP, Timeout, VerificaSSL,
        Codigo_Aceitos, Tipo_Autenticacao, Configuracao_Autenticacao, Body_Requisicao,
        EnviaJSON, HeadersJSON, TimeoutCron, CronToken, Status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        req.usuarioId,
        payload.name,
        payload.type === 'HTTP' ? normalizarUrlMonitorBruta(payload.url) : payload.url,
        payload.type,
        payload.metodo,
        payload.timeout,
        payload.sslCheck ? 1 : 0,
        JSON.stringify(payload.statusCodes),
        payload.authTipo,
        JSON.stringify(payload.authConfig),
        payload.body,
        payload.sendJson ? 1 : 0,
        JSON.stringify(payload.headers),
        payload.graca,
        payload.heartbeat_token,
        payload.pausado ? 1 : 0
      ]
    );

    if (!payload.pausado) {
      if (payload.type === 'CRON' && reservaHeartbeat?.last_heartbeat_at) {
        const detalhe = 'Heartbeat recebido.';
        await registrarCheck(id, 'up', null, detalhe, reservaHeartbeat.last_heartbeat_at);
        await sincronizarIncidenteAutomatico(
          { id, user_id: req.usuarioId, name: payload.name, type: payload.type, url: payload.url },
          { status: 'up', latency: null, detail: detalhe },
          new Date(reservaHeartbeat.last_heartbeat_at)
        );
      } else if (payload.type !== 'CRON') {
        const resultado = await executarTesteMonitor(payload);
        await registrarCheck(id, resultado.status, resultado.latency, resultado.detail);
        await sincronizarIncidenteAutomatico({ id, user_id: req.usuarioId, name: payload.name, type: payload.type, url: payload.url }, resultado);
      }
    }

    const [rows] = await banco.query('SELECT * FROM monitor WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1', [id, req.usuarioId]);
    const monitor = await montarMonitorComEstado(
      rows[0],
      await carregarChecksMonitores([id]),
      await carregarChecksMonitoresPorPeriodo([id], 30, obterDataMinimaSlaDashboard())
    );
    return res.status(201).json({ mensagem: 'Monitor criado com sucesso.', monitor });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Token de heartbeat ja utilizado.' });
    logError('[monitors-create]', e);
    return res.status(500).json({ erro: 'Erro ao criar monitor.' });
  }
});

app.get('/v1/monitors/:id', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      'SELECT * FROM monitor WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Monitor nao encontrado.' });

    const monitor = await montarMonitorComEstado(
      rows[0],
      await carregarChecksMonitores([req.params.id]),
      await carregarChecksMonitoresPorPeriodo([req.params.id], 30, obterDataMinimaSlaDashboard())
    );
    return res.json({ monitor });
  } catch (e) {
    logError('[monitors-get]', e);
    return res.status(500).json({ erro: 'Erro ao buscar monitor.' });
  }
});

app.put('/v1/monitors/:id', autenticar, async (req, res) => {
  const payload = normalizarPayloadMonitor(req.body);
  const erro = validarPayloadMonitor(payload);
  if (erro) return res.status(400).json({ erro });

  try {
    const [existe] = await banco.query(
      'SELECT Ide FROM monitor WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!existe.length) return res.status(404).json({ erro: 'Monitor nao encontrado.' });

    await banco.query(
      `UPDATE monitor
          SET Nome = ?, URL = ?, Tipo_Monitor = ?, Metodo_HTTP = ?, Timeout = ?, VerificaSSL = ?,
              Codigo_Aceitos = ?, Tipo_Autenticacao = ?, Configuracao_Autenticacao = ?, Body_Requisicao = ?,
              EnviaJSON = ?, HeadersJSON = ?, TimeoutCron = ?, CronToken = ?, Status = ?
        WHERE Ide = ? AND Usuario__Ide = ?`,
      [
        payload.name,
        payload.type === 'HTTP' ? normalizarUrlMonitorBruta(payload.url) : payload.url,
        payload.type,
        payload.metodo,
        payload.timeout,
        payload.sslCheck ? 1 : 0,
        JSON.stringify(payload.statusCodes),
        payload.authTipo,
        JSON.stringify(payload.authConfig),
        payload.body,
        payload.sendJson ? 1 : 0,
        JSON.stringify(payload.headers),
        payload.graca,
        payload.heartbeat_token,
        payload.pausado ? 1 : 0,
        req.params.id,
        req.usuarioId
      ]
    );

    const [rows] = await banco.query('SELECT * FROM monitor WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1', [req.params.id, req.usuarioId]);
    const monitor = await montarMonitorComEstado(
      rows[0],
      await carregarChecksMonitores([req.params.id]),
      await carregarChecksMonitoresPorPeriodo([req.params.id], 30, obterDataMinimaSlaDashboard())
    );
    return res.json({ mensagem: 'Monitor atualizado com sucesso.', monitor });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Token de heartbeat ja utilizado.' });
    logError('[monitors-update]', e);
    return res.status(500).json({ erro: 'Erro ao atualizar monitor.' });
  }
});

app.delete('/v1/monitors/:id', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      'SELECT Ide, Usuario__Ide, Nome, Tipo_Monitor, URL FROM monitor WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Monitor nao encontrado.' });

    await resolverIncidentesAutomaticosDoMonitor(rows[0], 'Monitor removido.', new Date());
    await banco.query('DELETE FROM consulta WHERE Monitor__Ide = ?', [req.params.id]);
    await banco.query('DELETE FROM monitor WHERE Ide = ? AND Usuario__Ide = ?', [req.params.id, req.usuarioId]);

    return res.json({ mensagem: 'Monitor removido com sucesso.', nome: rows[0].Nome });
  } catch (e) {
    logError('[monitors-delete]', e);
    return res.status(500).json({ erro: 'Erro ao remover monitor.' });
  }
});

app.post('/v1/monitors/:id/pause', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      'SELECT Ide, Usuario__Ide, Nome, Tipo_Monitor, URL FROM monitor WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Monitor nao encontrado.' });

    await banco.query('UPDATE monitor SET Status = 1 WHERE Ide = ? AND Usuario__Ide = ?', [req.params.id, req.usuarioId]);
    await resolverIncidentesAutomaticosDoMonitor(rows[0], 'Monitor pausado manualmente.', new Date());
    return res.json({ mensagem: 'Monitor pausado.' });
  } catch (e) {
    logError('[monitors-pause]', e);
    return res.status(500).json({ erro: 'Erro ao pausar monitor.' });
  }
});

app.post('/v1/monitors/:id/resume', autenticar, async (req, res) => {
  try {
    await banco.query('UPDATE monitor SET Status = 0 WHERE Ide = ? AND Usuario__Ide = ?', [req.params.id, req.usuarioId]);
    return res.json({ mensagem: 'Monitor reativado.' });
  } catch (e) {
    logError('[monitors-resume]', e);
    return res.status(500).json({ erro: 'Erro ao reativar monitor.' });
  }
});

app.post('/v1/monitors/:id/ping', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      'SELECT * FROM monitor WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Monitor nao encontrado.' });

    const payload = payloadMonitorPorRow(rows[0]);
    const resultado = payload.type === 'CRON'
      ? await avaliarMonitorCronParaRegistro(rows[0])
      : await executarTesteMonitor(payload);
    await registrarCheck(req.params.id, resultado.status, resultado.latency, resultado.detail);
    await sincronizarIncidenteAutomatico(rows[0], resultado);

    const monitor = await montarMonitorComEstado(
      rows[0],
      await carregarChecksMonitores([req.params.id]),
      await carregarChecksMonitoresPorPeriodo([req.params.id], 30, obterDataMinimaSlaDashboard())
    );
    return res.json({ mensagem: 'Ping executado.', resultado, monitor });
  } catch (e) {
    logError('[monitors-ping]', e);
    return res.status(500).json({ erro: 'Erro ao executar ping.' });
  }
});

// Série mensal usa o calendário vigente, inclusive dias sem consultas.
function construirResumoMensal(checks, referencia = new Date()) {
  const inicio = inicioDoMesLocal(referencia);
  const fim = new Date(inicio); fim.setMonth(fim.getMonth() + 1);
  const dias = new Map();
  for (const dia = new Date(inicio); dia < fim; dia.setDate(dia.getDate() + 1)) {
    dias.set(formatarChaveDiaLocal(dia), { date: formatarChaveDiaLocal(dia), label: formatarDiaLabel(dia), checked_at: new Date(dia).toISOString(), total_checks: 0, up_checks: 0, latencias: [] });
  }
  const periodo = checks.filter(item => new Date(item.checked_at) >= inicio && new Date(item.checked_at) < fim);
  periodo.forEach(item => {
    const dia = dias.get(formatarChaveDiaLocal(item.checked_at));
    if (!dia) return;
    dia.total_checks += 1;
    if (item.status !== 'down') dia.up_checks += 1;
    if (item.latency_ms != null && Number.isFinite(Number(item.latency_ms))) dia.latencias.push(Number(item.latency_ms));
  });
  const serie = [...dias.values()].map(dia => {
    const sla = dia.total_checks ? Number((100 * dia.up_checks / dia.total_checks).toFixed(2)) : null;
    return { date: dia.date, label: dia.label, checked_at: dia.checked_at, total_checks: dia.total_checks, sla,
      status: statusPorSla(sla, 'no-data'),
      latency: dia.latencias.length ? Number((dia.latencias.reduce((a,b) => a+b,0) / dia.latencias.length).toFixed(2)) : null };
  });
  const latencias = periodo.filter(item => item.latency_ms != null && Number.isFinite(Number(item.latency_ms))).map(item => Number(item.latency_ms));
  const offlineMs = periodo.reduce((total,item,index) => item.status === 'down' && periodo[index+1]
    ? total + Math.max(0,new Date(periodo[index+1].checked_at) - new Date(item.checked_at)) : total,0);
  return { periodo: 'mes', rotulo_periodo: inicio.toLocaleDateString('pt-BR',{month:'long',year:'numeric'}),
    inicio_periodo: formatarChaveDiaLocal(inicio), fim_periodo: formatarChaveDiaLocal(new Date(fim.getTime()-1)),
    historico_do_dia: serie,
    resumo_periodo: { sla: calcularSlaChecks(periodo), total_checks: periodo.length, offline_ms: offlineMs,
      latencia_media: latencias.length ? latencias.reduce((a,b) => a+b,0)/latencias.length : null } };
}

async function carregarHistoricoMesMonitor(id) {
  const inicio = inicioDoMesLocal();
  const fim = new Date(inicio); fim.setMonth(fim.getMonth()+1);
  const [checks] = await banco.query(
    `SELECT Status AS status, Latencia AS latency_ms, Data_Consulta AS checked_at FROM consulta
      WHERE Monitor__Ide = ? AND Data_Consulta >= ? AND Data_Consulta < ? ORDER BY Data_Consulta ASC, Ide ASC`,
    [id,toMysqlDate(inicio),toMysqlDate(fim)]
  );
  return construirResumoMensal(checks);
}

app.get('/v1/monitors/:id/historico', autenticar, async (req, res) => {
  try {
    const [monRows] = await banco.query(
      'SELECT Ide FROM monitor WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!monRows.length) return res.status(404).json({ erro: 'Monitor nao encontrado.' });
    if (req.query.periodo === 'mes') return res.json(await carregarHistoricoMesMonitor(req.params.id));


    const [rows] = await banco.query(
      `SELECT Status AS status, Latencia AS latency_ms, Descricao AS detail, Data_Consulta AS checked_at
         FROM consulta
        WHERE Monitor__Ide = ?
        ORDER BY Data_Consulta DESC, Ide DESC
        LIMIT 30`,
      [req.params.id]
    );

    const dataInformada = String(req.query.data || '').trim();
    const dataAtual = inicioDoDiaLocal();
    let diaSelecionado = formatarChaveDiaLocal(dataAtual);

    if (/^\d{4}-\d{2}-\d{2}$/.test(dataInformada)) {
      diaSelecionado = dataInformada;
    }

    const checksPeriodoMap = await carregarChecksMonitoresPorPeriodo(
      [req.params.id],
      30,
      obterDataMinimaSlaDashboard()
    );
    const checksPeriodo = checksPeriodoMap[req.params.id] || [];
    const serieDiaria = construirSerieSlaDiaria(checksPeriodo, 30, 'no-data');
    const historicoDoDia = checksPeriodo
      .filter((row) => formatarChaveDiaLocal(row.checked_at) === diaSelecionado)
      .map((row) => ({
        status: row.status,
        latency: row.latency_ms,
        detail: row.detail,
        checked_at: row.checked_at
      }));

    return res.json({
      historico: rows.reverse().map((row) => ({
        status: row.status,
        latency: row.latency_ms,
        detail: row.detail,
        checked_at: row.checked_at
      })),
      historico_diario: serieDiaria.serie,
      historico_do_dia: historicoDoDia,
      data_referencia: formatarChaveDiaLocal(dataAtual),
      dia_selecionado: diaSelecionado,
      sla_month: calcularSlaMesAtual(checksPeriodo)
    });
  } catch (e) {
    logError('[monitors-historico]', e);
    return res.status(500).json({ erro: 'Erro ao carregar historico.' });
  }
});

app.get('/v1/reports/overview', autenticar, async (req, res) => {
  const periodo = [7, 30, 90].includes(Number(req.query.periodo)) ? Number(req.query.periodo) : 7;
  const monitorFiltro = String(req.query.monitor || 'todos');

  try {
    const todosMonitores = await listarMonitoresUsuario(req.usuarioId);
    const monitoresDisponiveis = todosMonitores.map((monitor) => ({
      id: monitor.id,
      nome: monitor.name,
      tipo: monitor.type,
      status: monitor.current_status
    }));

    const monitoresFiltrados = monitorFiltro === 'todos'
      ? monitoresDisponiveis
      : monitoresDisponiveis.filter((monitor) => monitor.id === monitorFiltro);

    const monitorIds = monitoresFiltrados.map((monitor) => monitor.id);
    const monitorNames = monitoresFiltrados.map((monitor) => monitor.nome);
    const dataLimite = new Date(Date.now() - (periodo * 24 * 60 * 60 * 1000));
    const dataLimiteMysql = toMysqlDate(dataLimite);

    let checks = [];
    if (monitorIds.length) {
      const placeholders = monitorIds.map(() => '?').join(', ');
      const [checkRows] = await banco.query(
        `SELECT Monitor__Ide AS monitor_id, Status AS status, Latencia AS latency_ms, Data_Consulta AS checked_at
           FROM consulta
          WHERE Monitor__Ide IN (${placeholders})
            AND Data_Consulta >= ?
          ORDER BY Data_Consulta ASC, Ide ASC`,
        [...monitorIds, dataLimiteMysql]
      );
      checks = checkRows;
    }

    const [incidentRows] = await banco.query(
      `SELECT i.Ide AS id, i.Titulo AS titulo, m.Nome AS monitor, i.Monitor__Ide AS monitor_id,
              i.Nivel AS severidade, i.Tipo AS tipo, i.Descricao AS descricao,
              i.Data_Inicio AS inicio, i.Data_Concluido AS resolved_at, i.Duracao AS duracao
         FROM incidente i
         LEFT JOIN monitor m ON m.Ide = i.Monitor__Ide
        WHERE i.Usuario__Ide = ?
          AND i.Data_Inicio >= ?
        ORDER BY i.Data_Inicio DESC`,
      [req.usuarioId, dataLimiteMysql]
    );

    const incidents = incidentRows
      .filter((row) => {
        if (!monitorIds.length) return false;
        if (row.monitor_id && monitorIds.includes(row.monitor_id)) return true;
        return monitorNames.includes(row.monitor);
      })
      .map((row) => {
        const tipoIncidente = tipoIncidenteParaTexto(row.tipo);
        const severidadeTexto = nivelIncidenteParaTexto(row.severidade);
        const tipoRelatorio = tipoIncidente === 'manutencao'
          ? 'warn'
          : (severidadeTexto === 'critico' || severidadeTexto === 'alto' ? 'down' : 'warn');
        return {
          id: row.id,
          titulo: row.titulo,
          monitor: row.monitor_id || row.monitor,
          monitor_nome: row.monitor,
          inicio: new Date(row.inicio).getTime(),
          duracao: Number(row.duracao) || 0,
          recuperacao: Number(row.duracao) || 0,
          tipo: tipoRelatorio
        };
      });

    const checksPorMonitor = {};
    const uptimePorMonitor = {};
    const latenciaPorMonitor = {};
    const incPorMonitor = {};
    const dias = [];
    const uptimeSerieMap = {};
    const latSerieMap = {};

    for (let i = periodo - 1; i >= 0; i -= 1) {
      const dia = new Date();
      dia.setHours(0, 0, 0, 0);
      dia.setDate(dia.getDate() - i);
      const chave = dia.toISOString().slice(0, 10);
      dias.push(chave);
      uptimeSerieMap[chave] = { total: 0, up: 0 };
      latSerieMap[chave] = [];
    }

    checks.forEach((check) => {
      if (!checksPorMonitor[check.monitor_id]) checksPorMonitor[check.monitor_id] = [];
      checksPorMonitor[check.monitor_id].push(check);

      const chaveDia = new Date(check.checked_at).toISOString().slice(0, 10);
      if (uptimeSerieMap[chaveDia]) {
        uptimeSerieMap[chaveDia].total += 1;
        if (check.status !== 'down') uptimeSerieMap[chaveDia].up += 1;
      }
      if (latSerieMap[chaveDia] && check.latency_ms != null) {
        latSerieMap[chaveDia].push(Number(check.latency_ms));
      }
    });

    monitoresFiltrados.forEach((monitor) => {
      const checksMonitor = checksPorMonitor[monitor.id] || [];
      const totalChecks = checksMonitor.length;
      const totalDisponiveis = checksMonitor.filter((item) => item.status !== 'down').length;
      const latencias = checksMonitor
        .map((item) => item.latency_ms)
        .filter((item) => item != null)
        .map((item) => Number(item));

      uptimePorMonitor[monitor.id] = totalChecks
        ? Number(((totalDisponiveis / totalChecks) * 100).toFixed(2))
        : (monitor.status === 'down' ? 0 : 100);
      latenciaPorMonitor[monitor.id] = latencias;
      incPorMonitor[monitor.id] = incidents.filter((inc) => inc.monitor === monitor.id || inc.monitor_nome === monitor.nome).length;
    });

    const uptimeVals = Object.values(uptimePorMonitor);
    const latenciaAgrupada = Object.values(latenciaPorMonitor).flat();
    const serieUptime = {
      labels: dias.map((dia) => {
        const data = new Date(`${dia}T00:00:00`);
        return data.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
      }),
      valores: dias.map((dia) => {
        const item = uptimeSerieMap[dia];
        if (!item.total) return 100;
        return Number(((item.up / item.total) * 100).toFixed(2));
      })
    };
    const serieLatencia = {
      labels: serieUptime.labels,
      valores: dias.map((dia) => {
        const valores = latSerieMap[dia];
        if (!valores.length) return 0;
        return Math.round(valores.reduce((acc, val) => acc + val, 0) / valores.length);
      })
    };

    return res.json({
      periodo,
      monitoresDisponiveis,
      monitoresFiltrados,
      incidentes: incidents,
      uptimePorMonitor,
      latenciaPorMonitor,
      incPorMonitor,
      uptimeMedio: uptimeVals.length
        ? Number((uptimeVals.reduce((acc, val) => acc + val, 0) / uptimeVals.length).toFixed(2))
        : 100,
      totalIncidentes: incidents.length,
      latenciaMedia: latenciaAgrupada.length
        ? Math.round(latenciaAgrupada.reduce((acc, val) => acc + val, 0) / latenciaAgrupada.length)
        : 0,
      minutosQueda: incidents.reduce((acc, inc) => acc + (Number(inc.duracao) || 0), 0),
      serieUptime,
      serieLatencia
    });
  } catch (e) {
    logError('[reports-overview]', e);
    return res.status(500).json({ erro: 'Erro ao gerar relatorio.' });
  }
});

app.post('/v1/heartbeat/:token', async (req, res) => {
  try {
    const [rows] = await banco.query(
      'SELECT * FROM monitor WHERE CronToken = ? AND Status = 0 LIMIT 1',
      [req.params.token]
    );
    if (!rows.length) {
      const reserva = await buscarReservaHeartbeatValida(req.params.token);
      if (!reserva) {
        return res.status(404).json({ erro: 'Heartbeat invalido.' });
      }

      await banco.query(
        `UPDATE url_temporaria
            SET Ultima_Consulta = ?, DataAlteracao = ?
          WHERE Ide = ?`,
        [toMysqlDate(), toMysqlDate(), reserva.id]
      );

      return res.json({ mensagem: 'Heartbeat temporario registrado.' });
    }

    const monitorRow = rows[0];
    const incidentesAtivosAntes = await listarIncidentesAutomaticosAtivos(monitorRow.Usuario__Ide, monitorRow.Ide);

    await registrarCheck(monitorRow.Ide, 'up', null, 'Heartbeat recebido.');
    await sincronizarIncidenteAutomatico(monitorRow, { status: 'up', latency: null, detail: 'Heartbeat recebido.' });

    const [incidentesAtivosDepois] = await banco.query(
      `SELECT Ide AS id
         FROM incidente
        WHERE Usuario__Ide = ?
          AND Monitor__Ide = ?
          AND Status = 1
          AND Tipo = 0
         LIMIT 1`,
      [monitorRow.Usuario__Ide, monitorRow.Ide]
    );

    logInfo(
      `[heartbeat] ${monitorRow.Nome} (${monitorRow.Tipo_Monitor}) recebido | ativos antes: ${incidentesAtivosAntes.length} | ativos depois: ${incidentesAtivosDepois.length}`
    );

    return res.json({ mensagem: 'Heartbeat registrado.' });
  } catch (e) {
    logError('[heartbeat]', e);
    return res.status(500).json({ erro: 'Erro ao registrar heartbeat.' });
  }
});

/* ═══════════════════════════════════════════════════════════════════════════
   ENDPOINTS — PAGINA DE STATUS
   GET    /v1/status-config          → buscar configuração
   PUT    /v1/status-config          → salvar configuração
═══════════════════════════════════════════════════════════════════════════ */

function normalizarPaginaStatusRow(row, req = null) {
  const tipoDominio = Number(row.Tipo_Dominio ?? row.tipo_dominio ?? 0);
  const url = String(row.URL ?? row.url ?? '').trim();
  const logo = row.Logo ?? row.logo ?? row.Logo_URL ?? row.logo_url ?? null;
  return {
    id: row.Ide ?? row.id,
    nome_pagina: row.Nome ?? row.nome_pagina,
    descricao: (row.Descricao ?? row.descricao) || '',
    cor_marca: row.Cor ?? row.cor_marca,
    logo_url: logo,
    link_suporte: (row.Suporte ?? row.link_suporte) || null,
    historico_dias: row.Historico ?? row.historico_dias,
    redes_sociais: parseJson(row.Redes_Sociais ?? row.redes_sociais, {
      instagram: '', site: '', github: '',
      instagram_ativo: true, site_ativo: true, github_ativo: true
    }),
    servicos_visiveis: parseJson(row.Visivel ?? row.servicos_visiveis, []),
    tipo_dominio: tipoDominio === 1 ? 'personalizado' : 'subdominio',
    slug: tipoDominio === 0 ? url : '',
    dominio_personalizado: tipoDominio === 1 ? url : ''
  };
}

const STATUS_CONFIG_PADRAO = {
  nome_pagina: 'Status',
  descricao: '',
  cor_marca: '#5b6af5',
  logo_url: null,
  link_suporte: '',
  historico_dias: 30,
  redes_sociais: { instagram: '', site: '', github: '', instagram_ativo: true, site_ativo: true, github_ativo: true },
  servicos_visiveis: [],
  tipo_dominio: 'subdominio',
  slug: '',
  dominio_personalizado: ''
};

function calcularResumoPublicoMonitores(monitores = []) {
  const totais = {
    total: monitores.length,
    online: monitores.filter((item) => item.current_status === 'up').length,
    warning: monitores.filter((item) => item.current_status === 'warn').length,
    offline: monitores.filter((item) => item.current_status === 'down').length,
    paused: monitores.filter((item) => item.current_status === 'paused').length
  };

  let status_geral = 'up';
  if (totais.offline > 0) status_geral = 'down';
  else if (totais.warning > 0) status_geral = 'warn';
  else if (!totais.total) status_geral = 'empty';

  return {
    status_geral,
    ...totais
  };
}

async function buscarConfiguracaoStatusPublica({ slug = null, dominio = null }, req) {
  let sql = `SELECT Ide, Usuario__Ide, Nome, Descricao, Cor, Suporte, Historico,
    Redes_Sociais, Visivel, Tipo_Dominio, URL,
    CASE WHEN Logo LIKE 'data:image/%' THEN MD5(Logo) ELSE NULL END AS Logo_Versao,
    CASE WHEN Logo LIKE 'data:image/%' THEN NULL ELSE COALESCE(NULLIF(Logo, ''), Logo_URL) END AS Logo
    FROM pagina WHERE `;
  const args = [];

  if (slug) {
    sql += 'Tipo_Dominio = 0 AND URL = ?';
    args.push(String(slug).trim().toLowerCase());
  } else if (dominio) {
    sql += 'Tipo_Dominio = 1 AND URL = ?';
    args.push(String(dominio).trim().toLowerCase());
  } else {
    return null;
  }

  sql += ' LIMIT 1';

  const [rows] = await banco.query(sql, args);
  if (!rows.length) return null;

  const config = normalizarPaginaStatusRow(rows[0], req);
  if (rows[0].Logo_Versao) {
    config.logo_url = `/v1/public/status/logo/${encodeURIComponent(config.id)}?v=${rows[0].Logo_Versao}`;
  }
  return { row: rows[0], config };
}

async function buscarPaginaStatusPublica({ slug = null, dominio = null }, req) {
  const pagina = await buscarConfiguracaoStatusPublica({ slug, dominio }, req);
  if (!pagina) return null;
  const { row, config } = pagina;
  const servicosVisiveis = Array.isArray(config.servicos_visiveis) ? config.servicos_visiveis : [];
  const nomesMonitoresVisiveis = [...new Set(servicosVisiveis.filter(item => item && item !== 'Histórico de Incidentes'))];
  const [monitorRows] = nomesMonitoresVisiveis.length ? await banco.query(
    `SELECT * FROM monitor WHERE Usuario__Ide = ? AND Status = 0
      AND Nome IN (${nomesMonitoresVisiveis.map(() => '?').join(',')}) ORDER BY Data_Cadastro DESC`,
    [row.Usuario__Ide, ...nomesMonitoresVisiveis]
  ) : [[]];
  const diasHistorico = Math.max(1, Math.min(Number(config.historico_dias) || 30, 90));
  const dataMinimaChecks = new Date();
  dataMinimaChecks.setHours(0, 0, 0, 0);
  dataMinimaChecks.setDate(dataMinimaChecks.getDate() - (diasHistorico - 1));
  const inicioPeriodo = new Date(Math.min(dataMinimaChecks.getTime(), inicioDoMesLocal().getTime()));
  const monitorIds = monitorRows.map(item => item.Ide);
  const [checksPublicosMap, ultimosChecks] = await Promise.all([
    carregarChecksMonitoresPorPeriodo(monitorIds, diasHistorico, inicioPeriodo),
    monitorIds.length ? banco.query(
      `SELECT m.Ide AS monitor_id, c.Status AS status, c.Latencia AS latency_ms, c.Data_Consulta AS checked_at
         FROM monitor m JOIN consulta c ON c.Ide = (
           SELECT ultima.Ide FROM consulta ultima WHERE ultima.Monitor__Ide = m.Ide
           ORDER BY ultima.Data_Consulta DESC, ultima.Ide DESC LIMIT 1
         ) WHERE m.Ide IN (${monitorIds.map(() => '?').join(',')})`, monitorIds
    ).then(([rows]) => rows) : Promise.resolve([])
  ]);
  const ultimosChecksMap = Object.fromEntries(ultimosChecks.map(item => [item.monitor_id, [item]]));
  // Reutiliza os históricos sem executar testes de rede durante a leitura pública.
  const monitoresUsuario = await Promise.all(monitorRows.map(item => montarMonitorComEstado(item, ultimosChecksMap, checksPublicosMap)));

  const monitoresPublicos = monitoresUsuario
    .map((item) => {
      const historicoDias = construirSerieSlaDiaria(
        checksPublicosMap[item.id] || [], diasHistorico, 'no-data'
      );

      return {
        id: item.id,
        name: item.name,
        type: item.type,
        current_status: item.current_status,
        sla_mes_atual: item.sla_mes_atual,
        current_latency: item.current_latency,
        historico_dias: diasHistorico,
        historico: historicoDias.historico,
        historico_diario: historicoDias.serie,
        updated_at: item.updated_at
      };
    });

  const atualizado_em = ultimosChecks.reduce((maisRecente, item) =>
    !maisRecente || new Date(item.checked_at) > new Date(maisRecente) ? item.checked_at : maisRecente, null);

  let incidentesPublicos = [];
  if (servicosVisiveis.includes('Histórico de Incidentes')) {
    const [incRows] = await banco.query(
      `SELECT *
         FROM incidente
        WHERE Usuario__Ide = ?
          AND Visivel = 1
        ORDER BY Data_Inicio DESC, Data_Cadastro DESC
        LIMIT 30`,
      [row.Usuario__Ide]
    );

    incidentesPublicos = incRows.map(normalizarIncidenteRow);
  }

  return {
    pagina: config,
    resumo: calcularResumoPublicoMonitores(monitoresPublicos),
    atualizado_em,
    monitores: monitoresPublicos,
    incidentes: incidentesPublicos
  };
}

function escaparHtmlAtributo(valor = '') {
  return String(valor)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function montarHtmlPaginaPublica(payload, boot = {}) {
  const htmlBase = fs.readFileSync(STATUS_PAGE_HTML_PATH, 'utf8');
  const favicon = payload?.pagina?.logo_url || '/img/zelador-favicon-32.png';
  const titulo = `${payload?.pagina?.nome_pagina || 'Status'} • zelador.me`;
  const bootScript = `<script>window.__STATUS_PAGE_BOOT__ = ${JSON.stringify(boot).replace(/</g, '\\u003c')};</script>`;
  const faviconTag = `<link rel="icon" id="status-favicon" href="${escaparHtmlAtributo(favicon)}"/>`;

  return htmlBase
    .replace('<title>Página Pública • zelador.me</title>', `<title>${escaparHtmlAtributo(titulo)}</title>`)
    .replace('</head>', `  ${faviconTag}\n  ${bootScript}\n</head>`);
}

async function responderPaginaPublicaHtml(req, res, { slug = null, dominio = null }) {
  const payload = await buscarPaginaStatusPublica({ slug, dominio }, req);
  if (!payload) return false;

  const html = montarHtmlPaginaPublica(payload, {
    slug: slug || '',
    dominio: dominio || '',
    favicon: payload?.pagina?.logo_url || ''
  });

  res.type('html').send(html);
  return true;
}

function converterArquivoLogoParaDataUrl(file) {
  if (!file?.buffer || !file?.mimetype) return null;
  return `data:${file.mimetype};base64,${file.buffer.toString('base64')}`;
}

app.get('/v1/status-config', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      'SELECT * FROM pagina WHERE Usuario__Ide = ? LIMIT 1',
      [req.usuarioId]
    );
    if (!rows.length) return res.json({ configuracao: STATUS_CONFIG_PADRAO });
    return res.json({ configuracao: normalizarPaginaStatusRow(rows[0], req) });
  } catch (e) {
    logError('[status-config-get]', e);
    return res.status(500).json({ erro: 'Erro ao buscar configuracao da pagina de status.' });
  }
});

app.post('/v1/status-config/logo', autenticar, limStatusLogoUpload, (req, res) => {
  uploadStatusLogo.single('logo')(req, res, async (erroUpload) => {
    if (erroUpload) {
      const mensagem = erroUpload instanceof multer.MulterError
        ? (erroUpload.code === 'LIMIT_FILE_SIZE'
          ? 'A logo excede o limite de 2MB.'
          : 'Nao foi possivel processar o upload da logo.')
        : erroUpload.message;
      return res.status(400).json({ erro: mensagem });
    }

    if (!req.file) {
      return res.status(400).json({ erro: 'Envie um arquivo de logo.' });
    }

    const logoBase64 = converterArquivoLogoParaDataUrl(req.file);
    if (!logoBase64) {
      return res.status(400).json({ erro: 'Nao foi possivel converter o arquivo enviado.' });
    }

    try {
      const [rows] = await banco.query(
        'SELECT Ide FROM pagina WHERE Usuario__Ide = ? LIMIT 1',
        [req.usuarioId]
      );

      if (rows.length) {
        await banco.query(
          'UPDATE pagina SET Logo = ?, Logo_URL = NULL, DataAlteracao = ? WHERE Usuario__Ide = ?',
          [logoBase64, toMysqlDate(), req.usuarioId]
        );
      } else {
        await banco.query(
          `INSERT INTO pagina (
            Ide, Usuario__Ide, Nome, Descricao, Cor, Logo, Logo_URL, Suporte,
            Historico, Redes_Sociais, Visivel, Tipo_Dominio, URL, Data_Cadastro, DataAlteracao
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            uuid(),
            req.usuarioId,
            STATUS_CONFIG_PADRAO.nome_pagina,
            STATUS_CONFIG_PADRAO.descricao,
            STATUS_CONFIG_PADRAO.cor_marca,
            logoBase64,
            null,
            null,
            STATUS_CONFIG_PADRAO.historico_dias,
            JSON.stringify(STATUS_CONFIG_PADRAO.redes_sociais),
            JSON.stringify(STATUS_CONFIG_PADRAO.servicos_visiveis),
            0,
            null,
            toMysqlDate(),
            toMysqlDate()
          ]
        );
      }

      return res.status(201).json({
        mensagem: 'Logo enviada com sucesso.',
        logo_url: logoBase64
      });
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'A configuracao foi criada simultaneamente. Atualize e tente novamente.' });
      logError('[status-config-logo-upload]', e);
      return res.status(500).json({ erro: 'Erro ao salvar logo da pagina de status.' });
    }
  });
});

app.put('/v1/status-config', autenticar, async (req, res) => {
  const {
    nome_pagina, descricao, cor_marca, logo_url, link_suporte,
    historico_dias, redes_sociais, servicos_visiveis,
    tipo_dominio, slug, dominio_personalizado
  } = req.body;

  if (!nome_pagina?.trim()) return res.status(400).json({ erro: 'Informe o nome da pagina.' });

  const slugNorm = slug
    ? String(slug).trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
    : null;

  const diasHistorico = Math.max(7, Math.min(Number(historico_dias) || 30, 90));

  try {
    const [configAtualRows] = await banco.query(
      'SELECT Ide, Logo, Logo_URL FROM pagina WHERE Usuario__Ide = ? LIMIT 1',
      [req.usuarioId]
    );

    const tipoDominioTexto = String(tipo_dominio || 'subdominio').trim();
    const tipoDominioCodigo = (tipoDominioTexto === 'dominio_personalizado' || tipoDominioTexto === 'personalizado') ? 1 : 0;
    const urlPublica = tipoDominioCodigo === 1
      ? (dominio_personalizado ? String(dominio_personalizado).trim().toLowerCase() : null)
      : slugNorm;

    if (urlPublica) {
      const [urlEmUso] = await banco.query(
        'SELECT Ide FROM pagina WHERE URL = ? AND Usuario__Ide <> ? LIMIT 1',
        [urlPublica, req.usuarioId]
      );
      if (urlEmUso.length) return res.status(409).json({ erro: 'Esta URL publica ja esta em uso por outro usuario.' });
    }

    const existe = configAtualRows;
    const logoNova = logo_url ? String(logo_url).trim() : null;
    if (logoNova && !/^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[a-z0-9+/=\r\n]+$/i.test(logoNova)) {
      try { validarUrlHttp(logoNova); }
      catch (_) { return res.status(400).json({ erro: 'Informe uma URL HTTP/HTTPS ou uma imagem valida para a logo.' }); }
    }
    const logoEhExterna = /^https?:\/\//i.test(logoNova || '');
    const logoBase64Final = logoNova
      ? (logoEhExterna ? null : logoNova)
      : (configAtualRows[0]?.Logo || null);
    const logoUrlFinal = logoNova
      ? (logoEhExterna ? logoNova : null)
      : (configAtualRows[0]?.Logo_URL || null);

    const valores = [
      String(nome_pagina).trim(),
      descricao ? String(descricao).trim() : null,
      String(cor_marca || '#5b6af5').trim(),
      logoBase64Final,
      logoUrlFinal,
      link_suporte ? String(link_suporte).trim() : null,
      diasHistorico,
      JSON.stringify(redes_sociais || {}),
      JSON.stringify(servicos_visiveis || []),
      tipoDominioCodigo,
      urlPublica
    ];

    if (existe.length) {
      await banco.query(
        `UPDATE pagina
            SET Nome = ?, Descricao = ?, Cor = ?, Logo = ?, Logo_URL = ?, Suporte = ?,
                Historico = ?, Redes_Sociais = ?, Visivel = ?,
                Tipo_Dominio = ?, URL = ?, DataAlteracao = ?
          WHERE Usuario__Ide = ?`,
        [...valores, toMysqlDate(), req.usuarioId]
      );
    } else {
      const id = uuid();
      await banco.query(
        `INSERT INTO pagina
           (Ide, Usuario__Ide, Nome, Descricao, Cor, Logo, Logo_URL, Suporte,
            Historico, Redes_Sociais, Visivel, Tipo_Dominio, URL, Data_Cadastro, DataAlteracao)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, req.usuarioId, ...valores, toMysqlDate(), toMysqlDate()]
      );
    }

    const [rows] = await banco.query(
      'SELECT * FROM pagina WHERE Usuario__Ide = ? LIMIT 1',
      [req.usuarioId]
    );
    return res.json({ mensagem: 'Configuracoes salvas com sucesso.', configuracao: normalizarPaginaStatusRow(rows[0], req) });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Endereco publico ou configuracao ja existente. Atualize e tente novamente.' });
    logError('[status-config-put]', e);
    return res.status(500).json({ erro: 'Erro ao salvar configuracao da pagina de status.' });
  }
});

/* ═══════════════════════════════════════════════════════════════════════════
   ENDPOINTS — INCIDENTES
   GET    /v1/incidentes              → listar (filtros: tipo, periodo)
   POST   /v1/incidentes              → criar
   PUT    /v1/incidentes/:id          → editar
   DELETE /v1/incidentes/:id          → excluir
   PATCH  /v1/incidentes/:id/visivel  → alternar visibilidade pública
═══════════════════════════════════════════════════════════════════════════ */

// Histórico público: autoriza o monitor pela configuração pública da página.
app.get('/v1/public/status/monitors/:id/historico', async (req, res) => {
  try {
    const pagina = await buscarConfiguracaoStatusPublica({
      slug: req.query.slug ? String(req.query.slug) : null,
      dominio: req.query.dominio ? String(req.query.dominio) : null
    }, req);
    if (!pagina) return res.status(404).json({ erro: 'Monitor publico nao encontrado.' });
    const [monitores] = await banco.query(
      'SELECT Ide, Nome FROM monitor WHERE Ide = ? AND Usuario__Ide = ? AND Status = 0 LIMIT 1',
      [req.params.id, pagina.row.Usuario__Ide]
    );
    if (!monitores.length || !Array.isArray(pagina.config.servicos_visiveis) || !pagina.config.servicos_visiveis.includes(monitores[0]?.Nome)) {
      return res.status(404).json({ erro: 'Monitor publico nao encontrado.' });
    }
    const monitor = { id: monitores[0].Ide };
    if (req.query.periodo === 'mes') return res.json(await carregarHistoricoMesMonitor(monitor.id));
    const serie = construirSerieSlaDiaria([], pagina.config.historico_dias, 'no-data').serie;
    const data = String(req.query.data || serie[serie.length - 1]?.date || '');
    if (!serie.some((item) => item.date === data)) {
      return res.status(400).json({ erro: 'Dia fora do historico publico disponivel.' });
    }
    const inicio = new Date(`${data}T00:00:00`);
    const fim = new Date(inicio);
    fim.setDate(fim.getDate() + 1);
    const [rows] = await banco.query(
      `SELECT Status AS status, Latencia AS latency, Data_Consulta AS checked_at
         FROM consulta
        WHERE Monitor__Ide = ? AND Data_Consulta >= ? AND Data_Consulta < ?
        ORDER BY Data_Consulta ASC, Ide ASC`,
      [monitor.id, toMysqlDate(inicio), toMysqlDate(fim)]
    );
    return res.json({ dia_selecionado: data, historico_do_dia: rows });
  } catch (e) {
    logError('[public-monitor-history]', e);
    return res.status(500).json({ erro: 'Erro ao carregar historico publico.' });
  }
});

app.get('/v1/public/status/logo/:id', async (req, res) => {
  try {
    const [rows] = await banco.query(
      "SELECT Logo FROM pagina WHERE Ide = ? AND URL IS NOT NULL AND URL <> '' LIMIT 1", [req.params.id]
    );
    const logo = rows[0]?.Logo || '';
    const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\r\n]+)$/i.exec(logo);
    if (!match) return res.sendStatus(404);
    const versao = crypto.createHash('md5').update(logo).digest('hex');
    res.set('Cache-Control', req.query.v === versao ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate');
    res.set('ETag', `"${versao}"`);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
    return res.type(match[1]).send(Buffer.from(match[2], 'base64'));
  } catch (e) {
    logError('[public-logo]', e);
    return res.sendStatus(500);
  }
});

app.get('/v1/public/status', async (req, res) => {
  try {
    const slug = req.query.slug ? String(req.query.slug).trim() : null;
    const dominio = req.query.dominio ? String(req.query.dominio).trim() : null;
    const payload = await buscarPaginaStatusPublica({ slug, dominio }, req);
    if (!payload) return res.status(404).json({ erro: 'P?gina p?blica n?o encontrada.' });
    return res.json(payload);
  } catch (e) {
    logError('[public-status]', e);
    return res.status(500).json({ erro: 'Erro ao carregar a p?gina p?blica.' });
  }
});

function normalizarIncidenteRow(row) {
  return {
    id: row.Ide ?? row.id,
    titulo: row.Titulo ?? row.titulo,
    monitor: row.monitor ?? row.MonitorNome ?? row.monitor_nome ?? null,
    monitor_id: (row.Monitor__Ide ?? row.monitor_id) || null,
    severidade: nivelIncidenteParaTexto(row.Nivel ?? row.severidade),
    tipo: tipoIncidenteParaTexto(row.Tipo ?? row.tipo),
    descricao: (row.Descricao ?? row.descricao) || '',
    visivel: !!(row.Visivel ?? row.visivel),
    auto_generated: Number(row.Status ?? row.auto_generated ?? 0) === 1,
    inicio: row.Data_Inicio ?? row.inicio,
    resolved_at: (row.Data_Concluido ?? row.resolved_at) || null,
    duracao: row.Duracao ?? row.duracao ?? null,
    created_at: row.Data_Cadastro ?? row.created_at,
    updated_at: row.DataAlteracao ?? row.updated_at
  };
}

const TIPOS_INCIDENTE = ['ativo', 'resolvido', 'manutencao'];
const SEVERIDADES_INCIDENTE = ['critico', 'alto', 'medio'];

app.get('/v1/incidentes', autenticar, async (req, res) => {
  const { tipo, periodo } = req.query;

  let sql = `SELECT i.*, m.Nome AS MonitorNome
               FROM incidente i
               LEFT JOIN monitor m ON m.Ide = i.Monitor__Ide
              WHERE i.Usuario__Ide = ?`;
  const args = [req.usuarioId];

  if (tipo && TIPOS_INCIDENTE.includes(tipo)) {
    sql += ' AND i.Tipo = ?';
    args.push(textoTipoIncidenteParaCodigo(tipo));
  }

  if (periodo && ['7d', '30d', '90d'].includes(periodo)) {
    sql += ' AND i.Data_Inicio >= DATE_SUB(NOW(), INTERVAL ? DAY)';
    args.push(parseInt(periodo, 10));
  }

  sql += ' ORDER BY i.Data_Inicio DESC';

  try {
    const [rows] = await banco.query(sql, args);
    return res.json({ incidentes: rows.map(normalizarIncidenteRow) });
  } catch (e) {
    logError('[incidentes-list]', e);
    return res.status(500).json({ erro: 'Erro ao listar incidentes.' });
  }
});

app.post('/v1/incidentes', autenticar, async (req, res) => {
  const { titulo, monitor_id, monitor, severidade, tipo, descricao, visivel, duracao } = req.body;
  const monitorInformado = monitor_id || monitor;

  if (!titulo?.trim()) return res.status(400).json({ erro: 'Informe o titulo do incidente.' });
  if (!String(monitorInformado || '').trim()) return res.status(400).json({ erro: 'Selecione o monitor afetado.' });
  if (!TIPOS_INCIDENTE.includes(tipo)) return res.status(400).json({ erro: 'Tipo de incidente invalido.' });
  if (!SEVERIDADES_INCIDENTE.includes(severidade)) return res.status(400).json({ erro: 'Severidade invalida.' });

  try {
    const monitorRow = await resolverMonitorIncidente(req.usuarioId, monitorInformado);
    if (!monitorRow) return res.status(400).json({ erro: 'Monitor afetado invalido.' });

    const id = uuid();
    await banco.query(
      `INSERT INTO incidente (Ide, Usuario__Ide, Titulo, Monitor__Ide, Nivel, Tipo, Descricao, Visivel, Status, Data_Inicio, Data_Concluido, Duracao, Data_Cadastro, DataAlteracao)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, ?)`,
      [
        id,
        req.usuarioId,
        String(titulo).trim(),
        monitorRow.Ide,
        textoSeveridadeIncidenteParaCodigo(severidade),
        textoTipoIncidenteParaCodigo(tipo),
        descricao ? String(descricao).trim() : null,
        visivel !== false ? 1 : 0,
        toMysqlDate(),
        duracao ? Number(duracao) : null,
        toMysqlDate(),
        toMysqlDate()
      ]
    );
    const [rows] = await banco.query(
      `SELECT i.*, m.Nome AS MonitorNome
         FROM incidente i
         LEFT JOIN monitor m ON m.Ide = i.Monitor__Ide
        WHERE i.Ide = ? LIMIT 1`,
      [id]
    );
    const incidente = normalizarIncidenteRow(rows[0]);

    await dispararWebhooksEvento(
      req.usuarioId,
      'incident.created',
      payloadEventoIncidente(incidente, { origem: 'manual' })
    );

    return res.status(201).json({ mensagem: 'Incidente criado com sucesso.', incidente });
  } catch (e) {
    logError('[incidentes-create]', e);
    return res.status(500).json({ erro: 'Erro ao criar incidente.' });
  }
});

app.put('/v1/incidentes/:id', autenticar, async (req, res) => {
  const { titulo, monitor_id, monitor, severidade, tipo, descricao, visivel, duracao } = req.body;
  const monitorInformado = monitor_id || monitor;

  if (!titulo?.trim()) return res.status(400).json({ erro: 'Informe o titulo do incidente.' });
  if (!String(monitorInformado || '').trim()) return res.status(400).json({ erro: 'Selecione o monitor afetado.' });
  if (!TIPOS_INCIDENTE.includes(tipo)) return res.status(400).json({ erro: 'Tipo de incidente invalido.' });
  if (!SEVERIDADES_INCIDENTE.includes(severidade)) return res.status(400).json({ erro: 'Severidade invalida.' });

  try {
    const [existe] = await banco.query(
      'SELECT Ide, Tipo FROM incidente WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!existe.length) return res.status(404).json({ erro: 'Incidente nao encontrado.' });

    const monitorRow = await resolverMonitorIncidente(req.usuarioId, monitorInformado);
    if (!monitorRow) return res.status(400).json({ erro: 'Monitor afetado invalido.' });

    await banco.query(
      `UPDATE incidente
          SET Titulo = ?, Monitor__Ide = ?, Nivel = ?, Tipo = ?,
              Descricao = ?, Visivel = ?, Duracao = ?, DataAlteracao = ?,
              Data_Concluido = CASE WHEN ? = 1 THEN COALESCE(Data_Concluido, ?) ELSE NULL END
        WHERE Ide = ? AND Usuario__Ide = ?`,
      [
        String(titulo).trim(),
        monitorRow.Ide,
        textoSeveridadeIncidenteParaCodigo(severidade),
        textoTipoIncidenteParaCodigo(tipo),
        descricao ? String(descricao).trim() : null,
        visivel !== false ? 1 : 0,
        duracao ? Number(duracao) : null,
        toMysqlDate(),
        textoTipoIncidenteParaCodigo(tipo),
        toMysqlDate(),
        req.params.id,
        req.usuarioId
      ]
    );
    const [rows] = await banco.query(
      `SELECT i.*, m.Nome AS MonitorNome
         FROM incidente i
         LEFT JOIN monitor m ON m.Ide = i.Monitor__Ide
        WHERE i.Ide = ? LIMIT 1`,
      [req.params.id]
    );
    const incidente = normalizarIncidenteRow(rows[0]);

    if (Number(existe[0].Tipo) !== 1 && incidente.tipo === 'resolvido') {
      await dispararWebhooksEvento(
        req.usuarioId,
        'incident.resolved',
        payloadEventoIncidente(incidente, { origem: 'manual' })
      );
    } else if (Number(existe[0].Tipo) === 1 && incidente.tipo !== 'resolvido') {
      await dispararWebhooksEvento(
        req.usuarioId,
        'incident.created',
        payloadEventoIncidente(incidente, { origem: 'manual_reaberto' })
      );
    }

    return res.json({ mensagem: 'Incidente atualizado com sucesso.', incidente });
  } catch (e) {
    logError('[incidentes-update]', e);
    return res.status(500).json({ erro: 'Erro ao atualizar incidente.' });
  }
});

app.delete('/v1/incidentes/:id', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      'SELECT Titulo AS titulo FROM incidente WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Incidente nao encontrado.' });

    await banco.query('DELETE FROM incidente WHERE Ide = ? AND Usuario__Ide = ?', [req.params.id, req.usuarioId]);
    return res.json({ mensagem: 'Incidente removido com sucesso.', titulo: rows[0].titulo });
  } catch (e) {
    logError('[incidentes-delete]', e);
    return res.status(500).json({ erro: 'Erro ao remover incidente.' });
  }
});

app.patch('/v1/incidentes/:id/visivel', autenticar, async (req, res) => {
  try {
    const [rows] = await banco.query(
      'SELECT Ide, Visivel FROM incidente WHERE Ide = ? AND Usuario__Ide = ? LIMIT 1',
      [req.params.id, req.usuarioId]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Incidente nao encontrado.' });

    const novoValor = rows[0].Visivel ? 0 : 1;
    await banco.query(
      'UPDATE incidente SET Visivel = ?, DataAlteracao = ? WHERE Ide = ? AND Usuario__Ide = ?',
      [novoValor, toMysqlDate(), req.params.id, req.usuarioId]
    );
    return res.json({
      mensagem: novoValor ? 'Incidente visivel ao publico.' : 'Incidente ocultado do publico.',
      visivel: !!novoValor
    });
  } catch (e) {
    logError('[incidentes-visivel]', e);
    return res.status(500).json({ erro: 'Erro ao alterar visibilidade do incidente.' });
  }
});

/* ─────────────────────────────────────────────────────────────────────────── */

app.get('/', async (req, res, next) => {
  try {
    const host = String(req.hostname || '').trim().toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1') return next();

    const respondeu = await responderPaginaPublicaHtml(req, res, { dominio: host });
    if (respondeu) return;
    return next();
  } catch (e) {
    logError('[public-domain-root]', e);
    return next();
  }
});

app.get('/:slug', async (req, res, next) => {
  try {
    const slug = String(req.params.slug || '').trim();
    if (!slug || slug.includes('.')) return next();

    const reservado = new Set([
      'v1',
      'uploads',
      'css',
      'js',
      'telas',
      'auth',
      'index',
      'redefinir',
      'status-page'
    ]);

    if (reservado.has(slug.toLowerCase())) return next();

    const respondeuPorSlug = await responderPaginaPublicaHtml(req, res, { slug });
    if (respondeuPorSlug) return;

    const host = String(req.hostname || '').trim().toLowerCase();
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      const respondeuPorDominio = await responderPaginaPublicaHtml(req, res, { dominio: host });
      if (respondeuPorDominio) return;
    }

    return next();
  } catch (e) {
    logError('[public-slug-route]', e);
    return next();
  }
});

app.use(express.static(FRONTEND_DIR));

app.use((erro, req, res, next) => {
  if (erro?.type === 'entity.too.large') {
    return res.status(413).json({ erro: 'O conteúdo enviado é muito grande. Reduza o tamanho da imagem/logo.' });
  }
  if (erro?.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Registro duplicado ou endereco ja em uso.' });
  if (erro?.type === 'entity.parse.failed') return res.status(400).json({ erro: 'JSON invalido.' });
  if (res.headersSent) return next(erro);
  logError('[request-error]', erro);
  return res.status(erro.status === 400 ? 400 : 500).json({ erro: erro.status === 400 ? erro.message : 'Erro interno.' });
});

app.use((_, res) => res.status(404).json({ erro: 'Rota nao encontrada.' }));

async function iniciarServidor() {
  try {
    await banco.aguardarConexao();
    await migrarBanco(banco);
    if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET obrigatorio.');
    setInterval(() => {
      executarRotinaMonitores().catch((erro) => {
        logError('[monitors-routine-interval]', erro);
      });
    }, 60 * 1000);
    const server = app.listen(PORT, () => {
      logInfo(`[server] Porta ${PORT}`);
      executarRotinaMonitores().catch(error => logError('[monitors-routine-start]', error));
    });
    return server;
  } catch (e) {
    logError('[server-init]', e);
    process.exit(1);
  }
}

if (require.main === module) iniciarServidor();
module.exports = { app, iniciarServidor, avaliarMonitorCronParaRegistro, payloadMonitorPorRow, executarTesteMonitor, montarHtmlPaginaPublica, mapComConcorrencia, autenticar, assinarJWT };

