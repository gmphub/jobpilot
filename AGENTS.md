# Regras compartilhadas entre agentes

Estas regras se aplicam a qualquer agente que trabalhe neste repositório, independentemente da interface, navegador ou sessão usada.

## Skills compartilhadas são obrigatórias

Antes de planejar ou executar uma tarefa, inspecione `skills/` e leia o `SKILL.md` de cada skill cujo gatilho corresponda ao pedido. A skill compartilhada não é apenas documentação: seu workflow, validações e critérios de conclusão são obrigatórios. Use também skills globais da plataforma quando forem aplicáveis.

Para auditorias, correções ou deploys envolvendo estado entre navegadores, autenticação, Firebase, PWA, pipeline, preferências persistentes ou erros de sincronização, leia e siga:

- `skills/cross-browser-app-audit/SKILL.md`
- `skills/cross-browser-app-audit/references/runtime-checklist.md` durante a validação runtime

Não pule a skill porque a mudança parece pequena ou porque testes estáticos já passam. A validação deve incluir runtime real quando o pedido envolver comportamento de sistema, autenticação ou sincronização.

## Atualização das skills

Ao melhorar uma skill compartilhada, siga `/skill-creator`: mantenha `SKILL.md` conciso, atualize referências necessárias, valide a skill e sincronize a cópia versionada no repositório. Não crie uma segunda versão com outro nome sem necessidade.

## Coordenação pelo GitHub Project

Antes de iniciar qualquer tarefa de implementação, correção, teste ou deploy, consulte o painel oficial do projeto: https://github.com/users/gmphub/projects/4/views/1. Use o painel para verificar itens em andamento, dependências e alterações já em curso; não inicie trabalho paralelo que possa duplicar ou conflitar com um item ativo.

Depois de uma mudança ser validada e permanente, atualize o item correspondente no painel com o status correto e referências ao issue, PR, commit, workflow ou limitação relevante. Se não existir item correspondente, registre a mudança no painel de forma rastreável antes do handoff. A atualização do painel faz parte da conclusão da tarefa, não é uma etapa opcional de documentação.

## Evidência e entrega

Registre no relatório do projeto os sintomas reproduzidos, correções, testes, commit, workflows e validação pós-deploy. Não declare sucesso apenas pela compilação. Preserve a distinção entre uma ação externa feita pelo usuário e um registro manual feito pelo aplicativo.
