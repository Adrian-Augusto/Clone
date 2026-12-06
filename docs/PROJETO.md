PROJETO: VIDEO DOWNLOADER — APLICATIVO EXPO + API PRÓPRIA

Atue como um engenheiro de software sênior especializado em React Native, Expo, Node.js, Python, processamento multimídia e infraestrutura Linux.

Desenvolva um aplicativo completo para Android e iOS, utilizando Expo, que permita ao usuário inserir links de vídeos do TikTok e Instagram e obter arquivos de vídeo quando o download for permitido.

O objetivo é construir uma solução própria, sem depender de APIs comerciais terceirizadas de download, como RapidAPI ou serviços similares.

1. TECNOLOGIAS

Aplicativo

- React Native.
- Expo.
- TypeScript.
- Expo Router.
- Expo Clipboard.
- Expo FileSystem.
- Expo Sharing.
- Expo Media Library.
- React Native Reanimated.

Backend

- Node.js.
- Express.
- TypeScript.
- PostgreSQL.
- Python para tarefas auxiliares.
- FFmpeg e FFprobe.
- yt-dlp como ferramenta de extração compatível com as fontes permitidas.

Não utilizar NestJS, Prisma ou TypeORM.

2. PLATAFORMAS SUPORTADAS

Implementar suporte para:

- TikTok.
- Instagram Reels.
- Instagram Posts com vídeo.
- Instagram Stories somente quando houver autorização e acesso legítimo.

Criar uma arquitetura modular:

PlatformResolver

- TikTokResolver
- InstagramResolver

Cada plataforma deverá ter seu próprio módulo de processamento.

Não utilizar APIs comerciais de download de terceiros.

Priorizar mecanismos oficiais de acesso, APIs autorizadas e conteúdo que o usuário tenha permissão para baixar.

Não tentar contornar autenticação, controles de acesso, DRM, CAPTCHA ou restrições técnicas das plataformas.

3. FUNCIONALIDADES DO APLICATIVO

Tela inicial

Criar uma interface moderna, minimalista e premium.

Identidade visual:

- Fundo preto ou grafite.
- Laranja como cor de destaque.
- Branco para textos.
- Cinza para informações secundárias.
- Cantos arredondados moderados.
- Ícones modernos.
- Animações suaves.

Elementos:

- Logo do aplicativo.
- Campo para inserir link.
- Botão de colar automaticamente.
- Botão analisar vídeo.
- Histórico de downloads.
- Configurações.

Fluxo de download

1. Usuário cola um link.
2. Aplicativo identifica a plataforma.
3. Backend valida o endereço.
4. Backend verifica se o conteúdo pode ser acessado e baixado.
5. Obtém os dados disponíveis.
6. Apresenta prévia, quando permitida.
7. Usuário escolhe a qualidade disponível.
8. Processamento é executado em segundo plano.
9. Aplicativo recebe o resultado.
10. Usuário salva ou compartilha o arquivo.

Prévia do vídeo

Mostrar:

- Miniatura.
- Plataforma de origem.
- Duração.
- Resolução disponível.
- Formato.
- Tamanho estimado, quando conhecido.

Não inventar informações quando a plataforma não fornecer os dados.

Histórico

Criar histórico local e sincronizado opcionalmente.

Cada registro deverá apresentar:

- Nome ou identificação do vídeo.
- Plataforma.
- Data.
- Status.
- Tamanho.
- Opção de abrir ou compartilhar.

4. BACKEND E API PRÓPRIA

Criar API REST com os seguintes endpoints:

POST /api/v1/media/analyze

Recebe:
{
"url": "URL_DO_VIDEO"
}

Retorna:

- Identificador da análise.
- Plataforma identificada.
- Disponibilidade.
- Informações do vídeo.
- Qualidades disponíveis, quando conhecidas.

POST /api/v1/media/download

Recebe:
{
"analysisId": "ID_DA_ANALISE",
"format": "mp4",
"quality": "available_quality"
}

GET /api/v1/media/jobs/:id

Consulta o processamento.

GET /api/v1/media/jobs/:id/file

Disponibiliza o arquivo autorizado por URL temporária ou transmissão segura.

DELETE /api/v1/media/jobs/:id

Cancela ou solicita exclusão do processamento.

Implementar:

- Validação rigorosa.
- Tratamento de erros.
- Rate limiting.
- Logs estruturados.
- Limites de tamanho e duração.
- Limite de tarefas simultâneas.
- Expiração automática dos arquivos.
- Identificação de tarefas duplicadas.

5. PROCESSAMENTO DE VÍDEOS

Utilizar FFmpeg e FFprobe.

Funções:

- Inspecionar vídeos.
- Identificar codec.
- Identificar resolução.
- Identificar duração.
- Converter formatos quando necessário.
- Otimizar compatibilidade.
- Gerar miniaturas.
- Validar integridade do arquivo.

