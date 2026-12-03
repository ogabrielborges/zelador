'use strict';

const dns = require('node:dns').promises;
const http = require('node:http');
const https = require('node:https');
const ipaddr = require('ipaddr.js');

function hostname(value) {
  return String(value).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

function validarUrlHttp(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use uma URL HTTP ou HTTPS sem credenciais na URL.');
  }
  return url;
}

function faixaEndereco(address) {
  let ip = ipaddr.parse(address);
  if (ip.kind() === 'ipv6' && ip.isIPv4MappedAddress()) ip = ip.toIPv4Address();
  return ip.range();
}

async function resolverDestino(host, { allowedPrivateHosts, lookup = dns.lookup } = {}) {
  const normalized = hostname(host);
  const allowed = (allowedPrivateHosts || String(process.env.NETWORK_ALLOWED_PRIVATE_HOSTS || '').split(','))
    .map(hostname).includes(normalized);
  const addresses = ipaddr.isValid(normalized)
    ? [{ address: normalized, family: ipaddr.parse(normalized).kind() === 'ipv6' ? 6 : 4 }]
    : await lookup(normalized, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(item => {
    const range = faixaEndereco(item.address);
    // Metadados, multicast e endereços indefinidos nunca são destinos de monitoramento.
    if (['linkLocal', 'multicast', 'unspecified', 'broadcast'].includes(range)) return true;
    return range !== 'unicast' && !allowed;
  })) {
    const error = new Error('Destino de rede restrito. Solicite a liberacao do host ao administrador.');
    error.status = 400;
    throw error;
  }
  return addresses[0];
}

function aguardarComSignal(promise, signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason || new Error('Timeout de rede.'));
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function requestOnce(value, options) {
  const url = validarUrlHttp(value);
  const target = await aguardarComSignal(resolverDestino(url.hostname, options), options.signal);
  if (options.signal.aborted) throw options.signal.reason;
  return new Promise((resolve, reject) => {
    let settled = false;
    const request = (url.protocol === 'https:' ? https : http).request(url, {
      method: options.method || 'GET',
      headers: options.headers,
      signal: options.signal,
      rejectUnauthorized: options.sslCheck !== false,
      // Fixa o IP já validado; uma segunda resolução DNS não pode mudar o destino.
      lookup: (_, lookupOptions, callback) => lookupOptions.all
        ? callback(null, [target]) : callback(null, target.address, target.family)
    }, response => {
      const chunks = [];
      let bytes = 0;
      const limit = options.maxBytes ?? 65536;
      const finish = () => {
        if (settled) return;
        settled = true;
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          status: response.statusCode, statusCode: response.statusCode,
          ok: response.statusCode >= 200 && response.statusCode < 300,
          headers: { get: name => response.headers[name.toLowerCase()] || null },
          text: async () => text
        });
      };
      response.on('data', chunk => {
        const remaining = Math.max(0, limit - bytes);
        if (remaining) chunks.push(chunk.subarray(0, remaining));
        bytes += chunk.length;
        if (bytes >= limit) { finish(); response.destroy(); }
      });
      response.on('end', finish);
      response.on('error', error => { if (!settled) reject(error); });
      response.on('aborted', () => { if (!settled) reject(new Error('Resposta de rede interrompida.')); });
    });
    request.on('error', error => { if (!settled) reject(error); });
    if (options.body != null) request.write(options.body);
    request.end();
  });
}

async function safeFetch(value, options = {}) {
  const deadline = AbortSignal.timeout(Math.max(1, Number(options.timeout) || 15000));
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  let url = validarUrlHttp(value);
  let config = { ...options, signal, headers: { ...options.headers } };
  for (let redirects = 0; ; redirects += 1) {
    const response = await requestOnce(url, config);
    const location = response.headers.get('location');
    if (options.redirect !== 'follow' || ![301, 302, 303, 307, 308].includes(response.status) || !location) return response;
    if (redirects >= 3) throw new Error('Limite de redirecionamentos excedido.');
    const next = validarUrlHttp(new URL(location, url));
    if (next.origin !== url.origin) {
      for (const key of Object.keys(config.headers)) {
        if (['authorization', 'cookie', 'host', 'proxy-authorization'].includes(key.toLowerCase())) delete config.headers[key];
      }
    }
    if (response.status === 303 || ([301, 302].includes(response.status) && config.method === 'POST')) {
      config = { ...config, method: 'GET', body: undefined };
      for (const key of Object.keys(config.headers)) if (key.toLowerCase().startsWith('content-')) delete config.headers[key];
    }
    url = next;
  }
}

module.exports = { validarUrlHttp, resolverDestino, safeFetch, faixaEndereco };
