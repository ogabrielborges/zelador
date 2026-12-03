'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { resolverDestino, validarUrlHttp, safeFetch } = require('../network-policy');
const { loadServer } = require('./helpers');

test('bloqueia protocolos invalidos, metadados, IPs privados e IPv4 mapeado sem permissao', async () => {
  assert.throws(() => validarUrlHttp('ftp://example.com'));
  assert.throws(() => validarUrlHttp('http://user:pass@example.com'));
  for (const host of ['127.0.0.1', '192.168.29.1', '169.254.169.254', '::1', '::ffff:127.0.0.1']) {
    await assert.rejects(resolverDestino(host, { allowedPrivateHosts: [] }), /restrito/);
  }
  await assert.rejects(resolverDestino('169.254.169.254', { allowedPrivateHosts: ['169.254.169.254'] }), /restrito/);
  assert.equal((await resolverDestino('192.168.29.1', { allowedPrivateHosts: ['192.168.29.1'] })).address, '192.168.29.1');
  await assert.rejects(resolverDestino('mixed.test', {
    allowedPrivateHosts: [], lookup: async () => [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }]
  }), /restrito/);
});

test('prazo cobre corpo lento, resposta tem limite, redirecionamentos sao revalidados e DNS fica fixo', async t => {
  const listener = http.createServer((req, res) => {
    if (req.url === '/slow') { res.writeHead(200); res.write('start'); return; }
    if (req.url === '/redirect') { res.writeHead(302, { Location: 'http://169.254.169.254/' }); return res.end(); }
    if (req.url === '/large') return res.end('x'.repeat(200000));
    res.end('OK');
  }).listen(0, '127.0.0.1');
  await once(listener, 'listening');
  t.after(() => { listener.closeAllConnections(); return new Promise(resolve => listener.close(resolve)); });
  const base = `http://127.0.0.1:${listener.address().port}`;
  const options = { allowedPrivateHosts: ['127.0.0.1'], timeout: 100 };
  await assert.rejects(safeFetch(base + '/slow', options));
  const large = await safeFetch(base + '/large', { ...options, maxBytes: 1000 });
  assert.equal((await large.text()).length, 1000);
  await assert.rejects(safeFetch(base + '/redirect', { ...options, redirect: 'follow' }), /restrito/);
  let resolutions = 0;
  const pinned = await safeFetch(`http://pinned.test:${listener.address().port}/`, {
    ...options, allowedPrivateHosts: ['pinned.test'], lookup: async () => {
      resolutions++; return [{ address: resolutions === 1 ? '127.0.0.1' : '169.254.169.254', family: 4 }];
    }
  });
  assert.equal(await pinned.text(), 'OK'); assert.equal(resolutions, 1);
});

test('ping manual e executor enviam Basic, Bearer e Digest, com prazo no Digest', async t => {
  const seen = [];
  let hang = false;
  const listener = http.createServer((req, res) => {
    seen.push(req.headers.authorization || '');
    if (hang) { res.writeHead(200); res.write('start'); return; }
    if (req.url === '/digest' && !req.headers.authorization?.startsWith('Digest ')) {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="test", nonce="abcdef", qop="auth", algorithm=MD5' });
    }
    res.end('OK');
  }).listen(0, '127.0.0.1');
  await once(listener, 'listening');
  t.after(() => { listener.closeAllConnections(); return new Promise(resolve => listener.close(resolve)); });
  process.env.NETWORK_ALLOWED_PRIVATE_HOSTS = '127.0.0.1';
  const server = loadServer({});
  for (const kind of ['BASIC', 'BEARER', 'DIGEST']) {
    const row = { Nome: 'test', Tipo_Monitor: 'HTTP', URL: `http://127.0.0.1:${listener.address().port}/${kind === 'DIGEST' ? 'digest' : ''}`,
      Metodo_HTTP: 'GET', Timeout: 500, Tipo_Autenticacao: kind, Configuracao_Autenticacao: JSON.stringify({ token: 'test', user: 'test', pass: 'test' }), Codigo_Aceitos: '[200]' };
    assert.equal((await server.executarTesteMonitor(server.payloadMonitorPorRow(row))).status, 'up');
    assert.ok(seen.at(-1).startsWith(kind === 'BASIC' ? 'Basic ' : kind === 'BEARER' ? 'Bearer ' : 'Digest '));
  }
  hang = true;
  const result = await server.executarTesteMonitor({ type: 'HTTP', url: `http://127.0.0.1:${listener.address().port}/`, metodo: 'GET', timeout: 50, statusCodes: [200], authTipo: 'DIGEST', authConfig: { user: 'test', pass: 'test' } });
  assert.equal(result.status, 'down');
});

test('Digest respeita a configuracao TLS para certificado local autoassinado', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zelador-tls-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', directory + '/key.pem', '-out', directory + '/cert.pem', '-subj', '/CN=localhost', '-days', '1'], { stdio: 'ignore' });
  const listener = https.createServer({ key: fs.readFileSync(directory + '/key.pem'), cert: fs.readFileSync(directory + '/cert.pem') }, (_, res) => res.end('OK')).listen(0, '127.0.0.1');
  await once(listener, 'listening');
  t.after(() => { listener.closeAllConnections(); return new Promise(resolve => listener.close(resolve)); });
  process.env.NETWORK_ALLOWED_PRIVATE_HOSTS = '127.0.0.1';
  const server = loadServer({});
  const payload = { type: 'HTTP', url: `https://127.0.0.1:${listener.address().port}/`, metodo: 'GET', timeout: 1000, statusCodes: [200], authTipo: 'DIGEST', authConfig: { user: 'test', pass: 'test' } };
  assert.equal((await server.executarTesteMonitor({ ...payload, sslCheck: true })).status, 'down');
  assert.equal((await server.executarTesteMonitor({ ...payload, sslCheck: false })).status, 'up');
});
