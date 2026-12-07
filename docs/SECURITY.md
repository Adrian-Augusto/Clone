# Segurança

Resumo do que está implementado e **onde** (todos os itens têm testes automatizados em `backend/tests`).

## Entrada e SSRF — `utils/ssrf.ts`

- A API **nunca busca uma URL arbitrária**: só aceita `https`/`http` (promovido a `https`) cujo domínio seja `tiktok.com`, `instagram.com` ou `instagr.am` (ou subdomínio exato). `tiktok.com.evil.com`, `eviltiktok.com`, `user@host`, portas fora de 80/443, credenciais na URL, IP literal (decimal, hexadecimal, `127.1`, IPv6, IPv4 mapeado) e `localhost`/`.local`/`.internal` são recusados.
- Links curtos exigem seguir redirecionamentos: isso é feito **manualmente**, no máximo 5 saltos; cada salto reaplica todas as regras acima e resolve o DNS.
- O DNS é verificado: se **qualquer** endereço resolvido for privado, loopback, link-local (inclui `169.254.169.254`, metadados de nuvem), CGNAT, multicast, reservado, ULA IPv6 etc., a requisição é bloqueada. Para fechar a janela de *DNS rebinding*, o cliente HTTP também valida o IP **no momento da conexão**.
- Observação honesta: depois da URL validada, quem faz as requisições de mídia é o `yt-dlp`, que segue os links de CDN fornecidos pela própria plataforma. Esses endereços não vêm do usuário. Para endurecer ainda mais em produção, rode o worker em uma rede Docker sem acesso a sub-redes internas (regras de firewall de saída para `10/8`, `172.16/12`, `192.168/16`, `169.254/16`).

## Execução de processos — `utils/safeExec.ts`

- `child_process.spawn` com `shell: false` e argumentos em *array*: nada do usuário é interpretado por shell (testado com `; echo`, `$(…)`, crases).
- URL passada ao `yt-dlp` após `--` (impede que vire opção). A qualidade só aceita `best` ou `NNNp` (regex) e vira um seletor controlado por nós.
- Ambiente mínimo para o processo filho (sem herdar segredos do servidor), timeout, limite de saída em memória e grupo de processos próprio: ao cancelar/expirar, o grupo inteiro é encerrado (inclui `ffmpeg` iniciado pelo `yt-dlp`).
- Nomes de arquivos intermediários são fixos (`source.%(ext)s`); o nome mostrado ao usuário é sanitizado (`utils/sanitize.ts`) e nunca usado como caminho.

## Arquivos — `services/mediaProcessor.ts`, `storage/`

- Assinatura real do arquivo (MP4/Matroska/MPEG-TS) é verificada pelos bytes iniciais, não pela extensão; o `ffprobe` valida streams, dimensões e duração; o `ffmpeg -xerror` percorre todos os pacotes para detectar truncamento. Arquivo vazio, texto disfarçado, bytes aleatórios e truncado são recusados (testado).
- Limites de tamanho (`MAX_FILE_SIZE_MB`, também passado ao `yt-dlp`) e de duração.
- Diretório temporário por job com permissão `0700`; chaves de armazenamento validadas por regex e `path.relative` contra *path traversal*.
- Expiração automática (`FILE_TTL_MINUTES`), varredura de pastas órfãs, jobs travados marcados como falha.
- Entrega: link temporário assinado com HMAC-SHA256 (`FILE_URL_SECRET`), comparação em tempo constante; S3 usa URL pré-assinada de 5 min e criptografia no servidor (SSE-S3).

## Credenciais e privacidade

- **Não são armazenados cookies, tokens ou credenciais de redes sociais.** Conteúdo privado/que exige login é recusado (`CONTENT_PRIVATE`/`LOGIN_REQUIRED`); Stories do Instagram também. Não há tentativa de contornar autenticação, CAPTCHA, DRM ou bloqueios; marcas d'água e *fingerprints* não são alterados.
- O app não contém segredos: só a URL pública da API. O `X-Device-Id` é anônimo.
- Logs estruturados (pino) não registram corpo nem *query string* (que contém assinaturas) e mascaram `authorization`, `cookie` e `token`.
- Erros técnicos nunca chegam ao usuário: a API devolve mensagens fixas por código.

## Contas, sessões e cota (versão web)

- **Senhas:** `scrypt` (N=2^15, r=8, p=1) com sal aleatório por conta, comparação em tempo constante. Mínimo de 10 caracteres. Login responde igual para e-mail inexistente e senha errada e gasta o mesmo tempo nos dois casos.
- **Sessão:** token aleatório de 256 bits entregue só em cookie `HttpOnly; Secure; SameSite=Strict` (nome `__Host-inovis_sid`, sem `Domain`). No banco fica apenas o SHA-256 do token. Sair apaga a sessão no servidor; "sair de todos os aparelhos" e a troca de senha derrubam as demais sessões.
- **CSRF:** qualquer requisição que altere dados exige o cabeçalho `Origin` igual ao endereço público do serviço (inclusive cadastro e login).
- **Força bruta:** limite por e-mail (5 falhas em 15 min) e por IP, mais o limitador geral.
- **Nada do front é confiável:** quem está logado usa sempre a identidade da conta decidida pelo servidor; o cabeçalho `x-device-id` é ignorado. Um aparelho anônimo não pode assumir a identidade de uma conta (prefixo `acct-` reservado). A cota diária e o plano são conferidos no servidor, inclusive contra pedidos simultâneos.
- **HTTPS obrigatório:** em produção, sem HTTPS (`PUBLIC_BASE_URL` com `http:`) cadastro e login ficam desligados.
- **Página web:** Content-Security-Policy restritiva (`script-src 'self'`, sem scripts ou estilos inline), `frame-ancestors 'none'`, sem cookies de rastreamento nem de terceiros.
- **Pagamento (Mercado Pago):** o plano Pro só é liberado depois de consultar a API do Mercado Pago com o nosso token; o corpo do webhook nunca é confiado. Com `MP_WEBHOOK_SECRET`, a assinatura `x-signature` (HMAC-SHA256) também é validada. Nenhum dado de cartão passa pelo nosso servidor.
- Limite conhecido: não há confirmação de e-mail nem recuperação de senha por e-mail.

## Abuso e disponibilidade

- *Rate limiting* por IP (geral, análise e download), limite de tarefas ativas por dispositivo, fila máxima, concorrência limitada por worker, recusa de novos downloads com pouco disco, timeouts de análise e de job.
- Nginx: limite de requisições/conexões, corpo máximo de 8 KB, TLS 1.2+, HSTS, `/health/metrics` bloqueado.
- Containers: `no-new-privileges`, `cap_drop: ALL`, API com sistema de arquivos somente leitura, usuário não-root, limites de memória/CPU, rede interna (só o Nginx publica portas).

## Limitações conhecidas

- O app de celular ainda é anônimo (identificador por aparelho, 3 downloads por dia). Esse limite pode ser contornado limpando os dados do app. Os limites de contas da versão web são aplicados no servidor. Quando o app tiver login, use `ALLOW_ANONYMOUS=false`.
- A conformidade com termos de uso das plataformas e direitos autorais é responsabilidade de quem opera e de quem usa o serviço. O app avisa para baixar apenas conteúdo permitido.
- Plataformas mudam e bloqueiam com frequência; o `yt-dlp` precisa de atualizações (`scripts/update.sh`).

## Relato de vulnerabilidades

Adicione aqui o contato de segurança do seu projeto antes de publicar.
