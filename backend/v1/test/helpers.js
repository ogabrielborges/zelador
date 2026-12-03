'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

function loadServer(database) {
  const filename = path.join(__dirname, '..', 'server.js');
  const instance = new Module(filename, module);
  instance.filename = filename;
  instance.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = Module.createRequire(filename);
  instance.require = name => {
    if (name === './banco') return database;
    if (name === './email') return { enviarRedefinicao: async () => {}, enviarVerificacao: async () => {} };
    if (name === './logger') return { logInfo() {}, logWarn() {}, logError() {} };
    return original(name);
  };
  instance._compile(fs.readFileSync(filename, 'utf8'), filename);
  return instance.exports;
}

module.exports = { loadServer };
