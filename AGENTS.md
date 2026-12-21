# Regras compartilhadas entre agentes

Estas regras se aplicam a qualquer agente que trabalhe neste repositório, independentemente da interface, navegador ou sessão usada.

## Skills compartilhadas são obrigatórias

Antes de planejar ou executar uma tarefa, inspecione `skills/` e leia o `SKILL.md` de cada skill cujo gatilho corresponda ao pedido. A skill compartilhada não é apenas documentação: seu workflow, validações e critérios de conclusão são obrigatórios. Use também skills globais da plataforma quando forem aplicáveis.

Para auditorias, correções ou deploys envolvendo estado entre navegadores, autenticação, Firebase, PWA, pipeline, preferências persistentes ou erros de sincronização, leia e siga:

- `skills/cross-browser-app-audit/SKILL.md`
- `skills/cross-browser-app-audit/references/runtime-checklist.md` durante a validação runtime

Não pule a skill porque a mudança parece pequena ou porque testes estáticos já passam. A validação deve incluir runtime real quando o pedido envolver comportamento de sistema, autenticação ou sincronização.

## Execução autônoma é obrigatória (2026-12-21)

Para qualquer tarefa de várias etapas (desenvolvimento, auditorias, correções, acompanhamento de board/issues/PRs do GitHub Project 4), leia e siga `skills/autonomous-execution/SKILL.md` antes de começar. Nunca encerre um turno apenas para dar status ou pedir decisões de rotina: reconstrua o estado atual, avance todo o trabalho alcançável dentro do escopo autorizado, verifique antes de declarar pronto e registre um handoff antes do contexto acabar. Esta preferência não concede autoridade nova — permissões, segurança e restrições do projeto prevalecem. Nunca envie candidatura sem autorização explícita; mantenha a entrevista de voz da Rise adiada até o usuário retomar; preserve o perfil de runner separado e os dados ao vivo do workspace.

## Verificação visual é obrigatória (2026-12-11)

Nenhuma correção pode ser declarada pronta com base apenas em código, testes ou CI. Antes de dizer "pronto", o agente deve abrir o app publicado em navegador real, executar a ação do usuário e ver o resultado com os próprios olhos — ou dizer explicitamente que a verificação está pendente. Registre no `skills/visual-verify/SKILL.md` ou siga-o em toda tarefa com resultado visível. Nunca chame de sucesso algo que não foi visto funcionando.

## Atualização das skills

Ao melhorar uma skill compartilhada, siga `/skill-creator`: mantenha `SKILL.md` conciso, atualize referências necessárias, valide a skill e sincronize a cópia versionada no repositório. Não crie uma segunda versão com outro nome sem necessidade.

## Coordenação pelo GitHub Project

Antes de iniciar qualquer tarefa de implementação, correção, teste ou deploy, consulte o painel oficial do projeto: https://github.com/users/gmphub/projects/4/views/1. Use o painel para verificar itens em andamento, dependências e alterações já em curso; não inicie trabalho paralelo que possa duplicar ou conflitar com um item ativo.

Depois de uma mudança ser validada e permanente, atualize o item correspondente no painel com o status correto e referências ao issue, PR, commit, workflow ou limitação relevante. Se não existir item correspondente, registre a mudança no painel de forma rastreável antes do handoff. A atualização do painel faz parte da conclusão da tarefa, não é uma etapa opcional de documentação.

## Evidência e entrega

Registre no relatório do projeto os sintomas reproduzidos, correções, testes, commit, workflows e validação pós-deploy. Não declare sucesso apenas pela compilação. Preserve a distinção entre uma ação externa feita pelo usuário e um registro manual feito pelo aplicativo.

## Identity of agents (added 2026-12-09, OpenCode session)

Agents working on this repository must set (or keep) a repo-local git identity that identifies them, so `git log` distinguishes agent work from the owner's commits. As of 2026-12-09:

- **Manus** (`dev-agent@manus.ai`) — co-master agent, author of the Firebase-sync migration and RSS source fixes.
- **Inkling (OpenCode)** (`inkling-opencode@users.noreply.github.com`) — this session's agent; set locally with `git config --local user.name/email`. Commits from this machine now carry this identity.
- **gmphub** — the owner; merges/approvals via his token. Agent PRs appear as `gmphub` until a dedicated bot account exists.
- GitHub Dependabot and GitHub Actions act as themselves.

Do not overwrite these local identities; check `git config --local user.name` before committing and report if it is missing or wrong. If a bot account is created later, update this section, `HANDOFF.md`, and the push credentials (not just git config) — the board only shows GitHub-side identities for actions attributed to accounts.
