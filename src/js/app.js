import { SchemaStore } from './data/SchemaStore.js';
import { TYPES, esc, fresh, uid, normalizeName } from './utils.js';
import { buildSQL, validateSchema, buildMigration, sqlType } from './domain/schema.js';
import { parseSQL } from './domain/sql-importer.js';

const NO_LENGTH_TYPES = new Set([
  'TEXT',
  'MEDIUMTEXT',
  'LONGTEXT',
  'DATE',
  'DATETIME',
  'TIMESTAMP',
  'TIME',
  'JSON',
  'BLOB',
  'BOOLEAN'
]);

const INTEGER_TYPES = new Set(['INT', 'BIGINT', 'SMALLINT', 'TINYINT']);
const NUMERIC_TYPES = new Set(['INT', 'BIGINT', 'SMALLINT', 'TINYINT', 'DECIMAL', 'FLOAT', 'DOUBLE']);

const TEMPLATES = {
  blog: {
    label: 'Blog & Conteúdo',
    tables: [
      ['users', [['id', 'INT', '', 1], ['name', 'VARCHAR', '120'], ['email', 'VARCHAR', '190', 0, 1]]],
      ['posts', [['id', 'INT', '', 1], ['user_id', 'INT'], ['title', 'VARCHAR', '200'], ['body', 'TEXT']]],
      ['comments', [['id', 'INT', '', 1], ['post_id', 'INT'], ['user_id', 'INT'], ['body', 'TEXT']]]
    ],
    relations: [
      ['posts', 'user_id', 'users'],
      ['comments', 'post_id', 'posts'],
      ['comments', 'user_id', 'users']
    ]
  },
  ecommerce: {
    label: 'Loja Virtual',
    tables: [
      ['customers', [['id', 'INT', '', 1], ['name', 'VARCHAR', '150'], ['email', 'VARCHAR', '190', 0, 1]]],
      ['products', [['id', 'INT', '', 1], ['name', 'VARCHAR', '180'], ['price', 'DECIMAL', '10,2'], ['stock', 'INT']]],
      ['orders', [['id', 'INT', '', 1], ['customer_id', 'INT'], ['created_at', 'TIMESTAMP', '', '', '', 'CURRENT_TIMESTAMP']]],
      ['order_items', [['id', 'INT', '', 1], ['order_id', 'INT'], ['product_id', 'INT'], ['quantity', 'INT'], ['unit_price', 'DECIMAL', '10,2']]]
    ],
    relations: [
      ['orders', 'customer_id', 'customers'],
      ['order_items', 'order_id', 'orders'],
      ['order_items', 'product_id', 'products']
    ]
  },
  crm: {
    label: 'CRM Comercial',
    tables: [
      ['contacts', [['id', 'INT', '', 1], ['name', 'VARCHAR', '160'], ['email', 'VARCHAR', '190', 0, 1], ['phone', 'VARCHAR', '32']]],
      ['companies', [['id', 'INT', '', 1], ['name', 'VARCHAR', '180']]],
      ['deals', [['id', 'INT', '', 1], ['contact_id', 'INT'], ['company_id', 'INT'], ['title', 'VARCHAR', '180'], ['value', 'DECIMAL', '12,2']]]
    ],
    relations: [
      ['deals', 'contact_id', 'contacts'],
      ['deals', 'company_id', 'companies']
    ]
  }
};

const $ = selector => document.querySelector(selector);

const store = new SchemaStore({
  onPersistenceChange: message => {
    const el = $('#savedState');
    if (!el) return;
    const label = el.querySelector('.save-label');
    el.classList.remove('saving', 'error');
    if (message.includes('Salvando')) {
      el.classList.add('saving');
      label.textContent = 'Salvando…';
    } else if (message.includes('Falha')) {
      el.classList.add('error');
      label.textContent = 'Erro ao salvar';
    } else {
      label.textContent = 'Salvo';
    }
    el.title = message;
  }
});

let selectedId = store.data.tables[0]?.id || null;
let tableFilterQuery = '';
let validationExpanded = false;
let lastErrorCount = 0;
let miniZoom = 1;
let fullZoom = 1;
let lastRenderedSvg = '';
let textCommitTimer = null;

function scheduleSnapshotCommit() {
  clearTimeout(textCommitTimer);
  textCommitTimer = setTimeout(() => {
    store.commitSnapshot();
    updateHistoryButtons();
  }, 450);
}

function flushSnapshotCommit() {
  clearTimeout(textCommitTimer);
  store.commitSnapshot();
  updateHistoryButtons();
}

function showToast(message, variant = 'default', options = {}) {
  const region = $('#toastRegion');
  if (!region) return;
  const toast = document.createElement('div');
  toast.className = `toast ${variant !== 'default' ? `toast-${variant}` : ''}`;

  const text = document.createElement('span');
  text.textContent = message;
  toast.append(text);

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    toast.style.opacity = '0';
    toast.style.transition = 'opacity .18s ease';
    setTimeout(() => toast.remove(), 200);
  };

  if (options.actionLabel && typeof options.onAction === 'function') {
    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'toast-action';
    actionBtn.textContent = options.actionLabel;
    actionBtn.addEventListener('click', () => {
      options.onAction();
      dismiss();
    });
    toast.append(actionBtn);
  }

  region.append(toast);
  setTimeout(dismiss, options.duration || (options.actionLabel ? 5000 : 2800));
}

/* ---------- SQL Syntax Highlighting ---------- */

const SQL_KEYWORDS = new Set([
  'CREATE', 'DATABASE', 'IF', 'NOT', 'EXISTS', 'CHARACTER', 'SET', 'COLLATE', 'USE',
  'TABLE', 'PRIMARY', 'KEY', 'UNIQUE', 'FOREIGN', 'REFERENCES', 'CONSTRAINT',
  'ALTER', 'ADD', 'DROP', 'MODIFY', 'COLUMN', 'INDEX', 'NULL', 'AUTO_INCREMENT',
  'DEFAULT', 'UNSIGNED', 'ENGINE', 'CHARSET', 'ON', 'DELETE', 'UPDATE',
  'CASCADE', 'RESTRICT', 'NO', 'ACTION', 'TRUE', 'FALSE', 'CURRENT_TIMESTAMP'
]);

const SQL_TYPES = new Set(TYPES);

function highlightSQLLine(line) {
  if (/^\s*--/.test(line)) {
    return `<span class="tok-com">${esc(line)}</span>`;
  }
  const tokenRe = /(`(?:``|[^`])+`|'(?:''|[^'])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
  let result = '';
  let lastIndex = 0;
  let match;

  while ((match = tokenRe.exec(line))) {
    result += esc(line.slice(lastIndex, match.index));
    const tok = match[0];
    if (tok.startsWith('`')) {
      result += `<span class="tok-ident">${esc(tok)}</span>`;
    } else if (tok.startsWith("'")) {
      result += `<span class="tok-str">${esc(tok)}</span>`;
    } else if (/^\d/.test(tok)) {
      result += `<span class="tok-num">${esc(tok)}</span>`;
    } else {
      const upper = tok.toUpperCase();
      if (SQL_TYPES.has(upper)) {
        result += `<span class="tok-type">${esc(tok)}</span>`;
      } else if (SQL_KEYWORDS.has(upper)) {
        result += `<span class="tok-kw">${esc(tok)}</span>`;
      } else {
        result += esc(tok);
      }
    }
    lastIndex = tokenRe.lastIndex;
  }

  result += esc(line.slice(lastIndex));
  return result || ' ';
}

