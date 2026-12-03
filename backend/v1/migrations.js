'use strict';

// Migrações aditivas e idempotentes. Nunca apagam ou mesclam registros existentes.
async function migrarBanco(banco) {
  const connection = await banco.getConnection();
  let locked = false;
  try {
    const [[lock]] = await connection.query("SELECT GET_LOCK(CONCAT(DATABASE(), ':zelador-schema'), 30) AS acquired");
    if (Number(lock.acquired) !== 1) throw new Error('Nao foi possivel obter o lock das migracoes.');
    locked = true;
    const [columns] = await connection.query("SHOW COLUMNS FROM usuario LIKE 'Sessao_Versao'");
    if (!columns.length) await connection.query('ALTER TABLE usuario ADD COLUMN Sessao_Versao INT UNSIGNED NOT NULL DEFAULT 0');
    for (const [table, name, fields, unique] of [
      ['pagina', 'uq_pagina_usuario', ['Usuario__Ide'], true],
      ['pagina', 'uq_pagina_url', ['URL'], true],
      ['monitor', 'uq_monitor_cron_token', ['CronToken'], true],
      ['reset_senha', 'uq_reset_email', ['Email'], true],
      ['consulta', 'idx_consulta_monitor_data_ide', ['Monitor__Ide', 'Data_Consulta', 'Ide'], false]
    ]) {
      const [indexes] = await connection.query('SHOW INDEX FROM ?? WHERE Key_name = ?', [table, name]);
      if (indexes.length) continue;
      if (unique) {
        const [duplicates] = await connection.query('SELECT ?? FROM ?? WHERE ?? IS NOT NULL GROUP BY ?? HAVING COUNT(*) > 1 LIMIT 1', [fields[0], table, fields[0], fields[0]]);
        if (duplicates.length) throw new Error(`Duplicatas em ${table}.${fields[0]}; migracao interrompida sem remover registros.`);
      }
      const placeholders = fields.map(() => '??').join(', ');
      await connection.query(`ALTER TABLE ?? ADD ${unique ? 'UNIQUE ' : ''}INDEX ?? (${placeholders})`, [table, name, ...fields]);
    }
  } finally {
    if (locked) await connection.query("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':zelador-schema'))");
    connection.release();
  }
}

module.exports = { migrarBanco };
