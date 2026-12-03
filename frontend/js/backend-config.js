(function () {
  'use strict';

  const BACKEND_URL = window.ZELADOR_BACKEND_URL || window.location.origin;

  function normalizarBase(url) {
    return String(url || '').replace(/\/+$/, '');
  }

  function montarUrl(base, path) {
    const origem = normalizarBase(base);
    const sufixo = String(path || '');
    if (!sufixo) return origem;
    return sufixo.startsWith('/') ? `${origem}${sufixo}` : `${origem}/${sufixo}`;
  }

  window.ZELADOR_CONFIG = Object.freeze({
    BACKEND_URL: normalizarBase(BACKEND_URL)
  });

  window.getBackendUrl = function getBackendUrl(path = '') {
    return montarUrl(window.ZELADOR_CONFIG.BACKEND_URL, path);
  };

  window.getApiUrl = function getApiUrl(path = '') {
    return montarUrl(`${window.ZELADOR_CONFIG.BACKEND_URL}/v1`, path);
  };

})();
