'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const bcrypt = require('bcrypt');
const { loadServer } = require('./helpers');
process.env.JWT_SECRET = 'isolated-test-secret';

test('CRON continua online entre avaliacoes ate expirar a tolerancia', async () => {
  let checked = new Date(Date.now() - 60000);
  const server = loadServer({ query: async sql => {
    assert.match(sql, /Descricao = 'Heartbeat recebido\.'/);
    assert.match(sql, /LIMIT 1/);
    return [[{ checked_at: checked }]];
  } });
  const monitor = { Ide: 'test', TimeoutCron: 5 };
  assert.equal((await server.avaliarMonitorCronParaRegistro(monitor)).status, 'up');
  assert.equal((await server.avaliarMonitorCronParaRegistro(monitor)).status, 'up');
  checked = new Date(Date.now() - 301000);
  assert.equal((await server.avaliarMonitorCronParaRegistro(monitor)).status, 'down');
});

test('CRON sem heartbeat fica offline', async () => {
  const server = loadServer({ query: async () => [[]] });
  assert.equal((await server.avaliarMonitorCronParaRegistro({ Ide: 'test' })).status, 'down');
});

test('serializacao do boot impede fechar script e preserva o valor JSON', () => {
  const server = loadServer({});
  const value = '</script><script>alert(1)</script>';
  const html = server.montarHtmlPaginaPublica({ pagina: {} }, { favicon: value });
  assert.ok(!html.includes(value));
  const serialized = html.match(/window\.__STATUS_PAGE_BOOT__ = (.*);<\/script>/)[1];
  assert.equal(JSON.parse(serialized).favicon, value);
});

test('concorrencia limitada permite progresso de outros monitores', async () => {
  const server = loadServer({});
  let active = 0, max = 0;
  const finished = [];
  await server.mapComConcorrencia([70, 5, 5, 5], 2, async (delay, index) => {
    max = Math.max(max, ++active);
    await new Promise(resolve => setTimeout(resolve, delay));
    active--; finished.push(index);
  });
  assert.equal(max, 2);
  assert.notEqual(finished[0], 0);
});

test('API valida tipos, rejeita sessoes antigas/bloqueadas e renova a sessao ao trocar senha', async t => {
  let version = 0, active = true, verified = true, dbFailure = false;
  let password = await bcrypt.hash('Original123!', 4);
  const server = loadServer({ query: async (sql, args) => {
    if (dbFailure) throw new Error('Isolated database failure');
    if (sql.startsWith('SELECT Sessao_Versao')) return [active ? [{ Sessao_Versao: version, VerificadoEmail: verified ? 1 : 0 }] : []];
    if (sql.startsWith('SELECT Senha,')) return [[{ Senha: password, Sessao_Versao: version }]];
    if (sql.startsWith('UPDATE usuario SET Senha')) { password = args[0]; version++; return [{ affectedRows: 1 }]; }
    if (sql.includes('FROM webhooks')) return [[]];
    throw new Error('Unexpected SQL in isolated test');
  } });
  const listener = server.app.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  t.after(() => { listener.closeAllConnections(); return new Promise(resolve => listener.close(resolve)); });
  const base = `http://127.0.0.1:${listener.address().port}`;
  for (const [route, body] of [
    ['/v1/api/auth/login', { email: 123, senha: 'x' }],
    ['/v1/api/auth/register', { nome_completo: {}, email: 'a@b.c' }],
    ['/v1/api/auth/login', { email: 'a@b.c', senha: [] }]
  ]) {
    const response = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 400); await response.text();
  }
  const old = server.assinarJWT('user', version);
  const request = token => fetch(base + '/v1/webhooks', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await request(old)).status, 200);
  const changed = await fetch(base + '/v1/api/auth/change-password', {
    method: 'PUT', headers: { Authorization: `Bearer ${old}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ senhaAtual: 'Original123!', novaSenha: 'Changed123!' })
  });
  assert.equal(changed.status, 200);
  const { token } = await changed.json();
  assert.equal((await request(old)).status, 401);
  assert.equal((await request(token)).status, 200);
  verified = false; assert.equal((await request(token)).status, 401);
  verified = true; active = false; assert.equal((await request(token)).status, 401);
  dbFailure = true; assert.equal((await request(token)).status, 500);
  assert.equal((await fetch(base + '/health')).status, 200);
});
