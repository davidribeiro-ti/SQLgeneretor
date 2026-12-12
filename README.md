# SQLgen

Aplicação web local para modelagem visual de esquemas MySQL, geração de scripts DDL (MySQL 8+), visualização em Diagrama ER e criação de migrações (`ALTER TABLE`), executada diretamente no navegador sem backend.

## Visão geral

O SQLgen organiza a modelagem de banco de dados em uma área de trabalho de três painéis:

1. **Explorador de tabelas:** lista lateral com busca, contagem de colunas e chaves estrangeiras, além de modelos iniciais prontos (Blog, Loja virtual e CRM).
2. **Editor de estrutura:** configuração de nome da tabela, engine, charset, colunas, restrições e relacionamentos.
3. **Painel de saída:** visualização em tempo real do SQL DDL, do Diagrama ER e das migrações, com ajuste livre de largura e modo em tela cheia.

Todos os estilos são autossuficientes em CSS puro e os dados ficam salvos localmente no navegador (`localStorage`).

## Funcionalidades

- **Modelagem de tabelas e colunas:** definição de nome, engine (`InnoDB`, `MyISAM`, `MEMORY`, `ARCHIVE`), charset (`utf8mb4`, `utf8`, `latin1`, `ascii`), tipos MySQL, tamanho/precisão, valor `DEFAULT`, reordenação, duplicação e atalhos para colunas comuns (`VARCHAR`, `DECIMAL`, `BOOLEAN`, `created_at`/`updated_at` e coluna de chave estrangeira).
- **Restrições de coluna:** controle direto para `PK`, `NN` (`NOT NULL`), `AI` (`AUTO_INCREMENT`), `UQ` (`UNIQUE`) e `UN` (`UNSIGNED`), bloqueando combinações incompatíveis com o tipo de dado.
- **Chaves estrangeiras:** vínculo entre coluna local e chave primária de outra tabela com configuração de `ON DELETE` / `ON UPDATE`, alinhamento automático de tipo com a PK de destino e ajuste rápido para colunas anuláveis quando necessário.
- **Geração e validação de DDL:** script MySQL 8+ atualizado conforme você edita, com nome de banco configurável, realce de sintaxe, numeração de linhas, lista de problemas de validação, cópia e download `.sql`.
- **Diagrama ER interativo:** visualização das tabelas e relacionamentos no painel lateral ou no modo Apresentação ER em tela cheia, com zoom de 60% a 240%, seleção de tabelas por clique e exportação em `.svg`.
- **Migrações de esquema:** importação de um arquivo `.sql` de referência (suportando chaves estrangeiras inline e via `ALTER TABLE`) para gerar automaticamente o script de diferenças (`CREATE`, `ALTER` e `DROP`).
- **Histórico e backup:** desfazer e refazer (`Ctrl+Z` / `Ctrl+Y`), salvamento automático local, importação/exportação de projetos em `.json` e opção para limpar o esquema com recuperação rápida.

## Atalhos

| Ação | Atalho |
| --- | --- |
| Criar nova coluna (com foco no nome ou default) | `Enter` |
| Desfazer / Refazer | `Ctrl+Z` / `Ctrl+Y` (ou `Ctrl+Shift+Z`) |
| Sair do modo tela cheia do painel de saída | `Esc` |
| Navegar entre abas focadas | Setas esquerda/direita, `Home`, `End` |
| Restaurar largura padrão do painel de saída | Duplo clique na divisória |

## Estrutura do projeto

```text
SQLgeneretor/
├── index.html
├── package.json
├── README.md
└── src/
    ├── css/
    │   └── styles.css          # Estilos e layout responsivo
    └── js/
        ├── app.js              # Interface, editor, diagrama ER e interações
        ├── utils.js            # Tipos SQL, normalização e utilitários
        ├── data/
        │   └── SchemaStore.js  # Estado, persistência local e histórico
        └── domain/
            ├── schema.js       # Geração de DDL, validação e migrações
            └── sql-importer.js # Importação de CREATE TABLE e FOREIGN KEY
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
   ```
   Ou com Python diretamente:
   ```bash
   python -m http.server 8000
   ```
3. Abra `http://localhost:8000` no navegador.

Para verificar a sintaxe dos módulos JavaScript:

```bash
npm run check
```