function renderCodeViewer(container, sql, isDiff = false) {
  const lines = String(sql || '').split('\n');
  const html = lines
    .map((line, index) => {
      let diffClass = '';
      if (isDiff) {
        if (/^(CREATE TABLE|ALTER TABLE .* ADD )/i.test(line)) diffClass = ' code-line-add';
        else if (/^(DROP TABLE|ALTER TABLE .* DROP )/i.test(line)) diffClass = ' code-line-drop';
        else if (/^ALTER TABLE .* MODIFY /i.test(line)) diffClass = ' code-line-mod';
      }
      return `<div class="code-line${diffClass}"><span class="line-no">${index + 1}</span><span class="line-code">${highlightSQLLine(line)}</span></div>`;
    })
    .join('');
  container.innerHTML = html;
}

/* ---------- Core Rendering ---------- */

function getTableErrorMap() {
  const errors = validateSchema(store.data);
  const map = new Map();
  for (const table of store.data.tables) {
    const tn = normalizeName(table.name);
    const hasErr =
      !tn ||
      !table.columns.length ||
      errors.some(err => tn && (err.includes(`${tn}.`) || err.includes(` ${tn}.`) || err.includes(` ${tn} `) || err.endsWith(`: ${tn}.`)));
    if (hasErr) map.set(table.id, true);
  }
  return { errors, map };
}

function render() {
  renderProject();
  renderWorkspaceState();
  renderTables();
  renderEditor();
  renderOutputs();
  updateHistoryButtons();
}

function renderOutputs() {
  renderSQL();
  renderDiagram();
  renderMigration();
}

function renderProject() {
  const dbInput = $('#databaseName');
  if (dbInput && document.activeElement !== dbInput) {
    dbInput.value = store.data.databaseName || '';
  }
  const totalTables = store.data.tables.length;
  $('#headerStats').textContent = String(totalTables);
  $('#presentationTitle').textContent = `${store.data.projectName || 'Meu projeto'} · ${normalizeName(store.data.databaseName) || 'meu_banco'}`;
}

function renderWorkspaceState() {
  const hasTables = store.data.tables.length > 0;
  $('#emptyWorkspace').classList.toggle('hidden', hasTables);
  $('#builderWorkbench').classList.toggle('hidden', !hasTables);
  if (hasTables && !store.table(selectedId)) {
    selectedId = store.data.tables[0].id;
  }
}

function renderTables() {
  const list = $('#tableList');
  list.replaceChildren();
  const tables = store.data.tables;
  $('#tableCount').textContent = String(tables.length);
  $('#headerStats').textContent = String(tables.length);

  const { map: tableErrors } = getTableErrorMap();
  const query = tableFilterQuery.trim().toLowerCase();
  const filtered = query ? tables.filter(t => (t.name || '').toLowerCase().includes(query)) : tables;

  if (!filtered.length && tables.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-inline';
    empty.textContent = 'Nenhuma tabela encontrada. ';
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-ghost btn-xs';
    clearBtn.style.marginTop = '8px';
    clearBtn.textContent = 'Limpar filtro';
    clearBtn.addEventListener('click', () => {
      clearTableFilter();
      renderTables();
    });
    empty.append(document.createElement('br'), clearBtn);
    list.append(empty);
    return;
  }

  filtered.forEach(table => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'option';
    const isActive = selectedId === table.id;
    btn.setAttribute('aria-selected', String(isActive));
    btn.className = `table-nav-item ${isActive ? 'active' : ''}`;

    const fkCount = (table.foreignKeys || []).length;
    const fkBadge = fkCount ? `<span class="table-nav-fk">${fkCount} FK</span>` : '';
    const warnDot = tableErrors.has(table.id) ? '<span class="table-nav-warn" title="Tabela possui pendências de validação"></span>' : '';

    btn.innerHTML = `
      <span class="table-nav-main">
        <span class="table-nav-name">${esc(table.name || 'sem_nome')}</span>
        <span class="table-nav-meta">
          <span>${table.columns.length} col${table.columns.length === 1 ? '' : 's'}</span>
          ${fkBadge}
        </span>
      </span>
      ${warnDot}`;

    btn.addEventListener('click', () => {
      selectedId = table.id;
      renderTables();
      renderEditor();
      renderDiagram();
    });
    list.append(btn);
  });
}

function renderEditor() {
  const table = store.table(selectedId);
  if (!table) return;

  const nameInput = $('#tableName');
  if (document.activeElement !== nameInput) nameInput.value = table.name || '';
  $('#tableEngine').value = table.engine || 'InnoDB';
  $('#tableCharset').value = table.charset || 'utf8mb4';

  renderColumns(table);
  renderFKs(table);
}