Não reprocessar vídeos desnecessariamente.

Preservar a qualidade original sempre que possível.

Não remover marcas d'água de terceiros nem modificar fingerprints para enganar sistemas de identificação de conteúdo.

6. SEGURANÇA

Essa parte é obrigatória.

Implementar:

- Proteção contra SSRF.
- Bloqueio de localhost e IPs privados.
- Bloqueio de endereços internos e metadados de nuvem.
- Validação de redirecionamentos HTTP.
- Lista permitida de domínios e plataformas.
- Limites de requisição.
- Timeout de processamento.
- Validação de MIME type e assinatura real do arquivo.
- Proteção contra arquivos malformados.
- Execução segura de processos externos.
- Nunca utilizar shell commands concatenando entradas do usuário.
- Sanitização de nomes de arquivos.
- Isolamento de diretórios temporários.
- Exclusão automática de arquivos expirados.
- Não armazenar cookies ou credenciais de redes sociais.

Não permitir que usuários enviem URLs arbitrárias para o servidor buscar qualquer conteúdo.

7. ARMAZENAMENTO

Desenvolver inicialmente com armazenamento temporário local.

Preparar arquitetura compatível com:

- AWS S3.
- Armazenamento local.
- URLs temporárias de acesso.

Excluir automaticamente arquivos após o prazo configurado.

Não armazenar permanentemente vídeos sem necessidade.

8. INFRAESTRUTURA

Preparar o projeto para hospedagem em VPS Linux Ubuntu.

Fornecer:

- Dockerfile.
- docker-compose.yml.
- Configuração Nginx.
- Configuração de variáveis de ambiente.
- PostgreSQL.
- Worker de processamento.
- FFmpeg.
- yt-dlp.
- Scripts de instalação.
- Scripts de atualização.
- Health checks.

Criar configuração econômica para ambiente gratuito ou de baixo custo.

Não presumir que qualquer hospedagem gratuita suporte processamento contínuo de vídeos.

9. EXPERIÊNCIA DO USUÁRIO

Estados visuais:

- Aguardando link.
- Analisando vídeo.
- Conteúdo indisponível.
- Processamento iniciado.
- Processando.
- Download concluído.
- Falha no processamento.

Exibir mensagens claras e amigáveis.

Não mostrar erros técnicos diretamente ao usuário.

10. DESEMPENHO

- Processamento em fila.
- Limitar downloads simultâneos.
- Não bloquear o servidor durante conversões.
- Utilizar streaming quando possível.
- Evitar carregar vídeos inteiros na memória.
- Implementar cancelamento de tarefas.
- Implementar limpeza automática.
- Monitorar CPU, RAM e espaço em disco.

11. ESTRUTURA DO PROJETO

Organizar o repositório:

/mobile
/app
/components
/hooks
/services
/types
/assets

/backend
/src
/controllers
/routes
/services
/platforms
/workers
/middlewares
/utils
/config

/python
/scripts
/storage
Dockerfile

/docs
INSTALL.md
API.md
DEPLOY.md
SECURITY.md

12. TESTES

Criar testes para:

- Links válidos.
- Links inválidos.
- Domínios não permitidos.
- Vídeos indisponíveis.
- Conteúdo privado sem autorização.
- Falha de extração.
- Arquivos corrompidos.
- Limites de tamanho.
- Concorrência.
- Cancelamento.
- Expiração de arquivos.
- Segurança SSRF.

Não utilizar respostas falsas para simular downloads bem-sucedidos em produção.

13. REGRAS DE DESENVOLVIMENTO

- Não criar somente protótipos visuais.
- Não deixar botões sem funcionamento.
- Não utilizar dados fictícios na produção.
- Não substituir funcionalidades por demonstrações.
- Implementar frontend e backend integrados.
- Criar documentação completa.
- Utilizar código organizado e tipado.
- Não expor segredos no aplicativo Expo.
- Não armazenar arquivos grandes em AsyncStorage.
- Testar o fluxo completo.

14. ORDEM DE IMPLEMENTAÇÃO

Fase 1: estrutura do aplicativo Expo e interface.

Fase 2: API Node.js e banco PostgreSQL.

Fase 3: identificação de links e análise de conteúdo autorizado.

Fase 4: processamento FFmpeg e worker.

Fase 5: integração entre aplicativo e backend.

Fase 6: histórico e gerenciamento de arquivos.

Fase 7: segurança, testes e otimização.

Fase 8: documentação e implantação em VPS.

Antes de iniciar, analise a estrutura existente do projeto, caso exista. Não apague arquivos ou configurações sem necessidade.

RESULTADO ESPERADO: um aplicativo funcional para Android e iOS, conectado a uma API própria, capaz de analisar links de TikTok e Instagram e processar vídeos cujo acesso e download sejam permitidos, sem depender de serviços comerciais terceirizados.