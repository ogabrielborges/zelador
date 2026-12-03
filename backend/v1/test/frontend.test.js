'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const frontend = path.join(__dirname, '..', '..', '..', 'frontend', 'js');

test('navegacao ignora resposta antiga mesmo se o transporte nao respeitar abort', async () => {
  const content = { innerHTML: '' }, pending = {}, history = [], initialized = [];
  const context = {
    AbortController, console,
    window: { location: { pathname: '/monitores' }, addEventListener() {},
      history: { pushState: state => history.push(state.rota) },
      iniciarMonitores: () => initialized.push('monitores'), iniciarPerfil: () => initialized.push('perfil') },
    document: { addEventListener() {}, querySelectorAll: () => [],
      getElementById: id => id === 'conteudo' ? content : { innerHTML: '', textContent: '' } },
    fetch: (url, options) => new Promise(resolve => { pending[url] = { resolve, signal: options.signal }; })
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(frontend, 'navegacao.js'), 'utf8'), context);
  const first = context.window.navegarPara('monitores');
  const last = context.window.navegarPara('perfil');
  assert.equal(pending['telas/monitores.html'].signal.aborted, true);
  pending['telas/perfil.html'].resolve({ ok: true, text: async () => '<perfil>' }); await last;
  pending['telas/monitores.html'].resolve({ ok: true, text: async () => '<monitores>' }); await first;
  assert.equal(content.innerHTML, '<perfil>');
  assert.deepEqual(history, ['perfil']); assert.deepEqual(initialized, ['perfil']);
});

test('recuperacao exibe email como texto e reenvio usa listener sem JavaScript inline', async () => {
  const element = () => ({ value: '', children: [], append(child) { this.children.push(child); }, addEventListener(event, fn) { this.listener = fn; } });
  const email = '<img src=x onerror="alert(1)">@a.b';
  const elements = { 'rec-email': { value: email }, 'msg-recuperar': element(), 'login-email': { value: email }, 'login-senha': { value: 'test' }, 'msg-login': element() };
  const context = { URLSearchParams,
    window: { location: { search: '' }, history: { replaceState() {} }, addEventListener() {}, getApiUrl: () => '/api' },
    document: { addEventListener() {}, getElementById: id => elements[id], createElement: element },
    fetch: async () => ({ ok: true, json: async () => ({}) }), setTimeout() {}, localStorage: {} };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(frontend, 'auth.js'), 'utf8'), context);
  await context.window.submeterRecuperacao();
  assert.ok(!elements['msg-recuperar'].innerHTML.includes('<img'));
  assert.ok(elements['msg-recuperar'].children[0].textContent.includes(email));
  context.fetch = async () => ({ ok: false, json: async () => ({ codigo: 'EMAIL_NAO_VERIFICADO' }) });
  await context.window.submeterLogin();
  const button = elements['msg-login'].children.at(-1);
  assert.equal(button.type, 'button'); assert.equal(typeof button.listener, 'function');
  assert.equal(button.onclick, undefined);
});