function renderColumns(table, focusColumnId = null) {
  const tbody = $('#columnRows');
  tbody.replaceChildren();
  $('#columnCount').textContent = String(table.columns.length);

  if (!table.columns.length) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td colspan="7"><div class="empty-inline">Nenhuma coluna definida. Use "+ Nova coluna" ou um dos atalhos abaixo.</div></td>`;
    tbody.append(tr);
    return;
  }

  table.columns.forEach((col, index) => {
    const tr = document.createElement('tr');
    const upperType = (col.type || 'INT').toUpperCase();
    const types = TYPES.includes(upperType) ? TYPES : [upperType, ...TYPES];
    const disableLen = NO_LENGTH_TYPES.has(upperType);
    const allowAI = INTEGER_TYPES.has(upperType);
    const allowUnsigned = NUMERIC_TYPES.has(upperType);

    const flags = [
      ['pk', 'PK', 'PRIMARY KEY', false],
      ['notNull', 'NN', 'NOT NULL', false],
      ['autoIncrement', 'AI', allowAI ? 'AUTO_INCREMENT' : 'AUTO_INCREMENT exige tipo inteiro', !allowAI],
      ['unique', 'UQ', 'UNIQUE', false],
      ['unsigned', 'UN', allowUnsigned ? 'UNSIGNED' : 'UNSIGNED exige tipo numérico', !allowUnsigned]
    ];

    tr.innerHTML = `
      <td class="col-order">
        <div class="order-controls">
          <button type="button" class="order-btn" data-move="-1" title="Mover para cima" aria-label="Mover coluna para cima" ${index === 0 ? 'disabled' : ''}>▲</button>
          <button type="button" class="order-btn" data-move="1" title="Mover para baixo" aria-label="Mover coluna para baixo" ${index === table.columns.length - 1 ? 'disabled' : ''}>▼</button>
        </div>
      </td>
      <td class="col-name">
        <input data-k="name" class="field field-xs mono" maxlength="64" value="${esc(col.name)}" placeholder="nome_coluna" aria-label="Nome da coluna">
      </td>
      <td class="col-type">
        <select data-k="type" class="field field-xs mono" aria-label="Tipo de dado">
          ${types.map(x => `<option ${upperType === x ? 'selected' : ''}>${x}</option>`).join('')}
        </select>
      </td>
      <td class="col-len">
        <input data-k="length" class="field field-xs mono" value="${esc(col.length || '')}" placeholder="${disableLen ? '—' : '255'}" title="Tamanho ou precisão (ex.: 255 ou 10,2)" aria-label="Tamanho da coluna" ${disableLen ? 'disabled' : ''}>
      </td>
      <td class="col-flags">
        <div class="flag-group">
          ${flags.map(([k, label, title, isDisabled]) => `<button type="button" class="flag-pill ${col[k] ? 'active' : ''}" data-flag="${k}" aria-pressed="${Boolean(col[k])}" title="${title}" ${isDisabled ? 'disabled' : ''}>${label}</button>`).join('')}
        </div>
      </td>
      <td class="col-default">
        <input data-k="default" class="field field-xs mono" value="${esc(col.default ?? '')}" placeholder="—" aria-label="Valor padrão">
      </td>
      <td class="col-actions">
        <button type="button" class="row-icon-btn" data-duplicate title="Duplicar coluna">Dup</button>
        <button type="button" class="row-icon-btn danger" data-remove title="Remover coluna" aria-label="Remover coluna">✕</button>
      </td>`;

    tr.querySelectorAll('[data-move]').forEach(btn => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.move);
        const targetIndex = index + delta;
        if (targetIndex < 0 || targetIndex >= table.columns.length) return;
        const [moved] = table.columns.splice(index, 1);
        table.columns.splice(targetIndex, 0, moved);
        store.emit();
        renderColumns(table);
        renderOutputs();
      });
    });

    const nameInput = tr.querySelector('[data-k="name"]');
    const lengthInput = tr.querySelector('[data-k="length"]');
    const defaultInput = tr.querySelector('[data-k="default"]');
    const typeSelect = tr.querySelector('[data-k="type"]');

    const updateLiveField = (key, value) => {
      col[key] = value;
      store.saveLive();
      scheduleSnapshotCommit();
      renderTables();
      renderFKs(table);
      renderOutputs();
    };

    nameInput.addEventListener('input', () => updateLiveField('name', nameInput.value));
    lengthInput.addEventListener('input', () => updateLiveField('length', lengthInput.value));
    defaultInput.addEventListener('input', () => updateLiveField('default', defaultInput.value));
    [nameInput, lengthInput, defaultInput].forEach(input => input.addEventListener('blur', flushSnapshotCommit));

    [nameInput, defaultInput].forEach(input => {
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          flushSnapshotCommit();
          addColumnToSelected();
        }
      });
    });

    typeSelect.addEventListener('change', () => {
      flushSnapshotCommit();
      col.type = typeSelect.value;
      const nextUpper = col.type.toUpperCase();
      if (NO_LENGTH_TYPES.has(nextUpper)) {
        col.length = '';
      } else if (nextUpper === 'VARCHAR' && !col.length) {
        col.length = '255';
      } else if (nextUpper === 'DECIMAL' && !col.length) {
        col.length = '10,2';
      }
      if (!INTEGER_TYPES.has(nextUpper)) col.autoIncrement = false;
      if (!NUMERIC_TYPES.has(nextUpper)) col.unsigned = false;
      store.emit();
      renderColumns(table);
      renderFKs(table);
      renderOutputs();
    });

    tr.querySelectorAll('[data-flag]').forEach(btn => {
      btn.addEventListener('click', () => {
        flushSnapshotCommit();
        const flag = btn.dataset.flag;
        col[flag] = !col[flag];
        if (flag === 'pk' && col.pk) {
          col.notNull = true;
        }
        if (flag === 'autoIncrement' && col.autoIncrement) {
          col.notNull = true;
          if (!col.pk && !col.unique) {
            const hasOtherPk = table.columns.some(c => c.id !== col.id && c.pk);
            if (!hasOtherPk) col.pk = true;
            else col.unique = true;
          }
        }
        store.emit();
        renderColumns(table);
        renderFKs(table);
        renderOutputs();
      });
    });

    tr.querySelector('[data-duplicate]').addEventListener('click', () => {
      const copy = {
        ...col,
        id: uid(),
        name: makeUniqueColumnName(table, `${col.name || 'coluna'}_copy`),
        pk: false,
        autoIncrement: false,
        unique: false
      };
      table.columns.splice(index + 1, 0, copy);
      store.emit();
      renderColumns(table, copy.id);
      renderTables();
      renderOutputs();
    });

    tr.querySelector('[data-remove]').addEventListener('click', () => {
      table.columns = table.columns.filter(x => x.id !== col.id);
      table.foreignKeys = (table.foreignKeys || []).filter(x => x.columnId !== col.id);
      store.emit();
      render();
    });

    tbody.append(tr);

    if (focusColumnId && col.id === focusColumnId) {
      requestAnimationFrame(() => {
        nameInput.focus();
        nameInput.select();
      });
    }
  });
}

function renderFKs(table) {
  const box = $('#fkList');
  box.replaceChildren();
  const fks = table.foreignKeys || [];
  const otherTables = store.data.tables.filter(x => x.id !== table.id);
  $('#fkCount').textContent = String(fks.length);
  const fkEmpty = $('#fkEmpty');
  fkEmpty.classList.toggle('hidden', fks.length > 0);
  fkEmpty.textContent = otherTables.length
    ? 'Nenhuma chave estrangeira nesta tabela.'
    : 'Crie pelo menos 2 tabelas para conectar relacionamentos entre elas.';

  fks.forEach(fk => {
    const row = document.createElement('div');
    row.className = 'fk-row';

    const localCol = table.columns.find(c => c.id === fk.columnId);
    const refTable = store.data.tables.find(x => x.id === fk.refTableId);
    const refPk = refTable?.columns.find(c => c.pk);

    const hasMismatch =
      localCol &&
      refPk &&
      ((localCol.type || '').toUpperCase() !== (refPk.type || '').toUpperCase() ||
        String(localCol.length || '').trim() !== String(refPk.length || '').trim() ||
        Boolean(localCol.unsigned) !== Boolean(refPk.unsigned));

    const needsNullable = localCol && fk.onDelete === 'SET NULL' && (localCol.notNull || localCol.pk);

    let metaHtml = '';
    if (refTable && !refPk) {
      metaHtml = `<span class="fk-mismatch">A tabela destino "${esc(refTable.name)}" precisa de uma coluna PK.</span>`;
    } else if (hasMismatch) {
      metaHtml = `<span class="fk-mismatch">Tipo diferente de ${esc(refTable.name)}.${esc(refPk.name)} (${esc(sqlType(refPk))}) <button type="button" class="btn btn-secondary btn-xs" data-sync-type>Sincronizar tipo</button></span>`;
    } else if (needsNullable) {
      metaHtml = localCol.pk
        ? `<span class="fk-mismatch">ON DELETE SET NULL não pode ser usado em coluna PK.</span>`
        : `<span class="fk-mismatch">ON DELETE SET NULL exige que "${esc(localCol.name)}" aceite NULL. <button type="button" class="btn btn-secondary btn-xs" data-make-nullable>Tornar anulável</button></span>`;
    } else if (localCol && refTable && refPk) {
      metaHtml = `<span>${esc(table.name)}.${esc(localCol.name)} → ${esc(refTable.name)}.${esc(refPk.name)} (${esc(sqlType(refPk))})</span>`;
    } else {
      metaHtml = `<span>Selecione a coluna local e a tabela de destino (referência à PK).</span>`;
    }

    row.innerHTML = `
      <label class="fk-field">
        <span>Coluna local</span>
        <select data-k="columnId" class="field field-xs mono">
          <option value="">Selecionar…</option>
          ${table.columns.map(c => `<option value="${esc(c.id)}" ${fk.columnId === c.id ? 'selected' : ''}>${esc(c.name || 'sem_nome')}</option>`).join('')}
        </select>
      </label>
      <span class="fk-arrow" aria-hidden="true">→</span>
      <label class="fk-field">
        <span>Tabela destino (PK)</span>
        <select data-k="refTableId" class="field field-xs mono">
          <option value="">Selecionar…</option>
          ${otherTables
            .map(x => {
              const pk = x.columns.find(c => c.pk);
              const label = pk ? `${x.name || 'sem_nome'} (${pk.name})` : `${x.name || 'sem_nome'} (sem PK)`;
              return `<option value="${esc(x.id)}" ${fk.refTableId === x.id ? 'selected' : ''}>${esc(label)}</option>`;
            })
            .join('')}
        </select>
      </label>
      <label class="fk-field">
        <span>ON DELETE</span>
        <select data-k="onDelete" class="field field-xs mono">
          ${['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION'].map(x => `<option ${fk.onDelete === x ? 'selected' : ''}>${x}</option>`).join('')}
        </select>
      </label>
      <label class="fk-field">
        <span>ON UPDATE</span>
        <select data-k="onUpdate" class="field field-xs mono">
          ${['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION'].map(x => `<option ${fk.onUpdate === x ? 'selected' : ''}>${x}</option>`).join('')}
        </select>
      </label>
      <button type="button" class="row-icon-btn danger" data-remove title="Remover relacionamento">✕</button>
      <div class="fk-meta-bar">${metaHtml}</div>`;

    const syncLocalToRefPk = () => {
      const col = table.columns.find(c => c.id === fk.columnId);
      const target = store.data.tables.find(x => x.id === fk.refTableId);
      const pk = target?.columns.find(c => c.pk);
      if (!col || !pk) return false;
      const changed =
        (col.type || '').toUpperCase() !== (pk.type || '').toUpperCase() ||
        String(col.length || '').trim() !== String(pk.length || '').trim() ||
        Boolean(col.unsigned) !== Boolean(pk.unsigned);
      if (changed) {
        col.type = pk.type;
        col.length = pk.length;
        col.unsigned = pk.unsigned;
        return true;
      }
      return false;
    };

    row.querySelectorAll('[data-k]').forEach(el => {
      el.addEventListener('change', () => {
        flushSnapshotCommit();
        const key = el.dataset.k;
        fk[key] = el.value;
        if ((key === 'refTableId' || key === 'columnId') && fk.columnId && fk.refTableId && syncLocalToRefPk()) {
          showToast('Tipo da coluna local alinhado à chave primária de destino.', 'success');
        }
        store.emit();
        renderColumns(table);
        renderFKs(table);
        renderTables();
        renderOutputs();
      });
    });

    row.querySelector('[data-sync-type]')?.addEventListener('click', () => {
      if (syncLocalToRefPk()) {
        store.emit();
        renderColumns(table);
        renderFKs(table);
        renderTables();
        renderOutputs();
        showToast('Tipo da coluna sincronizado.', 'success');
      }
    });

    row.querySelector('[data-make-nullable]')?.addEventListener('click', () => {
      const col = table.columns.find(c => c.id === fk.columnId);
      if (col && !col.pk) {
        col.notNull = false;
        store.emit();
        renderColumns(table);
        renderFKs(table);
        renderTables();
        renderOutputs();
        showToast(`Coluna "${col.name}" marcada como anulável (NULL).`, 'success');
      }
    });

    row.querySelector('[data-remove]').addEventListener('click', () => {
      table.foreignKeys = fks.filter(x => x.id !== fk.id);
      store.emit();
      renderFKs(table);
      renderTables();
      renderOutputs();
    });

    box.append(row);
  });
}

function renderSQL() {
  const sql = buildSQL(store.data);
  renderCodeViewer($('#sqlOutput'), sql, false);

  const errors = validateSchema(store.data);
  const statusBtn = $('#sqlStatusBtn');
  const statusText = $('#sqlStatus');
  const drawer = $('#validationDrawer');
  const valList = $('#validationList');

  if (errors.length) {
    if (lastErrorCount === 0) validationExpanded = true;
    statusBtn.className = 'status-pill status-warn';
    statusText.textContent = `${errors.length} problema${errors.length === 1 ? '' : 's'} ${validationExpanded ? '▴' : '▾'}`;
    valList.replaceChildren(
      ...errors.map(err => {
        const li = document.createElement('li');
        li.textContent = err;
        return li;
      })
    );
    drawer.classList.toggle('hidden', !validationExpanded);
    statusBtn.setAttribute('aria-expanded', String(validationExpanded));
  } else {
    validationExpanded = false;
    statusBtn.className = 'status-pill status-ok';
    statusText.textContent = 'DDL válido';
    drawer.classList.add('hidden');
    statusBtn.setAttribute('aria-expanded', 'false');
  }
  lastErrorCount = errors.length;

  const hasErrors = errors.length > 0;
  [$('#copySql'), $('#downloadSql'), $('#presentationCopySql')].forEach(btn => {
    btn.classList.toggle('is-blocked', hasErrors);
    btn.setAttribute('aria-disabled', String(hasErrors));
    btn.title = hasErrors ? 'Clique para ver os problemas de validação' : '';
  });
}

function buildDiagramSVG(markerPrefix, highlightSelected = true) {
  const tables = store.data.tables;
  if (!tables.length) return '';

  const cols = tables.length <= 2 ? tables.length : 3;
  const cardW = 310;
  const gapX = 376;
  const gapY = 48;
  const padX = 30;
  const padY = 30;
  const headerH = 44;
  const rowH = 30;
  const bottomPad = 12;

  const positions = new Map();
  const rowHeights = [];

  tables.forEach((table, index) => {
    const row = Math.floor(index / cols);
    const cardH = headerH + Math.max(1, table.columns.length) * rowH + bottomPad;
    rowHeights[row] = Math.max(rowHeights[row] || 0, cardH);
  });

  const rowTops = rowHeights.map((_, row) => padY + rowHeights.slice(0, row).reduce((sum, val) => sum + val + gapY, 0));
  const maxY = padY + rowHeights.reduce((sum, val) => sum + val + gapY, 0);

  tables.forEach((table, index) => {
    const colIdx = index % cols;
    const rowIdx = Math.floor(index / cols);
    const x = padX + colIdx * gapX;
    const y = rowTops[rowIdx];
    const height = headerH + Math.max(1, table.columns.length) * rowH + bottomPad;
    positions.set(table.id, { x, y, height });
  });

  const width = padX * 2 + (cols - 1) * gapX + cardW;
  const height = Math.max(260, maxY + 14);
  const markerId = `${markerPrefix}-arrow`;

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="group" aria-label="Diagrama ER do esquema" font-family="JetBrains Mono, ui-monospace, monospace">
    <defs>
      <marker id="${markerId}" markerWidth="9" markerHeight="9" refX="8" refY="4" orient="auto">
        <path d="M0,0.5 L0,7.5 L8,4 z" fill="#60a5fa"/>
      </marker>
    </defs>`;

  // Draw FK connections first (behind cards)
  for (const table of tables) {
    for (const fk of table.foreignKeys || []) {
      const source = positions.get(table.id);
      const targetPos = positions.get(fk.refTableId);
      const colIndex = table.columns.findIndex(c => c.id === fk.columnId);
      const targetTable = tables.find(t => t.id === fk.refTableId);
      const pkIndex = targetTable ? Math.max(0, targetTable.columns.findIndex(c => c.pk)) : 0;
      if (!source || !targetPos || colIndex < 0) continue;

      const y1 = source.y + headerH + colIndex * rowH + 16;
      const y2 = targetPos.y + headerH + pkIndex * rowH + 16;

      let x1;
      let x2;
      let c1x;
      let c2x;
      if (targetPos.x > source.x) {
        x1 = source.x + cardW;
        x2 = targetPos.x;
        const mid = (x1 + x2) / 2;
        c1x = mid;
        c2x = mid;
      } else if (targetPos.x < source.x) {
        x1 = source.x;
        x2 = targetPos.x + cardW;
        const mid = (x1 + x2) / 2;
        c1x = mid;
        c2x = mid;
      } else {
        x1 = source.x + cardW;
        x2 = targetPos.x + cardW;
        c1x = x1 + 48;
        c2x = x2 + 48;
      }

      const labelX = (c1x + c2x) / 2;
      const labelY = (y1 + y2) / 2 - 5;
      svg += `<path d="M${x1} ${y1} C${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}" fill="none" stroke="#60a5fa" stroke-width="1.8" marker-end="url(#${markerId})"/>`;
      svg += `<circle cx="${x1}" cy="${y1}" r="3.5" fill="#60a5fa"/>`;
      svg += `<rect x="${labelX - 15}" y="${labelY - 12}" width="30" height="17" rx="4" fill="#171c26" stroke="#43516b"/>`;
      svg += `<text x="${labelX}" y="${labelY}" fill="#dbeafe" font-size="10.5" font-weight="600" text-anchor="middle">FK</text>`;
    }
  }

  // Draw table cards
  for (const table of tables) {
    const pos = positions.get(table.id);
    const fkCols = new Set((table.foreignKeys || []).map(f => f.columnId));
    const name = esc(table.name || 'sem_nome');
    const isSelected = highlightSelected && table.id === selectedId;

    svg += `<g class="diagram-table ${isSelected ? 'is-selected' : ''}" tabindex="0" role="button" data-table-id="${esc(table.id)}" aria-label="Editar tabela ${name}">`;
    svg += `<rect class="card-shell" x="${pos.x}" y="${pos.y}" width="${cardW}" height="${pos.height}" rx="10" fill="#1d2330" stroke="${isSelected ? '#3b82f6' : '#3a465c'}" stroke-width="${isSelected ? '2.2' : '1.4'}"/>`;
    svg += `<path d="M${pos.x + 1} ${pos.y + 10} a9 9 0 0 1 9 -9 h${cardW - 20} a9 9 0 0 1 9 9 v${headerH - 10} h-${cardW - 2} z" fill="#252d3d"/>`;
    svg += `<line x1="${pos.x}" y1="${pos.y + headerH}" x2="${pos.x + cardW}" y2="${pos.y + headerH}" stroke="#3a465c"/>`;
    svg += `<text x="${pos.x + 14}" y="${pos.y + 28}" fill="#f1f5f9" font-size="14.5" font-weight="700">${name}</text>`;
    svg += `<text x="${pos.x + cardW - 14}" y="${pos.y + 27}" fill="#94a3b8" font-size="11" text-anchor="end">${esc(table.engine || 'InnoDB')}</text>`;

    if (!table.columns.length) {
      svg += `<text x="${pos.x + 14}" y="${pos.y + headerH + 20}" fill="#94a3b8" font-size="12.5">sem colunas</text>`;
    } else {
      table.columns.forEach((col, i) => {
        const cy = pos.y + headerH + i * rowH + 20;
        const isPk = Boolean(col.pk);
        const isFk = fkCols.has(col.id);

        if (isPk) {
          svg += `<circle cx="${pos.x + 17}" cy="${cy - 4}" r="4" fill="#d97706"/>`;
        } else if (isFk) {
          svg += `<circle cx="${pos.x + 17}" cy="${cy - 4}" r="4" fill="#3b82f6"/>`;
        } else {
          svg += `<circle cx="${pos.x + 17}" cy="${cy - 4}" r="2.5" fill="#64748b"/>`;
        }

        const colLabel = esc((col.name || 'sem_nome').slice(0, 17));
        const shortType = esc(sqlType(col).replace(' UNSIGNED', ' U').slice(0, 16));
        svg += `<text x="${pos.x + 30}" y="${cy}" fill="${isPk ? '#fef3c7' : '#f1f5f9'}" font-size="13" font-weight="${isPk ? '600' : '400'}">${colLabel}</text>`;
        svg += `<text x="${pos.x + cardW - 14}" y="${cy}" fill="#cbd5e1" font-size="11.5" text-anchor="end">${shortType}</text>`;
      });
    }
    svg += '</g>';
  }

  return `${svg}</svg>`;
}

