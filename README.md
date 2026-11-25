# SaaS de Agendamento

Aplicação web para gerenciamento de estabelecimentos, profissionais, serviços e agendamentos. O projeto combina uma interface React com uma API Express executável localmente ou como função/serverless na Vercel, com persistência em MongoDB.

Cada empresa opera em uma área isolada pelo `companySlug` e pelo vínculo do usuário com a empresa. Clientes podem encontrar horários disponíveis, criar agendamentos e acompanhar seus próximos compromissos; administradores podem cadastrar recursos, gerenciar agendas e consultar relatórios.

## Funcionalidades

### Área pública

- Página inicial da plataforma.
- Login centralizado e login específico de estabelecimento.
- Cadastro de clientes vinculado ao estabelecimento.
- Perfil público por empresa, identificado pela URL `/:companySlug`.
- Seleção de serviços, profissional e data.
- Consulta de horários disponíveis.
- Criação de agendamento autenticada.
- Retorno visual para fluxos de pagamento.

### Área do cliente

- Consulta dos próximos agendamentos.
- Consulta do histórico de agendamentos.
- Cancelamento de agendamento próprio.
- Sessão isolada por estabelecimento.

### Área administrativa

- Dashboard de agendamentos por data.
- Listagem e filtros de agendamentos.
- Cadastro de empresa, serviços, profissionais e clientes.
- Criação manual de agendamentos.
- Alteração de status: confirmado, concluído ou cancelado.
- Registro de pagamentos em dinheiro, cartão ou PIX.
- Configuração de nome, telefone, logo e banner.
- Configuração ou remoção do token do Mercado Pago.
- Relatórios por período.

### Pagamentos e mídia

- Preferências de pagamento do Mercado Pago.
- Webhook para confirmar pagamentos.
- Expiração de reservas pendentes.
- Bloqueio temporário de horários durante o fluxo de criação.
- Upload de imagens para o Vercel Blob.

## Tecnologias

| Camada | Tecnologia |
| --- | --- |
| Interface | React 19, React Router 7 |
| Estilos | CSS Modules, Tailwind CSS 4, CSS global |
| Build e desenvolvimento | Vite 8 |
| Cliente HTTP | Axios e Fetch API |
| API | Node.js, Express 5 |
| Banco de dados | MongoDB com Mongoose 9 |
| Autenticação | JWT, bcryptjs e suporte a hash legado SHA-256 |
| Pagamentos | SDK Mercado Pago |
| Upload | Vercel Blob |
| Datas | date-fns, date-fns/tz e timezone `America/Sao_Paulo` |
| Testes | Node.js Test Runner |
| Hospedagem | Vercel |

## Estrutura do projeto

```text
saas-agendamento/
├── api/
│   ├── _config/             # Conexão com MongoDB
│   ├── _middleware/         # Autenticação e autorização JWT
│   ├── _models/             # Schemas Mongoose
│   └── index.js             # API Express e rotas
├── public/                  # Arquivos estáticos
├── shared/
│   └── dateTime.js          # Funções compartilhadas de data e horário
├── src/
│   ├── components/          # Componentes reutilizáveis
│   ├── contexts/            # Contexto de autenticação
│   ├── hooks/               # Hooks e integrações auxiliares
│   ├── pages/               # Páginas públicas e administrativas
│   ├── services/            # Clientes HTTP
│   ├── App.jsx              # Fluxo público de agendamento
│   └── main.jsx             # Rotas e composição da aplicação
├── dev-api.js               # Servidor Express para desenvolvimento local
├── vite.config.js           # Servidor Vite e proxy da API
└── vercel.json              # Rewrites para SPA e API em produção
```

## Pré-requisitos

- Node.js 20 ou superior.
- npm.
- Instância MongoDB acessível, local ou MongoDB Atlas.
- Conta Vercel para upload e hospedagem em produção.
- Conta Mercado Pago para habilitar checkout real.

## Configuração local

Crie um arquivo `.env.local` na raiz do projeto ou configure as variáveis no ambiente da máquina.

