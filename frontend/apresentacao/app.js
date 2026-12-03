(() => {
  'use strict';
  const menuButton = document.querySelector('.menu-toggle');
  const menu = document.querySelector('#menu');
  function closeMenu() { menu.classList.remove('open'); menuButton.setAttribute('aria-expanded', 'false'); menuButton.setAttribute('aria-label', 'Abrir menu'); }
  menuButton.addEventListener('click', () => { const open = menuButton.getAttribute('aria-expanded') !== 'true'; menuButton.setAttribute('aria-expanded', String(open)); menuButton.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu'); menu.classList.toggle('open', open); });
  menu.querySelectorAll('a').forEach(a => a.addEventListener('click', closeMenu));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && menu.classList.contains('open')) { closeMenu(); menuButton.focus(); } });
  const examples = {
    http: { uptime: '99,93', value: '186', unit: 'ms', label: 'Tempo de resposta', note: 'Última verificação', title: 'Serviço restabelecido', event: 'Meu site voltou a responder.', values: [45,55,52,62,84,78,50,51,60,47,39,55,80,68,58,62,49,35,40,126,58,55,72,62,40,37,52,59,48,52,76,65,50,48,57], warn: 22 },
    icmp: { uptime: '100,00', value: '2', unit: 'ms', label: 'Latência do ping', note: 'Última verificação', title: 'Equipamento disponível', event: 'Minha rede está respondendo ao ping.', values: [48,49,48,50,49,48,47,49,48,51,49,48,50,49,48,49,51,49,50,48,49,48,49,50,48,49,50,48,49,50,48,49,48,49,48], warn: -1 },
    cron: { uptime: '100,00', value: '5', unit: 'min', label: 'Tolerância configurada', note: 'Heartbeat recebido', title: 'Tarefa executada', event: 'Meu backup enviou o sinal de execução.', values: [56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56,56], warn: -1 }
  };
  const tabs = [...document.querySelectorAll('[data-monitor]')];
  const periods = [...document.querySelectorAll('[data-period]')];
  let monitor = 'http'; let period = 'dia'; let selectedDay = null;
  function draw() {
    const current = examples[monitor];
    document.querySelector('#demo-uptime').innerHTML = current.uptime + '<small>%</small>';
    document.querySelector('#demo-latency').innerHTML = current.value + '<small>' + current.unit + '</small>';
    document.querySelector('#demo-metric-label').textContent = current.label;
    document.querySelector('#demo-metric-note').textContent = current.note;
    document.querySelector('#demo-event-title').textContent = current.title;
    document.querySelector('#demo-event-note').textContent = current.event;
    const cron = monitor === 'cron';
    document.querySelector('.demo-chart').toggleAttribute('hidden', cron);
    document.querySelector('.chart-axis').hidden = cron;
    document.querySelector('.cron-state').hidden = !cron;
    const diaVazio = selectedDay != null && selectedDay < 3;
    document.querySelector('.cron-state strong').textContent = diaVazio ? 'Sem registros neste dia' : 'Execução confirmada';
    document.querySelector('.cron-state p').textContent = diaVazio ? 'O histórico não preenche dias sem registros como disponíveis.' : 'A tarefa enviou seu heartbeat. O acompanhamento é pelo sinal de execução, sem medição de latência.';

    document.querySelector('#demo-chart-label').textContent = cron ? 'Execuções registradas • dados ilustrativos' : period === 'mes' ? 'Latência média por dia • mês ilustrativo' : 'Tempo de resposta • dia ilustrativo';
    document.querySelector('#demo-unit').textContent = cron ? 'heartbeat' : 'ms';
    const values = period === 'mes' ? current.values.slice(0,30).map((v,i) => v + ((i % 5) - 2) * (cron ? 0 : 3)) : current.values;
    const points = values.map((v,i) => [2 + i / (values.length - 1) * 516, 140 - v]);
    const polyline = points.map(p => p.join(',')).join(' ');
    document.querySelector('#chart-line').setAttribute('points', polyline);
    document.querySelector('#chart-area').setAttribute('d', 'M' + points[0].join(' ') + ' ' + points.slice(1).map(p => 'L' + p.join(' ')).join(' ') + ' L518 153 L2 153 Z');
    document.querySelector('#chart-end').setAttribute('cx', points.at(-1)[0]); document.querySelector('#chart-end').setAttribute('cy', points.at(-1)[1]);
    document.querySelector('#chart-title').textContent = 'Dados ilustrativos de ' + (cron ? 'execuções de uma tarefa' : 'latência de um monitor') + (period === 'mes' ? ' no mês' : ' no dia');
    document.querySelector('#axis-start').textContent = period === 'mes' ? 'Dia 1' : '00:00';
    document.querySelector('#axis-mid').textContent = period === 'mes' ? 'Dia 15' : '12:00';
    document.querySelector('#axis-end').textContent = period === 'mes' ? 'Dia 30' : 'Agora';
    const bars = document.querySelector('#demo-bars'); bars.replaceChildren();
    for (let i = 0; i < 30; i++) {
      const button = document.createElement('button'); const empty = i < 3; const warn = i === current.warn;
      button.type = 'button'; button.className = empty ? 'empty' : warn ? 'warn' : '';
      const label = `Dia ${i+1}: ${empty ? 'sem dados' : warn ? '99,93% de disponibilidade' : '100% de disponibilidade'} (ilustrativo)`;
      button.title = label; button.setAttribute('aria-label', label); button.setAttribute('aria-pressed', String(selectedDay === i));
      button.addEventListener('click', () => { selectedDay = i; period = 'dia'; periods.forEach(p => { const active = p.dataset.period === period; p.classList.toggle('active', active); p.setAttribute('aria-pressed', String(active)); }); draw(); document.querySelector('#demo-day-note').textContent = label; if (empty) { document.querySelector('#chart-line').setAttribute('points',''); document.querySelector('#chart-area').setAttribute('d',''); document.querySelector('#chart-end').setAttribute('r','0'); } else document.querySelector('#chart-end').setAttribute('r','3'); });
      bars.append(button);
    }
    document.querySelector('#chart-end').setAttribute('r', '3');
    document.querySelector('#demo-day-note').textContent = selectedDay == null ? 'Selecione um dia para explorar o histórico.' : `Exibindo o dia ${selectedDay+1} • dados ilustrativos`;
  }
  tabs.forEach((tab,index) => {
    tab.addEventListener('click', () => { monitor = tab.dataset.monitor; selectedDay = null; tabs.forEach(t => { const active = t === tab; t.setAttribute('aria-selected', String(active)); t.tabIndex = active ? 0 : -1; }); document.querySelector('#demo-content').setAttribute('aria-labelledby', tab.id); draw(); });
    tab.addEventListener('keydown', e => { let target; if (e.key === 'ArrowRight') target = (index+1)%tabs.length; if (e.key === 'ArrowLeft') target = (index+tabs.length-1)%tabs.length; if (e.key === 'Home') target = 0; if (e.key === 'End') target = tabs.length-1; if (target != null) { e.preventDefault(); tabs[target].focus(); tabs[target].click(); } });
  });
  periods.forEach(button => button.addEventListener('click', () => { period = button.dataset.period; selectedDay = null; periods.forEach(p => { const active = p === button; p.classList.toggle('active', active); p.setAttribute('aria-pressed', String(active)); }); draw(); }));
  draw();
})();