function renderDiagram() {
  const tables = store.data.tables;
  const totalCols = tables.reduce((acc, t) => acc + t.columns.length, 0);
  const relationCount = tables.reduce(
    (total, table) =>
      total +
      (table.foreignKeys || []).filter(
        fk => table.columns.some(column => column.id === fk.columnId) && tables.some(target => target.id === fk.refTableId)
      ).length,
    0
  );

  const summary = `${tables.length} tabela${tables.length === 1 ? '' : 's'} · ${totalCols} col${totalCols === 1 ? '' : 's'} · ${relationCount} rel.`;
  $('#diagramCount').textContent = summary;
  $('#fullDiagramCount').textContent = summary;

  const targets = [
    { box: $('#schemaDiagram'), zoom: miniZoom, prefix: 'mini', switchOnClick: false },
    { box: $('#fullSchemaDiagram'), zoom: fullZoom, prefix: 'full', switchOnClick: true }
  ];

  targets.forEach(target => {
    target.box.replaceChildren();
    if (!tables.length) {
      const empty = document.createElement('div');
      empty.className = 'diagram-empty';
      empty.innerHTML = `<p>Crie uma tabela para visualizar o diagrama ER.</p>`;
      const btn = document.createElement('button');
      btn.className = 'btn btn-primary btn-sm';
      btn.textContent = '+ Criar primeira tabela';
      btn.addEventListener('click', () => {
        activateView('builder');
        addTable();
      });
      empty.append(btn);
      target.box.append(empty);
      return;
    }

    const svgMarkup = buildDiagramSVG(target.prefix, true);
    if (target.prefix === 'full') lastRenderedSvg = buildDiagramSVG('export', false);
    target.box.innerHTML = svgMarkup;

    const svgEl = target.box.querySelector('svg');
    if (svgEl) {
      const baseW = Number(svgEl.getAttribute('width')) || 600;
      const baseH = Number(svgEl.getAttribute('height')) || 300;
      svgEl.setAttribute('width', String(Math.round(baseW * target.zoom)));
      svgEl.setAttribute('height', String(Math.round(baseH * target.zoom)));
    }

    target.box.querySelectorAll('.diagram-table').forEach(node => {
      const selectTable = () => {
        selectedId = node.dataset.tableId;
        renderTables();
        renderEditor();
        renderDiagram();
        if (target.switchOnClick) activateView('builder');
        else if (inspectorSizeMode === 'maximized') applyInspectorSize('normal');
      };
      node.addEventListener('click', selectTable);
      node.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectTable();
        }
      });
    });
  });

  $('#miniZoomReset').textContent = `${Math.round(miniZoom * 100)}%`;
  $('#fullZoomReset').textContent = `${Math.round(fullZoom * 100)}%`;
  $('#exportSvgBtn').disabled = !tables.length;
  $('#miniExportSvgBtn').disabled = !tables.length;
}