### Variáveis obrigatórias

| Variável | Uso |
| --- | --- |
| `MONGODB_URI` | URI de conexão do MongoDB. |
| `JWT_SECRET` | Chave para assinar tokens JWT. Deve ter pelo menos 32 bytes. |

Exemplo seguro de formato (não use este valor em produção):

```env
MONGODB_URI=mongodb://usuario:senha@localhost:27017/saas_agendamento
JWT_SECRET=gere-uma-chave-secreta-com-pelo-menos-32-caracteres
API_PORT=5005
```

### Variáveis opcionais ou específicas de produção

| Variável | Uso |
| --- | --- |
| `API_PORT` | Porta da API local. O padrão é `5005`. |
| `PUBLIC_APP_URL` | Origem HTTPS pública da aplicação. Necessária para retornar ao site e receber webhooks do Mercado Pago. Não informe caminho no valor. |
| `VERCEL_URL` | Origem fornecida pela Vercel; usada como fallback público quando `PUBLIC_APP_URL` não existe. |
| `BLOB_READ_WRITE_TOKEN` | Token do Vercel Blob para uploads de imagens. |
| `PORT` | Porta usada pelo Vite; o padrão é `3000`. |

O Mercado Pago pode ser configurado por estabelecimento na área administrativa. Cada empresa pode possuir seu próprio access token.

### Variáveis de ambiente e segurança

- Não versione `.env`, `.env.local` ou credenciais.
- Gere um `JWT_SECRET` forte e exclusivo para cada ambiente.
- Troque imediatamente credenciais que tenham sido expostas em arquivos versionados ou compartilhadas em logs.
- `PUBLIC_APP_URL` deve ser uma URL HTTPS pública para o checkout e webhook funcionarem em produção.

## Instalação e execução

Instale as dependências:

```bash
npm install
```

Execute frontend e API juntos:

```bash
npm run dev:local
```

- Interface: `http://localhost:3000`
- API local: `http://localhost:5005`

O Vite encaminha as requisições iniciadas por `/api` para a API local. Em produção, os arquivos `vercel.json` encaminham `/api/*` para `api/index.js` e o restante das rotas para o frontend React.

Também é possível executar os processos separadamente:

```bash
npm run dev:api
npm run dev
```

## Scripts disponíveis

| Comando | Descrição |
| --- | --- |
| `npm run dev` | Inicia o frontend Vite. |
| `npm run dev:api` | Inicia o servidor Express local. |
| `npm run dev:local` | Inicia frontend e API simultaneamente. |
| `npm run build` | Gera o build de produção em `dist/`. |
| `npm run preview` | Serve localmente o build de produção. |
| `npm run lint` | Executa o ESLint no projeto. |
| `npm test` | Executa os testes Node.js. |

## Rotas da interface

| Rota | Descrição |
| --- | --- |
| `/` | Landing page da plataforma. |
| `/empresa/login` | Login centralizado. |
| `/empresa/nova` | Cadastro de uma nova empresa. |
| `/:companySlug/login` | Login do estabelecimento. |
| `/:companySlug/cadastro` | Cadastro de cliente do estabelecimento. |
| `/:companySlug` | Perfil público e fluxo de agendamento. |
| `/:companySlug/minha-conta` | Agendamentos do cliente autenticado. |
| `/:companySlug/admin` | Dashboard administrativo protegido. |
| `/:companySlug/admin/servicos/novo` | Cadastro de serviço. |
| `/:companySlug/admin/clientes/novo` | Cadastro de cliente. |
| `/:companySlug/admin/profissionais/novo` | Cadastro de profissional. |
| `/:companySlug/admin/agendamentos/novo` | Criação administrativa de agendamento. |

## Principais endpoints da API

A API está concentrada em `api/index.js`.

