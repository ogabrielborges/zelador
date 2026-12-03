const util = require('node:util');

const ANSI = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[36m',
  white: '\x1b[97m'
};

function colorize(code, text, enabled) {
  if (!enabled) return text;
  return `${code}${text}${ANSI.reset}`;
}

function pad(text, size) {
  return String(text).padEnd(size, ' ');
}

function timestamp() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mi = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}:${ss}`;
}

function normalizar(args) {
  const itens = [...args];
  let scope = 'app';
  const partes = [];
  const detalhes = [];

  if (typeof itens[0] === 'string') {
    const match = itens[0].match(/^\[([^\]]+)\]\s*(.*)$/);
    if (match) {
      scope = match[1];
      if (match[2]) partes.push(match[2]);
      itens.shift();
    }
  }

  for (const item of itens) {
    if (item == null) continue;

    if (item instanceof Error) {
      if (item.message) partes.push(item.message);
      if (item.stack) detalhes.push(item.stack);
      continue;
    }

    if (typeof item === 'object') {
      detalhes.push(util.inspect(item, {
        colors: process.stdout.isTTY,
        depth: 5,
        breakLength: 120,
        compact: false
      }));
      continue;
    }

    partes.push(String(item));
  }

  return {
    scope,
    mensagem: partes.join(' ').trim() || 'Sem detalhes adicionais.',
    detalhes
  };
}

function emitir(nivel, cor, writer, args) {
  const habilitarCor = Boolean(process.stdout.isTTY || process.stderr.isTTY);
  const { scope, mensagem, detalhes } = normalizar(args);
  const cabecalho = [
    colorize(ANSI.dim, timestamp(), habilitarCor),
    colorize(cor, pad(nivel, 5), habilitarCor),
    colorize(ANSI.white, pad(scope, 24), habilitarCor),
    mensagem
  ].join(' | ');

  writer(cabecalho);

  detalhes.forEach((detalhe) => {
    String(detalhe)
      .split(/\r?\n/)
      .forEach((linha) => writer(`  ${colorize(ANSI.dim, '|', habilitarCor)} ${linha}`));
  });
}

function logInfo(...args) {
  emitir('INFO', ANSI.blue, console.log.bind(console), args);
}

function logWarn(...args) {
  emitir('WARN', ANSI.yellow, console.warn.bind(console), args);
}

function logError(...args) {
  emitir('ERROR', ANSI.red, console.error.bind(console), args);
}

module.exports = {
  logInfo,
  logWarn,
  logError
};