function renderMigration() {
  const hasBaseline = Boolean(store.baseline);
  $('#migrationDot').classList.toggle('hidden', !hasBaseline);
  $('#migrationEmptyState').classList.toggle('hidden', hasBaseline);
  $('#migrationActiveWrap').classList.toggle('hidden', !hasBaseline);

  if (!hasBaseline) return;

  const invalid = validateSchema(store.data).length > 0;
  const migrationSql = buildMigration(store.data, store.baseline);
  const noChanges = migrationSql.startsWith('-- Nenhuma');

  renderCodeViewer($('#migrationOutput'), migrationSql, true);
  const statementCount = migrationSql
    .split('\n')
    .filter(line => /^(CREATE |DROP |ALTER )/i.test(line)).length;

  $('#migrationSummary').textContent = noChanges
    ? 'Esquema idêntico à referência'
    : `${statementCount} instruç${statementCount === 1 ? 'ão' : 'ões'} de migração`;

  $('#downloadMigration').disabled = invalid || noChanges;
  $('#copyMigration').disabled = invalid || noChanges;
  $('#downloadMigration').title = invalid ? 'Corrija os problemas do esquema antes de baixar a migração.' : '';
}

function updateHistoryButtons() {
  $('#undoBtn').disabled = !store.undoStack.length;
  $('#redoBtn').disabled = !store.redoStack.length;
}

/* ---------- Builders & Actions ---------- */

function makeUniqueTableName(base = 'nova_tabela') {
  let name = base;
  let suffix = 2;
  while (store.data.tables.some(t => normalizeName(t.name).toLowerCase() === normalizeName(name).toLowerCase())) {
    name = `${base}_${suffix++}`;
  }
  return name;
}

function makeUniqueColumnName(table, base = 'nova_coluna') {
  let name = base;
  let suffix = 2;
  while (table.columns.some(c => normalizeName(c.name).toLowerCase() === normalizeName(name).toLowerCase())) {
    name = `${base}_${suffix++}`;
  }
  return name;
}

function clearTableFilter() {
  tableFilterQuery = '';
  const filter = $('#tableFilter');
  if (filter) filter.value = '';
}

