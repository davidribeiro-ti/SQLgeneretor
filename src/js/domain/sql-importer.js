import { fresh, uid } from '../utils.js';

function splitSQLParts(text) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) {
        if (text[i + 1] === quote) {
          i++;
          continue;
        }
        quote = '';
      }
      continue;
    }
    if (ch === '`' || ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (text.slice(start).trim()) parts.push(text.slice(start).trim());
  return parts;
}

function readCreateBlocks(sql) {
  const blocks = [];
  const re = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:`([^`]+)`|([\w$]+))\s*\(/gi;
  let m;
  while ((m = re.exec(sql))) {
    const name = m[1] || m[2];
    const open = re.lastIndex - 1;
    let depth = 0;
    let quote = '';
    for (let i = open; i < sql.length; i++) {
      const ch = sql[i];
      if (quote) {
        if (ch === '\\') {
          i++;
          continue;
        }
        if (ch === quote) {
          if (sql[i + 1] === quote) {
            i++;
            continue;
          }
          quote = '';
        }
        continue;
      }
      if (ch === '`' || ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')' && --depth === 0) {
        const semi = sql.indexOf(';', i);
        blocks.push({
          name,
          body: sql.slice(open + 1, i),
          tail: sql.slice(i + 1, semi < 0 ? sql.length : semi)
        });
        re.lastIndex = i + 1;
        break;
      }
    }
  }
  return blocks;
}

function unquoteIdentifier(s) {
  return String(s || '')
    .trim()
    .replace(/^`|`$/g, '')
    .replace(/``/g, '`');
}

export function parseSQL(sql) {
  const db = (sql.match(/(?:CREATE\s+DATABASE(?:\s+IF\s+NOT\s+EXISTS)?|USE)\s+`?([\w$]+)`?/i) || [])[1] || 'imported_schema';
  const project = { ...fresh(), projectName: 'SQL importado', databaseName: db, tables: [] };
  const pending = [];

  for (const block of readCreateBlocks(sql)) {
    const table = {
      id: uid(),
      name: block.name,
      engine: (block.tail.match(/ENGINE\s*=\s*([\w]+)/i) || [])[1] || 'InnoDB',
      charset: (block.tail.match(/(?:DEFAULT\s+)?CHARSET\s*=\s*([\w]+)/i) || [])[1] || 'utf8mb4',
      columns: [],
      foreignKeys: []
    };
    const uniques = [];

    for (const part of splitSQLParts(block.body)) {
      let m;
      if ((m = part.match(/^PRIMARY\s+KEY\s*\(([^)]+)\)/i))) {
        for (const name of m[1].split(',').map(unquoteIdentifier)) {
          const c = table.columns.find(x => x.name.toLowerCase() === name.toLowerCase());
          if (c) {
            c.pk = true;
            c.notNull = true;
          }
        }
        continue;
      }
      if ((m = part.match(/^UNIQUE(?:\s+(?:KEY|INDEX)\s+`?[^\s(]+`?)?\s*\(([^)]+)\)/i))) {
        uniques.push(...m[1].split(',').map(unquoteIdentifier));
        continue;
      }
      if ((m = part.match(/(?:CONSTRAINT\s+`?([^`\s]+)`?\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+`?([^`\s(]+)`?\s*\(([^)]+)\)([\s\S]*)/i))) {
        pending.push({
          table,
          column: unquoteIdentifier(m[2].split(',')[0]),
          refTable: unquoteIdentifier(m[3]),
          refColumn: unquoteIdentifier(m[4].split(',')[0]),
          tail: m[5],
          constraintName: m[1] || ''
        });
        continue;
      }
      if (/^(?:KEY|INDEX|FULLTEXT|SPATIAL|CONSTRAINT|CHECK)\b/i.test(part)) continue;

      m = part.match(/^\s*(`(?:``|[^`])+`|[\w$]+)\s+([A-Za-z]+)(?:\s*\(([^()]*)\))?([\s\S]*)$/);
      if (!m) continue;
      const rest = m[4] || '';
      const type = m[2].toUpperCase();
      let def = '';
      const dm = rest.match(/\bDEFAULT\s+('(?:''|[^'])*'|"(?:""|[^"])*"|[^\s,]+)/i);
      if (dm) def = /^['"]/.test(dm[1]) ? dm[1].slice(1, -1).replace(/''/g, "'") : dm[1];

      table.columns.push({
        id: uid(),
        name: unquoteIdentifier(m[1]),
        type,
        length: m[3] || '',
        pk: /\bPRIMARY\s+KEY\b/i.test(rest),
        notNull: /\bNOT\s+NULL\b/i.test(rest),
        autoIncrement: /\bAUTO_INCREMENT\b/i.test(rest),
        unique: /\bUNIQUE\b/i.test(rest),
        unsigned: /\bUNSIGNED\b/i.test(rest),
        default: def
      });
    }

    for (const name of uniques) {
      const c = table.columns.find(x => x.name.toLowerCase() === name.toLowerCase());
      if (c) c.unique = true;
    }
    project.tables.push(table);
  }

  const alterFkRe = /ALTER\s+TABLE\s+(?:`([^`]+)`|([\w$]+))\s+ADD\s+(?:CONSTRAINT\s+(?:`([^`]+)`|([\w$]+))\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+(?:`([^`]+)`|([\w$]+))\s*\(([^)]+)\)([^;]*)/gi;
  let am;
  while ((am = alterFkRe.exec(sql))) {
    const tableName = unquoteIdentifier(am[1] || am[2]);
    const table = project.tables.find(t => t.name.toLowerCase() === tableName.toLowerCase());
    if (!table) continue;
    pending.push({
      table,
      constraintName: unquoteIdentifier(am[3] || am[4] || ''),
      column: unquoteIdentifier(am[5].split(',')[0]),
      refTable: unquoteIdentifier(am[6] || am[7]),
      refColumn: unquoteIdentifier(am[8].split(',')[0]),
      tail: am[9] || ''
    });
  }

  for (const rel of pending) {
    const source = rel.table.columns.find(c => c.name.toLowerCase() === rel.column.toLowerCase());
    const target = project.tables.find(t => t.name.toLowerCase() === rel.refTable.toLowerCase());
    const ref = target?.columns.find(c => c.name.toLowerCase() === rel.refColumn.toLowerCase());
    if (!source || !target || !ref || !ref.pk) continue;
    rel.table.foreignKeys.push({
      id: uid(),
      constraintName: rel.constraintName,
      columnId: source.id,
      refTableId: target.id,
      onDelete: (rel.tail.match(/ON\s+DELETE\s+(CASCADE|RESTRICT|SET\s+NULL|NO\s+ACTION)/i) || [])[1]?.toUpperCase() || 'RESTRICT',
      onUpdate: (rel.tail.match(/ON\s+UPDATE\s+(CASCADE|RESTRICT|SET\s+NULL|NO\s+ACTION)/i) || [])[1]?.toUpperCase() || 'RESTRICT'
    });
  }

  return project;
}
