export   const TYPES=['INT','BIGINT','SMALLINT','TINYINT','VARCHAR','CHAR','TEXT','MEDIUMTEXT','LONGTEXT','DECIMAL','FLOAT','DOUBLE','DATE','DATETIME','TIMESTAMP','TIME','BOOLEAN','JSON','BLOB'];
export   const esc=(s='')=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export   const ident=s=>'`'+String(s||'').replace(/`/g,'``')+'`';
export   const uid=()=>crypto.randomUUID?crypto.randomUUID():'id-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);
export   const fresh=()=>({version:1,projectName:'Meu projeto',databaseName:'meu_banco',tables:[]});
export   const normalizeName=s=>String(s||'').trim().replace(/[^a-zA-Z0-9_$]/g,'_').replace(/^[^a-zA-Z_$]+/,'');
