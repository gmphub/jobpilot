---
name: cross-browser-app-audit
description: Auditoria, correção e publicação de aplicações web com estado compartilhado entre navegadores. Use quando houver relatos de dados divergentes, erros de sincronização, preferências que revertem, ações autenticadas que não persistem, falhas de pipeline ou necessidade de validar um deploy real em navegador autenticado.
---

# Auditoria cross-browser de aplicações web

Use este workflow para investigar aplicações com estado local + backend compartilhado, especialmente React/Zustand/Firebase, sem declarar sucesso apenas porque os testes estáticos passaram.

## Princípios

- Reproduza o sintoma em runtime antes de escolher a correção.
- Trate cada navegador como um cliente concorrente do mesmo documento compartilhado.
- Diferencie estado de fonte (jobs recebidos, scans) de estado do usuário (status, candidatura, notas, tema).
- Preserve a ação explícita do usuário; nunca envie candidatura externa automaticamente sem aprovação.
- Não conclua antes de validar o bundle publicado, a sessão autenticada, a persistência após reload e o status de sincronização.

## Workflow obrigatório

1. **Preparar contexto e acesso**
   - Leia as skills de GitHub, atribuição Git e qualquer skill de navegador/website aplicável.
   - Confirme repositório, branch, ambiente, projeto backend, URL publicada e conta autenticada.
   - Leia o código do store, serialização de backup, cliente de sync, componentes da ação relatada e testes existentes.
   - Preserve evidências em um relatório de validação versionado; não confie somente no histórico da conversa.

2. **Reproduzir os sintomas reais**
   - Abra o app publicado na sessão autenticada.
   - Teste a ação original no caminho exato: Dashboard/feed → confirmação → mudança visual → indicador de sync → reload.
   - Teste preferências persistentes, como dark mode, antes e depois de reload.
   - Teste uma ação que altere o pipeline e verifique a página de Pipeline.
   - Capture mensagens `Saving`, `Synced`, `Sync error`, contadores, status e nomes dos registros. Se múltiplas sessões autenticadas estiverem disponíveis, altere em uma e observe as outras.
   - Se uma ação foi feita externamente pelo usuário e o produto tem registro manual, registre-a através do fluxo aprovado do app; isso registra o fato, não simula o envio externo.

3. **Diagnosticar a divergência**
   - Verifique se o componente chama a ação correta no contexto correto; não dependa de eventos globais cujo listener exista apenas em uma página.
   - Verifique se o payload compartilhado inclui o campo, se a persistência local o retém e se o merge remoto não o descarta.
   - Para campos concorrentes, exija evidência de mutação (`updatedAt`, `userStateUpdatedAt`, timeline ou equivalente). Não use “remote wins” indiscriminado.
   - Separe campos de fonte de campos gerenciados pelo usuário e faça merge por entidade/campo.
   - Ignore snapshots Firestore com `metadata.hasPendingWrites` para evitar loops de gravação.
   - Use comparação canônica determinística, excluindo `undefined` e ordenando chaves.
   - Diferencie erros transitórios de backend/conectividade de erros permanentes; transientes devem reconectar e tentar novamente.
   - Audite PWA/service worker quando o navegador parece usar bundle antigo; valide `Update available`, cache e reload.

4. **Implementar correções pequenas e testáveis**
   - Corrija a origem da ação, não apenas o texto ou o contador.
   - Para preferências compartilhadas, inclua um carimbo de mutação e resolva pelo mais recente; mescle mapas parciais para não perder preferências independentes.
   - Para candidatura/pipeline, cubra tanto o evento nativo `submit` quanto cliques em botões de envio, com fallback quando popup for bloqueado.
   - Para transações concorrentes, use retry com backoff limitado e mantenha estado pendente enquanto a tentativa é automática.
   - Nunca confunda “abrir formulário” com “enviar formulário”; mantenha approval gate e confirmação humana.

5. **Validar antes de publicar**
   - Execute typecheck, testes de lógica/merge/persistência e build de produção.
   - Adicione regressão para cada sintoma: estado aplicado não revertido por scan, tema novo não revertido por browser antigo, candidatura presente no Pipeline, retry de contenção.
   - Inspecione o diff e o status Git. Faça commit somente quando autorizado, seguindo a atribuição exigida.
   - Abra PR; aguarde quality gates reais. Não faça merge enquanto checks estiverem ausentes ou pendentes.

6. **Publicar e validar o deploy real**
   - Faça merge somente após CI verde e aguarde o workflow de Pages/hosting.
   - Abra a URL publicada na sessão autenticada, valide o indicador `Synced`, reproduza a ação e recarregue.
   - Confirme que o tema permanece correto, que o registro aparece no Pipeline e que o item não reaparece no feed quando deveria estar oculto.
   - Se outras sessões estiverem disponíveis, valide convergência cruzada; caso contrário, valide o documento backend e registre explicitamente a limitação.
   - Registre PR, commit, URLs dos workflows, conta/teste, sintomas reproduzidos, resultado pós-deploy e limitações.

## Critérios de conclusão

Só declare concluído quando todos forem verdadeiros: os testes de código passam; o CI do PR passa; o deploy publicado passa; o caminho autenticado real foi exercitado; o estado correto sobrevive ao reload; o indicador termina em `Synced` ou em estado offline explicitamente esperado; e o relatório contém links e evidências reproduzíveis.

Se houver erro de sync persistente, não o oculte com um rótulo visual. Mostre a causa acionável, preserve a alteração local para retry e investigue regras, autenticação, tamanho do payload, concorrência, versão do envelope e conectividade.

## Referência opcional

Leia [runtime-checklist.md](references/runtime-checklist.md) durante a validação manual ou quando precisar de uma matriz de evidências. Não carregue a referência para tarefas que sejam apenas revisão de código.
