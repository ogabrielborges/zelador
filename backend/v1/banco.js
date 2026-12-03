'use strict';
const mysql = require('mysql2/promise');
const { logInfo, logWarn, logError } = require('./logger');

const RETRYABLE_CODES = new Set([
  'ECONNRESET',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
  'ETIMEDOUT',
  'EPIPE'
]);

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  charset: 'utf8mb4',
  timezone: '+00:00',
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
  maxIdle: 10,
  idleTimeout: 60000
});

function erroEhRecuperavel(erro) {
  return !!erro && RETRYABLE_CODES.has(String(erro.code || '').trim());
}

async function executarComRetry(operacao, contexto = 'query') {
  try {
    return await operacao();
  } catch (erro) {
    if (!erroEhRecuperavel(erro)) {
      throw erro;
    }

    logWarn(`[banco] ${contexto} falhou com ${erro.code}. Tentando novamente...`);
    return operacao();
  }
}

const banco = {
  query(sql, values) {
    return /^\s*(SELECT|SHOW|EXPLAIN|DESCRIBE)\b/i.test(typeof sql === 'string' ? sql : '')
      ? executarComRetry(() => pool.query(sql, values), 'query') : pool.query(sql, values);
  },

  execute(sql, values) {
    return /^\s*(SELECT|SHOW|EXPLAIN|DESCRIBE)\b/i.test(typeof sql === 'string' ? sql : '')
      ? executarComRetry(() => pool.execute(sql, values), 'execute') : pool.execute(sql, values);
  },

  async getConnection() {
    return executarComRetry(() => pool.getConnection(), 'getConnection');
  },

  async aguardarConexao(tentativas = 30, intervaloMs = 2000) {
    for (let i = 1; i <= tentativas; i += 1) {
      try {
        const c = await pool.getConnection();
        logInfo('[banco] Conectado.');
        c.release();
        return;
      } catch (e) {
        logWarn(`[banco] Tentativa ${i}/${tentativas} falhou: ${e.message}`);
        if (i === tentativas) {
          logError('[banco] Falha definitiva ao conectar:', e.message);
          throw e;
        }
        await new Promise((r) => setTimeout(r, intervaloMs));
      }
    }
  },

  async end() {
    return pool.end();
  }
};

module.exports = banco;
