# SQLgen

Estúdio local no navegador dedicado a um propósito único: **modelagem visual de esquemas MySQL**, geração de scripts **DDL (MySQL 8+)** em tempo real, **Diagrama ER interativo** e **migrações automáticas (`ALTER TABLE`)**.

Repositório: [github.com/davidribeiro-ti/SQLgeneretor](https://github.com/davidribeiro-ti/SQLgeneretor)

## Principais atualizações

- **Propósito único e código enxuto:** remoção de módulos fora do escopo (editor de queries, profiler CSV/Excel, histórico/favoritos e conversor), mantendo o foco total em modelagem de esquemas, DDL, diagrama ER e migrações.
- **Workbench responsivo de 3 painéis:** explorador de tabelas com filtro, editor central de estrutura e inspetor unificado à direita (**SQL DDL**, **Diagrama ER** e **Migração**).
- **Redimensionamento do painel de visualização:** arraste a borda esquerda do inspetor (duplo clique restaura o padrão) ou use os botões **Ampliar** e **Tela cheia** (`Esc` restaura), com adaptação automática do editor via CSS Container Queries (`@container`) e faixa horizontal de tabelas no mobile.
- **Visual sólido e tipografia ampliada:** cores sólidas foscas de alto contraste (sem neon, degradês ou sombras brilhantes), letras maiores em toda a interface e **CSS 100% autossuficiente** (sem dependência de CDN para estilos, funcionando totalmente offline).
- **Fluxo de construção acelerado:**
  - Reordenação de colunas (`▲`/`▼`), `Enter` para criar nova coluna com foco automático e atalhos rápidos (`+ texto`, `+ valor`, `+ flag`, `+ created_at / updated_at`, `+ coluna FK`).
  - Toggles de restrições (`PK`, `NN`, `AI`, `UQ`, `UN`) com proteção contra combinações inválidas (`UNSIGNED` apenas em tipos numéricos; `AUTO_INCREMENT` apenas em inteiros).
  - Chaves estrangeiras com **sincronização automática de tipo** com a PK de destino e correção em 1 clique para `ON DELETE SET NULL` em colunas `NOT NULL`.
- **Usabilidade e segurança:**
  - Histórico de desfazer/refazer (`Ctrl+Z` / `Ctrl+Y`) com agrupamento de digitação (1 passo por edição, em vez de 1 por caractere).
  - Importações SQL/JSON preservam o histórico de desfazer e ações destrutivas (remover tabela, importar ou limpar esquema) exibem botão **Desfazer** direto na notificação.
  - Validação de esquema com abertura automática da lista de pendências e botões acionáveis.
- **Diagrama ER e Migrações aprimorados:**
  - Zoom real do SVG (`60%` a `240%`) com reset em `100%`, modo **Apresentação ER** em tela cheia e exportação do diagrama em **`.svg`**.
  - Importador SQL com suporte a chaves estrangeiras inline e via `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY` (round-trip completo para migrações).

## Recursos

- **Construtor de tabelas e colunas:** nome, engine (`InnoDB`, `MyISAM`, `MEMORY`, `ARCHIVE`), charset (`utf8mb4`, `utf8`, `latin1`, `ascii`), tipos MySQL, tamanho/precisão, flags (`PK`, `NN`, `AI`, `UQ`, `UN`), valor `DEFAULT` e duplicação rápida.
- **Relacionamentos (FK):** seleção de coluna local, tabela destino (PK), `ON DELETE` / `ON UPDATE` e alinhamento automático de tipo.
- **Modelos iniciais na barra lateral:** inserção rápida de estruturas prontas (**Blog**, **Loja virtual** e **CRM**).
- **SQL DDL em tempo real:** nome de banco editável, realce de sintaxe, numeração de linhas, validação contínua, cópia e download `.sql`.
- **Migrações (`ALTER TABLE`):** importe um `.sql` de referência para comparar alterações (`CREATE`, `ALTER`, `DROP`), copiar ou baixar o script de migração.
- **Persistência local e backup:** salvamento automático no `localStorage` do navegador e importação/exportação completa do projeto em `.json` (além da opção **Limpar esquema** no menu `Projeto`).

## Atalhos úteis

| Ação | Atalho |
| --- | --- |
| Nova coluna (com foco no nome ou default) | `Enter` |
| Desfazer / Refazer | `Ctrl+Z` / `Ctrl+Y` (ou `Ctrl+Shift+Z`) |
| Sair do modo Tela cheia do inspetor | `Esc` |
| Navegar entre abas focadas | `←`, `→`, `Home`, `End` |
| Restaurar largura padrão do painel lateral | Duplo clique na divisória |

## Estrutura do projeto

```text
SQLgeneretor/
├── index.html
├── package.json
├── README.md
└── src/
    ├── css/
    │   └── styles.css          # Design system sólido, responsivo e offline
    └── js/
        ├── app.js              # Interface, workbench, diagrama ER e interações
        ├── utils.js            # Tipos SQL, escape, normalização e IDs
        ├── data/
        │   └── SchemaStore.js  # Estado, persistência local e undo/redo agrupado
        └── domain/
            ├── schema.js       # Geração de DDL, validação e diff de migração
            └── sql-importer.js # Parser de CREATE TABLE e ALTER TABLE FOREIGN KEY
```

## Como executar

1. Clone o repositório:
   ```bash
   git clone https://github.com/davidribeiro-ti/SQLgeneretor.git
   cd SQLgeneretor
   ```
2. Inicie um servidor HTTP local:
   ```bash
   npm start
   # ou:
   python -m http.server 8000
   ```
3. Acesse `http://localhost:8000` no navegador.

Para validar a sintaxe de todos os módulos JavaScript:

```bash
npm run check
```