function addTable() {
  flushSnapshotCommit();
  clearTableFilter();
  const table = {
    id: uid(),
    name: makeUniqueTableName('nova_tabela'),
    engine: 'InnoDB',
    charset: 'utf8mb4',
    columns: [
      {
        id: uid(),
        name: 'id',
        type: 'INT',
        length: '',
        pk: true,
        notNull: true,
        autoIncrement: true,
        unique: false,
        unsigned: true,
        default: ''
      }
    ],
    foreignKeys: []
  };
  store.data.tables.push(table);
  selectedId = table.id;
  store.emit();
  render();
  requestAnimationFrame(() => {
    const input = $('#tableName');
    input.focus();
    input.select();
  });
}

function addColumnToSelected(customSpec = null) {
  const table = store.table(selectedId);
  if (!table) return null;
  const col = {
    id: uid(),
    name: makeUniqueColumnName(table, customSpec?.name || 'nova_coluna'),
    type: customSpec?.type || 'VARCHAR',
    length: customSpec?.length ?? '255',
    pk: Boolean(customSpec?.pk),
    notNull: Boolean(customSpec?.notNull),
    autoIncrement: Boolean(customSpec?.autoIncrement),
    unique: Boolean(customSpec?.unique),
    unsigned: Boolean(customSpec?.unsigned),
    default: customSpec?.default ?? ''
  };
  table.columns.push(col);
  store.emit();
  renderColumns(table, col.id);
  renderTables();
  renderFKs(table);
  renderOutputs();
  return col;
}

function applyQuickColumnPreset(kind) {
  const table = store.table(selectedId);
  if (!table) return;

  if (kind === 'varchar') {
    addColumnToSelected({ name: 'nome', type: 'VARCHAR', length: '150', notNull: true });
    return;
  }
  if (kind === 'decimal') {
    addColumnToSelected({ name: 'valor', type: 'DECIMAL', length: '10,2', notNull: true, default: '0.00' });
    return;
  }
  if (kind === 'boolean') {
    addColumnToSelected({ name: 'ativo', type: 'BOOLEAN', length: '', notNull: true, default: 'TRUE' });
    return;
  }
  if (kind === 'timestamps') {
    const added = [];
    if (!table.columns.some(c => c.name.toLowerCase() === 'created_at')) {
      table.columns.push({
        id: uid(),
        name: 'created_at',
        type: 'TIMESTAMP',
        length: '',
        pk: false,
        notNull: true,
        autoIncrement: false,
        unique: false,
        unsigned: false,
        default: 'CURRENT_TIMESTAMP'
      });
      added.push('created_at');
    }
    if (!table.columns.some(c => c.name.toLowerCase() === 'updated_at')) {
      table.columns.push({
        id: uid(),
        name: 'updated_at',
        type: 'TIMESTAMP',
        length: '',
        pk: false,
        notNull: false,
        autoIncrement: false,
        unique: false,
        unsigned: false,
        default: ''
      });
      added.push('updated_at');
    }
    if (!added.length) {
      showToast('created_at e updated_at já existem nesta tabela.', 'warn');
      return;
    }
    store.emit();
    render();
    showToast(`Adicionado: ${added.join(' e ')}`, 'success');
    return;
  }
  if (kind === 'fk') {
    const target = store.data.tables.find(t => t.id !== table.id && t.columns.some(c => c.pk));
    const pk = target?.columns.find(c => c.pk);
    const colBase = target ? `${normalizeName(target.name).replace(/s$/, '')}_id` : 'referencia_id';
    const col = {
      id: uid(),
      name: makeUniqueColumnName(table, colBase),
      type: pk ? pk.type : 'INT',
      length: pk ? pk.length : '',
      pk: false,
      notNull: true,
      autoIncrement: false,
      unique: false,
      unsigned: pk ? Boolean(pk.unsigned) : true,
      default: ''
    };
    table.columns.push(col);
    table.foreignKeys = table.foreignKeys || [];
    table.foreignKeys.push({
      id: uid(),
      columnId: col.id,
      refTableId: target ? target.id : '',
      onDelete: 'RESTRICT',
      onUpdate: 'CASCADE'
    });
    store.emit();
    render();
    showToast(
      target
        ? `Coluna ${col.name} ligada a ${target.name}.${pk.name}.`
        : 'Coluna FK criada. Adicione outra tabela para completar o vínculo.',
      target ? 'success' : 'warn'
    );
  }
}

function applyTemplate(key) {
  const spec = TEMPLATES[key];
  if (!spec) return;
  flushSnapshotCommit();
  clearTableFilter();
  const made = {};

  for (const [name, cols] of spec.tables) {
    const tableName = makeUniqueTableName(name);
    const table = { id: uid(), name: tableName, engine: 'InnoDB', charset: 'utf8mb4', columns: [], foreignKeys: [] };
    for (const [cn, type, length, pk, unique, def] of cols) {
      table.columns.push({
        id: uid(),
        name: cn,
        type,
        length,
        pk: Boolean(pk),
        notNull: Boolean(pk || unique),
        autoIncrement: Boolean(pk),
        unique: Boolean(unique),
        unsigned: type === 'INT' && Boolean(pk),
        default: def || ''
      });
    }
    made[name] = table;
    store.data.tables.push(table);
  }

  for (const [from, colName, to] of spec.relations) {
    const table = made[from];
    const local = table.columns.find(c => c.name === colName);
    const ref = made[to];
    const pk = ref?.columns.find(c => c.pk);
    if (local && ref && pk) {
      local.type = pk.type;
      local.length = pk.length;
      local.unsigned = pk.unsigned;
      table.foreignKeys.push({
        id: uid(),
        columnId: local.id,
        refTableId: ref.id,
        onDelete: 'RESTRICT',
        onUpdate: 'CASCADE'
      });
    }
  }

  selectedId = made[spec.tables[0][0]].id;
  store.emit();
  render();
  showToast(`Modelo "${spec.label}" aplicado (${spec.tables.length} tabelas).`, 'success');
}

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg, 'success');
  } catch {
    showToast('Não foi possível acessar a área de transferência.', 'warn');
  }
}

/* ---------- Navigation (Main Views & Inspector Tabs) ---------- */

const viewButtons = [...document.querySelectorAll('#mainViews [data-view]')];

function activateView(name) {
  viewButtons.forEach(btn => {
    const active = btn.dataset.view === name;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.view-panel').forEach(panel => {
    const active = panel.id === `view-${name}`;
    panel.classList.toggle('active', active);
    panel.hidden = !active;
  });
  try {
    sessionStorage.setItem('sqlgen.activeView', name);
  } catch {}
}

function bindTablistKeyboard(buttons, onSelect) {
  buttons.forEach((btn, index) => {
    btn.addEventListener('keydown', event => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? buttons.length - 1
            : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
      onSelect(buttons[next]);
      buttons[next].focus();
    });
  });
}

viewButtons.forEach(btn => btn.addEventListener('click', () => activateView(btn.dataset.view)));
bindTablistKeyboard(viewButtons, btn => activateView(btn.dataset.view));

const inspectorButtons = [...document.querySelectorAll('.inspector-tabs [data-inspector]')];

function activateInspector(name) {
  inspectorButtons.forEach(btn => {
    const active = btn.dataset.inspector === name;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.inspector-panel').forEach(panel => {
    const active = panel.id === `inspector-${name}`;
    panel.classList.toggle('active', active);
    panel.hidden = !active;
  });
  try {
    sessionStorage.setItem('sqlgen.activeInspector', name);
  } catch {}
}

inspectorButtons.forEach(btn => btn.addEventListener('click', () => activateInspector(btn.dataset.inspector)));
bindTablistKeyboard(inspectorButtons, btn => activateInspector(btn.dataset.inspector));

/* ---------- Event Wiring ---------- */

