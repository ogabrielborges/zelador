'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { migrarBanco } = require('../migrations');
const { loadServer } = require('./helpers');
const { once } = require('node:events');
const bcrypt = require('bcrypt');
const crypto = require('node:crypto');

test('retry nao repete escritas apos falha de transporte, mas recupera leituras', async () => {
  let calls = 0;
  const error = Object.assign(new Error('lost after commit'), { code: 'ECONNRESET' });
  const pool = { query: async () => { calls++; throw error; }, execute: async () => { calls++; throw error; },
    getConnection: async () => ({ release() {} }) };
  const filename = path.join(__dirname, '..', 'banco.js');
  const instance = new Module(filename, module); instance.filename = filename;
  instance.require = name => name === 'mysql2/promise' ? { createPool: () => pool } : { logInfo() {}, logWarn() {}, logError() {} };
  instance._compile(fs.readFileSync(filename, 'utf8'), filename);
  for (const method of ['query', 'execute']) {
    calls = 0; await assert.rejects(instance.exports[method]('INSERT INTO consulta VALUES (?)', [1])); assert.equal(calls, 1);
    calls = 0; await assert.rejects(instance.exports[method]('UPDATE usuario SET Nome = ?', ['test'])); assert.equal(calls, 1);
    calls = 0; await assert.rejects(instance.exports[method]('SELECT 1')); assert.equal(calls, 2);
  }
});

test('migracao MariaDB idempotente impede duplicatas concorrentes e preserva dados', { skip: !process.env.TEST_DB_HOST }, async t => {
  const root = await mysql.createConnection({ host: process.env.TEST_DB_HOST, user: 'root', password: '' });
  const database = 'zelador_isolated_' + Date.now();
  await root.query('CREATE DATABASE ??', [database]);
  const pool = mysql.createPool({ host: process.env.TEST_DB_HOST, user: 'root', password: '', database, connectionLimit: 5 });
  t.after(async () => { await pool.end(); await root.query('DROP DATABASE ??', [database]); await root.end(); });
  for (const sql of [
    'CREATE TABLE usuario (Ide VARCHAR(36) PRIMARY KEY)',
    'CREATE TABLE pagina (Ide VARCHAR(36) PRIMARY KEY, Usuario__Ide VARCHAR(36) NOT NULL, URL VARCHAR(255))',
    'CREATE TABLE monitor (Ide VARCHAR(36) PRIMARY KEY, CronToken VARCHAR(255))',
    'CREATE TABLE reset_senha (Ide VARCHAR(36) PRIMARY KEY, Email VARCHAR(255) NOT NULL)',
    'CREATE TABLE consulta (Ide INT PRIMARY KEY, Monitor__Ide VARCHAR(36), Data_Consulta DATETIME)'
  ]) await pool.query(sql);
  await pool.query("INSERT INTO usuario VALUES ('existing')");
  await migrarBanco(pool); await migrarBanco(pool);
  const [[existing]] = await pool.query("SELECT Sessao_Versao FROM usuario WHERE Ide='existing'");
  assert.equal(existing.Sessao_Versao, 0);
  const results = await Promise.allSettled([
    pool.query("INSERT INTO pagina VALUES ('a', 'one', 'same')"),
    pool.query("INSERT INTO pagina VALUES ('b', 'two', 'same')")
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'ER_DUP_ENTRY');
  const [[page]] = await pool.query('SELECT Usuario__Ide FROM pagina LIMIT 1');
  await assert.rejects(pool.query("INSERT INTO pagina VALUES ('c', ?, 'different')", [page.Usuario__Ide]), { code: 'ER_DUP_ENTRY' });
  await pool.query("INSERT INTO monitor VALUES ('m1', NULL),('m2', NULL),('m3', 'token')");
  await assert.rejects(pool.query("INSERT INTO monitor VALUES ('m4','token')"), { code: 'ER_DUP_ENTRY' });
  const [indexes] = await pool.query("SHOW INDEX FROM consulta WHERE Key_name='idx_consulta_monitor_data_ide'");
  assert.equal(indexes.length, 3);

  // Fluxo real em banco descartavel: duas tentativas simultaneas usam o mesmo token.
  await pool.query('ALTER TABLE usuario ADD Email VARCHAR(255), ADD Senha VARCHAR(255), ADD Status TINYINT DEFAULT 0, ADD VerificadoEmail TINYINT DEFAULT 1');
  await pool.query('ALTER TABLE reset_senha ADD Token_Hash VARCHAR(255), ADD Data_Expiracao DATETIME');
  const hash = await bcrypt.hash('Before123!', 4);
  await pool.query("INSERT INTO usuario (Ide,Email,Senha) VALUES ('password-user','test@example.invalid',?)", [hash]);
  const tokenHash = crypto.createHash('sha256').update('isolated-reset-token').digest('hex');
  await pool.query("INSERT INTO reset_senha VALUES ('reset','test@example.invalid',?, DATE_ADD(NOW(), INTERVAL 30 MINUTE))", [tokenHash]);
  process.env.JWT_SECRET = 'isolated-database-test';
  const server = loadServer(pool);
  const listener = server.app.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  t.after(() => { listener.closeAllConnections(); return new Promise(resolve => listener.close(resolve)); });
  const base = `http://127.0.0.1:${listener.address().port}`;
  const responses = await Promise.all([1, 2].map(() => fetch(base + '/v1/api/auth/reset-password', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uid: 'password-user', token: 'isolated-reset-token', novaSenha: 'After123!' })
  })));
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 400]);
  const [[user]] = await pool.query("SELECT Senha,Sessao_Versao FROM usuario WHERE Ide='password-user'");
  assert.equal(user.Sessao_Versao, 1);
  assert.equal(await bcrypt.compare('After123!', user.Senha), true);
  const [[remaining]] = await pool.query('SELECT COUNT(*) AS count FROM reset_senha');
  assert.equal(remaining.count, 0);
  const revoked = await fetch(base + '/v1/webhooks', { headers: { Authorization: 'Bearer ' + server.assinarJWT('password-user', 0) } });
  assert.equal(revoked.status, 401);
});