| Método e rota | Descrição |
| --- | --- |
| `POST /api/companies/create` | Cria um estabelecimento. |
| `GET /api/companies/get-by-slug` | Busca empresa por slug. |
| `PATCH /api/companies/update` | Atualiza dados administrativos da empresa. |
| `POST /api/auth/register` | Cadastra um usuário cliente. |
| `POST /api/auth/login` | Realiza login centralizado ou por empresa. |
| `GET /api/services/list-by-company` | Lista os serviços de uma empresa. |
| `POST /api/services/create` | Cria um serviço administrativo. |
| `GET /api/staff/list-by-company` | Lista profissionais de uma empresa. |
| `POST /api/staff/create` | Cria um profissional administrativo. |
| `GET /api/customers/search` | Pesquisa clientes da empresa. |
| `POST /api/customers/create` | Cadastra um cliente administrativo. |
| `GET /api/appointments/available-slots` | Consulta horários disponíveis. |
| `POST /api/appointments/create` | Cria um agendamento. |
| `GET /api/appointments/list` | Lista agendamentos da empresa. |
| `PATCH /api/appointments/update-status` | Atualiza status do agendamento. |
| `PATCH /api/appointments/record-payment` | Registra pagamento manual. |
| `GET /api/reports/summary` | Retorna resumo financeiro e operacional. |
| `GET /api/cliente/meus-agendamentos` | Lista agendamentos do cliente autenticado. |
| `DELETE /api/cliente/cancelar/:id` | Cancela o agendamento do próprio cliente. |
| `POST /api/webhooks/mercado-pago` | Recebe notificações de pagamento. |
| `POST /api/upload` | Faz upload de imagem para o Vercel Blob. |

Rotas administrativas exigem token Bearer com papel `admin`. Rotas do cliente exigem papel `user`. A API valida o `companyId` para impedir acesso cruzado entre estabelecimentos.

## Modelo de dados

- **Company:** dados públicos, plano, logo, banner e credencial privada do Mercado Pago.
- **User:** usuário administrativo ou cliente, vinculado a uma empresa.
- **Customer:** dados auxiliares de clientes.
- **Service:** nome, descrição, duração, preço, imagem e status.
- **Staff:** profissional, especialidades e status.
- **Appointment:** empresa, cliente, profissional, serviços, período, status e dados de pagamento.

O e-mail de usuário é único dentro de cada empresa. Assim, o mesmo e-mail pode existir em estabelecimentos diferentes.

## Autenticação

Os tokens JWT expiram em 8 horas e contêm o identificador do usuário, empresa e papel. O servidor usa o issuer `cadastro-usuarios` e o algoritmo HS256.

No navegador, a sessão fica armazenada no `localStorage` nas chaves `@App:token` e `@App:user`. Ao receber HTTP 401 em uma requisição Axios, o interceptador limpa a sessão e dispara o evento `auth:expired`.

## Fluxo de agendamento

1. A página pública carrega a empresa pelo slug.
2. Serviços e profissionais ativos são listados.
3. O cliente escolhe serviços, profissional e data.
4. A API calcula os horários livres considerando duração, conflitos e bloqueios temporários.
5. Um cliente autenticado cria o agendamento.
6. O agendamento pode exigir confirmação por pagamento ou seguir como pendente.
7. O webhook do Mercado Pago atualiza o pagamento e o status da reserva.
8. A área administrativa acompanha e atualiza o atendimento.

## Testes e qualidade

Execute a validação automatizada e o lint:

```bash
npm test
npm run lint
```

Antes de enviar alterações para produção, execute também:

```bash
npm run build
```

## Deploy na Vercel

1. Importe o repositório na Vercel.
2. Configure `MONGODB_URI`, `JWT_SECRET` e `PUBLIC_APP_URL`.
3. Configure `BLOB_READ_WRITE_TOKEN` caso os uploads estejam disponíveis.
4. Faça o deploy.
5. Configure o webhook do Mercado Pago para apontar para:

```text
https://SEU-DOMINIO/api/webhooks/mercado-pago
```

6. Informe em `PUBLIC_APP_URL` apenas a origem HTTPS pública, sem caminho, por exemplo:

```text
https://app.exemplo.com
```