$('#databaseName').addEventListener('input', e => {
  store.data.databaseName = e.target.value;
  store.saveLive();
  scheduleSnapshotCommit();
  renderProject();
  renderSQL();
});
$('#databaseName').addEventListener('blur', flushSnapshotCommit);

$('#addTable').addEventListener('click', addTable);
$('#emptyAddTable').addEventListener('click', addTable);
$('#emptyImportSql').addEventListener('click', () => $('#sqlFileInput').click());
$('#migrationImportBtn').addEventListener('click', () => $('#sqlFileInput').click());

$('#applyTemplate').addEventListener('click', () => {
  const key = $('#templateSelect').value;
  if (!key) return;
  applyTemplate(key);
  $('#templateSelect').value = '';
});

$('#tableFilter').addEventListener('input', e => {
  tableFilterQuery = e.target.value;
  renderTables();
});

$('#addColumn').addEventListener('click', () => addColumnToSelected());

document.querySelectorAll('[data-quick-col]').forEach(btn => {
  btn.addEventListener('click', () => applyQuickColumnPreset(btn.dataset.quickCol));
});

$('#addFk').addEventListener('click', () => {
  const table = store.table(selectedId);
  if (!table) return;
  if (store.data.tables.length < 2) {
    showToast('Crie pelo menos 2 tabelas para adicionar um relacionamento.', 'warn');
    return;
  }
  flushSnapshotCommit();
  table.foreignKeys = table.foreignKeys || [];
  table.foreignKeys.push({
    id: uid(),
    columnId: '',
    refTableId: '',
    onDelete: 'RESTRICT',
    onUpdate: 'CASCADE'
  });
  store.emit();
  renderFKs(table);
  renderTables();
  renderOutputs();
});

$('#tableName').addEventListener('input', e => {
  const table = store.table(selectedId);
  if (!table) return;
  table.name = e.target.value;
  store.saveLive();
  scheduleSnapshotCommit();
  renderTables();
  renderOutputs();
});
$('#tableName').addEventListener('blur', flushSnapshotCommit);

$('#tableEngine').addEventListener('change', e => {
  const table = store.table(selectedId);
  if (!table) return;
  flushSnapshotCommit();
  table.engine = e.target.value;
  store.emit();
  renderOutputs();
});

$('#tableCharset').addEventListener('change', e => {
  const table = store.table(selectedId);
  if (!table) return;
  flushSnapshotCommit();
  table.charset = e.target.value;
  store.emit();
  renderOutputs();
});

$('#duplicateTable').addEventListener('click', () => {
  const source = store.table(selectedId);
  if (!source) return;
  flushSnapshotCommit();
  clearTableFilter();
  const copy = {
    ...JSON.parse(JSON.stringify(source)),
    id: uid(),
    name: makeUniqueTableName(`${source.name}_copy`),
    columns: source.columns.map(c => ({ ...c, id: uid() })),
    foreignKeys: []
  };
  store.data.tables.splice(store.data.tables.indexOf(source) + 1, 0, copy);
  selectedId = copy.id;
  store.emit();
  render();
  showToast(`Tabela "${copy.name}" duplicada.`, 'success');
});

$('#deleteTable').addEventListener('click', () => {
  const table = store.table(selectedId);
  if (!table) return;
  flushSnapshotCommit();
  const removedName = table.name || 'sem_nome';
  store.data.tables = store.data.tables.filter(x => x.id !== table.id);
  store.data.tables.forEach(x => {
    x.foreignKeys = (x.foreignKeys || []).filter(f => f.refTableId !== table.id);
  });
  selectedId = store.data.tables[0]?.id || null;
  store.emit();
  render();
  showToast(`Tabela "${removedName}" removida.`, 'default', {
    actionLabel: 'Desfazer',
    onAction: () => {
      store.undo();
      syncSelectionAfterHistory();
    }
  });
});

$('#sqlStatusBtn').addEventListener('click', () => {
  if (!validateSchema(store.data).length) return;
  validationExpanded = !validationExpanded;
  renderSQL();
});

$('#copySql').addEventListener('click', () => {
  if (validateSchema(store.data).length) {
    validationExpanded = true;
    renderSQL();
    showToast('Corrija os problemas listados antes de copiar o SQL.', 'warn');
    return;
  }
  copyText(buildSQL(store.data), 'SQL DDL copiado para a área de transferência.');
});

$('#presentationCopySql').addEventListener('click', () => {
  if (validateSchema(store.data).length) {
    activateView('builder');
    activateInspector('sql');
    validationExpanded = true;
    renderSQL();
    showToast('Corrija os problemas de validação antes de copiar.', 'warn');
    return;
  }
  copyText(buildSQL(store.data), 'SQL DDL copiado.');
});

$('#downloadSql').addEventListener('click', () => {
  if (validateSchema(store.data).length) {
    validationExpanded = true;
    renderSQL();
    showToast('Corrija os problemas de validação antes de baixar.', 'warn');
    return;
  }
  downloadBlob(buildSQL(store.data), `${normalizeName(store.data.databaseName) || 'schema'}.sql`, 'text/sql;charset=utf-8');
  showToast('Arquivo .sql baixado.', 'success');
});

$('#copyMigration').addEventListener('click', () => {
  if (!store.baseline || validateSchema(store.data).length) return;
  copyText(buildMigration(store.data, store.baseline), 'Script de migração copiado.');
});

$('#downloadMigration').addEventListener('click', () => {
  if (!store.baseline || validateSchema(store.data).length) return;
  downloadBlob(
    buildMigration(store.data, store.baseline),
    `${normalizeName(store.data.databaseName) || 'schema'}-migration.sql`,
    'text/sql;charset=utf-8'
  );
  showToast('Arquivo de migração baixado.', 'success');
});

$('#clearBaselineBtn').addEventListener('click', () => {
  store.setBaseline(null);
  renderMigration();
  showToast('Referência SQL de migração removida.');
});

/* Zoom & Presentation Controls */
const clampZoom = value => Math.min(2.4, Math.max(0.6, Math.round(value * 10) / 10));

$('#miniZoomIn').addEventListener('click', () => {
  miniZoom = clampZoom(miniZoom + 0.2);
  renderDiagram();
});
$('#miniZoomOut').addEventListener('click', () => {
  miniZoom = clampZoom(miniZoom - 0.2);
  renderDiagram();
});
$('#miniZoomReset').addEventListener('click', () => {
  miniZoom = 1;
  renderDiagram();
});
$('#backToBuilderBtn').addEventListener('click', () => activateView('builder'));

$('#fullZoomIn').addEventListener('click', () => {
  fullZoom = clampZoom(fullZoom + 0.2);
  renderDiagram();
});
$('#fullZoomOut').addEventListener('click', () => {
  fullZoom = clampZoom(fullZoom - 0.2);
  renderDiagram();
});
$('#fullZoomReset').addEventListener('click', () => {
  fullZoom = 1;
  renderDiagram();
});

/* Inspector Responsive Size & Drag Resize */
const workbench = $('#builderWorkbench');
const inspectorWideBtn = $('#inspectorWideBtn');
const inspectorMaxBtn = $('#inspectorMaxBtn');
const inspectorResizer = $('#inspectorResizer');

let inspectorSizeMode = 'normal'; // 'normal' | 'wide' | 'maximized'

function applyInspectorSize(mode) {
  inspectorSizeMode = mode;
  workbench.classList.toggle('inspector-wide', mode === 'wide');
  workbench.classList.toggle('inspector-maximized', mode === 'maximized');

  inspectorWideBtn.setAttribute('aria-pressed', String(mode === 'wide'));
  inspectorWideBtn.textContent = mode === 'wide' ? 'Padrão' : 'Ampliar';

  inspectorMaxBtn.setAttribute('aria-pressed', String(mode === 'maximized'));
  inspectorMaxBtn.textContent = mode === 'maximized' ? 'Restaurar' : 'Tela cheia';

  try {
    sessionStorage.setItem('sqlgen.inspectorSize', mode);
  } catch {}
}

