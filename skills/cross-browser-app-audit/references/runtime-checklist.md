# Checklist de validação runtime

Use esta matriz para registrar evidência, não como substituto do teste.

| Área | Ação | Evidência esperada |
|---|---|---|
| Autenticação | Abrir app publicado | Conta correta, backend conectado |
| Sync inicial | Esperar após login/reload | `Synced`, sem erro persistente |
| Estado do usuário | Alterar status/candidatura | UI muda, `Saving` transitório, depois `Synced` |
| Persistência | Recarregar a mesma URL | Estado permanece |
| Preferência | Alternar tema | Aparência muda e escolha permanece após reload |
| Concorrência | Alterar em cliente A e observar B | B converge sem apagar alteração mais nova |
| Feed | Reexecutar scan | Status do usuário não é revertido por dados de fonte |
| Pipeline | Abrir Pipeline | Registro está na coluna/status correto |
| ATS tracker | Submeter formulário real ou simulado | Evento `submit` cria retorno/registro, respeitando aprovação |
| Backend | Inspecionar documento/regras/logs | Envelope válido, caminho correto, sem erro de permissão |
| Deploy | Abrir URL após workflow verde | Bundle novo, service worker atualizado ou reload aplicado |

## Registro mínimo

Anote a data, URL, conta/UID (sem segredos), navegador, commit, PR, workflow de qualidade, workflow de deploy, estado inicial, ação executada, mensagens observadas e estado após reload. Diferencie claramente: “ação externa concluída pelo usuário e registrada manualmente” de “ação enviada pelo produto”.

## Diagnóstico rápido

Se a UI muda mas outro cliente não: confira se o campo está no payload, se o merge preserva o campo e se a gravação termina no documento esperado. Se o tema reverte: confira timestamp de mutação e se um snapshot antigo aplica `remote wins`. Se aparece `Sync error` durante conflito: confira retry/backoff, `failed-precondition`/`aborted` e snapshots pendentes. Se o Pipeline não muda: confira a ação do store, o ID do job, o evento `submit`/tracker e a persistência do status.