inspectorWideBtn.addEventListener('click', () => {
  applyInspectorSize(inspectorSizeMode === 'wide' ? 'normal' : 'wide');
});

inspectorMaxBtn.addEventListener('click', () => {
  applyInspectorSize(inspectorSizeMode === 'maximized' ? 'normal' : 'maximized');
});

function setCustomInspectorWidth(px) {
  const minW = 360;
  const maxW = Math.max(460, window.innerWidth - 580);
  const clamped = Math.round(Math.min(maxW, Math.max(minW, px)));
  workbench.style.setProperty('--inspector-w', `${clamped}px`);
  try {
    localStorage.setItem('sqlgen.inspectorWidth', String(clamped));
  } catch {}
}

inspectorResizer.addEventListener('pointerdown', e => {
  if (window.innerWidth <= 1279) return;
  e.preventDefault();
  if (inspectorSizeMode !== 'normal') applyInspectorSize('normal');
  workbench.classList.add('is-resizing');
  inspectorResizer.setPointerCapture(e.pointerId);

  const onMove = moveEvent => {
    setCustomInspectorWidth(window.innerWidth - moveEvent.clientX);
  };
  const onUp = () => {
    workbench.classList.remove('is-resizing');
    inspectorResizer.removeEventListener('pointermove', onMove);
    inspectorResizer.removeEventListener('pointerup', onUp);
    inspectorResizer.removeEventListener('pointercancel', onUp);
  };
  inspectorResizer.addEventListener('pointermove', onMove);
  inspectorResizer.addEventListener('pointerup', onUp);
  inspectorResizer.addEventListener('pointercancel', onUp);
});

inspectorResizer.addEventListener('dblclick', () => {
  workbench.style.removeProperty('--inspector-w');
  try {
    localStorage.removeItem('sqlgen.inspectorWidth');
  } catch {}
  applyInspectorSize('normal');
});

window.addEventListener('resize', () => {
  const savedW = Number(localStorage.getItem('sqlgen.inspectorWidth'));
  if (savedW && window.innerWidth > 1279) {
    setCustomInspectorWidth(savedW);
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && inspectorSizeMode === 'maximized') {
    applyInspectorSize('normal');
  }
});

function exportDiagramSvg() {
  if (!lastRenderedSvg) return;
  downloadBlob(lastRenderedSvg, `${normalizeName(store.data.databaseName) || 'diagrama'}-er.svg`, 'image/svg+xml;charset=utf-8');
  showToast('Diagrama ER exportado em SVG.', 'success');
}

$('#exportSvgBtn').addEventListener('click', exportDiagramSvg);
$('#miniExportSvgBtn').addEventListener('click', exportDiagramSvg);

/* Undo / Redo */
function syncSelectionAfterHistory() {
  clearTimeout(textCommitTimer);
  selectedId = store.table(selectedId)?.id || store.data.tables[0]?.id || null;
  render();
}

$('#undoBtn').addEventListener('click', () => {
  store.undo();
  syncSelectionAfterHistory();
});

$('#redoBtn').addEventListener('click', () => {
  store.redo();
  syncSelectionAfterHistory();
});

document.addEventListener('keydown', e => {
  if (document.activeElement?.id === 'tableFilter') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) store.redo();
    else store.undo();
    syncSelectionAfterHistory();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    store.redo();
    syncSelectionAfterHistory();
  }
});

/* Import / Export */
$('#importSqlBtn').addEventListener('click', () => $('#sqlFileInput').click());

$('#sqlFileInput').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const project = parseSQL(await file.text());
    if (!project.tables.length) throw Error('Nenhum CREATE TABLE compatível foi encontrado.');
    flushSnapshotCommit();
    clearTableFilter();
    const hadPreviousTables = store.data.tables.length > 0;
    store.data = project;
    store.setBaseline(JSON.parse(JSON.stringify(project)));
    selectedId = project.tables[0]?.id || null;
    store.emit(hadPreviousTables);
    render();
    showToast(
      `${project.tables.length} tabela(s) importada(s) como referência de migração.`,
      'success',
      hadPreviousTables
        ? {
            actionLabel: 'Desfazer',
            onAction: () => {
              store.undo();
              syncSelectionAfterHistory();
            }
          }
        : {}
    );
  } catch (error) {
    console.error(error);
    showToast('Não foi possível importar este SQL. Aceita CREATE TABLE, PK, UNIQUE e FOREIGN KEY.', 'error');
  }
  e.target.value = '';
});

const projectMenu = $('#projectMenu');
document.addEventListener('click', e => {
  if (projectMenu.open && !projectMenu.contains(e.target)) projectMenu.open = false;
});

$('#exportBtn').addEventListener('click', () => {
  projectMenu.open = false;
  flushSnapshotCommit();
  downloadBlob(
    JSON.stringify(store.data, null, 2),
    `${normalizeName(store.data.databaseName || store.data.projectName) || 'projeto'}.json`,
    'application/json'
  );
  showToast('Projeto JSON exportado.', 'success');
});

$('#importBtn').addEventListener('click', () => {
  projectMenu.open = false;
  $('#fileInput').click();
});

$('#clearSchemaBtn').addEventListener('click', () => {
  projectMenu.open = false;
  if (!store.data.tables.length) {
    showToast('O esquema já está vazio.');
    return;
  }
  flushSnapshotCommit();
  clearTableFilter();
  store.data = fresh();
  store.setBaseline(null);
  selectedId = null;
  store.emit(true);
  render();
  showToast('Esquema limpo.', 'default', {
    actionLabel: 'Desfazer',
    onAction: () => {
      store.undo();
      syncSelectionAfterHistory();
    }
  });
});

$('#fileInput').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || !Array.isArray(parsed.tables) || parsed.tables.some(t => !t || typeof t !== 'object' || !Array.isArray(t.columns))) {
      throw Error('Formato inválido');
    }
    flushSnapshotCommit();
    clearTableFilter();
    const hadPreviousTables = store.data.tables.length > 0;
    parsed.tables = parsed.tables.map(t => ({
      ...t,
      id: t.id || uid(),
      engine: t.engine || 'InnoDB',
      charset: t.charset || 'utf8mb4',
      columns: t.columns.map(c => ({ ...c, id: c.id || uid() })),
      foreignKeys: (t.foreignKeys || []).map(f => ({ ...f, id: f.id || uid() }))
    }));
    store.data = { ...fresh(), ...parsed };
    store.setBaseline(null);
    selectedId = store.data.tables[0]?.id || null;
    store.emit(hadPreviousTables);
    render();
    showToast(
      'Projeto JSON importado com sucesso.',
      'success',
      hadPreviousTables
        ? {
            actionLabel: 'Desfazer',
            onAction: () => {
              store.undo();
              syncSelectionAfterHistory();
            }
          }
        : {}
    );
  } catch {
    showToast('Arquivo JSON inválido. Verifique o formato do projeto.', 'error');
  }
  e.target.value = '';
});

/* Initial Hydration */
let savedView = 'builder';
let savedInspector = 'sql';
let savedSize = 'normal';
try {
  const v = sessionStorage.getItem('sqlgen.activeView');
  if (viewButtons.some(btn => btn.dataset.view === v)) savedView = v;
  const i = sessionStorage.getItem('sqlgen.activeInspector');
  if (inspectorButtons.some(btn => btn.dataset.inspector === i)) savedInspector = i;
  const s = sessionStorage.getItem('sqlgen.inspectorSize');
  if (['normal', 'wide', 'maximized'].includes(s)) savedSize = s;
  const w = Number(localStorage.getItem('sqlgen.inspectorWidth'));
  if (w && window.innerWidth > 1279) setCustomInspectorWidth(w);
} catch {}

activateView(savedView);
activateInspector(savedInspector);
applyInspectorSize(savedSize);

store.subscribe(() => {
  updateHistoryButtons();
});

render();
