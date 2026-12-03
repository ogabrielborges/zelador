<div align="center">

<img src="frontend/img/zelador-logo-256.webp" alt="Logo Zelador" width="92" />

# Zelador

**Plataforma web open-source para monitoramento de serviços, equipamentos e gestão de incidentes.**

[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white)](#instalação-self-hosted-com-docker)
[![Self-Hosted](https://img.shields.io/badge/Self--Hosted-Pronto%20para%20usar-2ea44f?style=flat-square)](#instalação-self-hosted-com-docker)

[Site Oficial](https://zelador.me) · [Acessar Painel Online](https://painel.zelador.me) · [Demo da Página Pública](https://painel.zelador.me/demo)

</div>

---

## Sobre o projeto

O **Zelador** é uma plataforma web de monitoramento de disponibilidade (*uptime*), desempenho e comunicação de incidentes projetada para pequenos empreendedores, equipes enxutas e ambientes de *homelab*. Em uma única interface, você acompanha sites, APIs, contêineres, equipamentos de rede e rotinas agendadas, com histórico diário, cálculo de SLA, alertas via webhooks, relatórios em PDF/CSV e uma página pública de status personalizável.

Você pode usar o Zelador de duas formas:

- **Versão hospedada (sem instalação):** acesse diretamente em [zelador.me](https://zelador.me) ou entre no painel em [painel.zelador.me](https://painel.zelador.me). Para ver a página de status em ação, confira a **[Demo Pública](https://painel.zelador.me/demo)**.
- **Self-hosted (Docker):** suba toda a aplicação (**Frontend + Backend + Banco de dados**) no seu próprio servidor ou *homelab* com um único comando `docker compose up -d --build`.

---

## Interface

### Painel Administrativo

Acompanhe todos os monitores em tempo real, com barras de disponibilidade dos últimos 30 dias corridos, SLA do mês atual, latência média/máxima e expansão individual com gráfico de resposta de 24 horas ou mensal.

![Painel administrativo de monitores do Zelador](assets/painel-monitores.png)

### Página Pública de Status

Compartilhe a saúde dos seus serviços com clientes ou equipe através de uma página pública personalizável (nome, logo, cor da marca, histórico configurável, serviços visíveis e incidentes públicos).

> **Veja ao vivo:** [painel.zelador.me/demo](https://painel.zelador.me/demo)

![Página pública de status do Zelador](assets/pagina-publica.png)

---

## Funcionalidades

- **Três modos de monitoramento:** `HTTP/HTTPS`, `ICMP (Ping)` e `CRON / Heartbeat`.
- **Histórico e SLA:** acompanhamento contínuo a cada 60 segundos, barras diárias dos últimos 30 dias e SLA calculado desde o dia 1º do mês atual.
- **Gestão de incidentes:** abertura e acompanhamento de ocorrências (severidade, tipo, status, duração e visibilidade na página pública).
- **Página pública de status:** slug personalizado, identidade visual própria e opção de ocultar ou exibir serviços específicos.
- **Automações via Webhooks:** envio de notificações HTTP com payload JSON customizável, seleção de eventos/monitores e registro completo de entregas (`webhooks_log`).
- **Relatórios gerenciais:** visualização de indicadores e exportação em **PDF** (resumido ou detalhado com gráficos) e **CSV**.
- **Segurança integrada:** autenticação JWT com versionamento de sessão, hash de senhas com `bcrypt`, *rate limiting* nas rotas sensíveis e política de rede contra SSRF (com liberação explícita para hosts privados em ambientes *self-hosted*).

---

## Como funcionam as consultas

O sistema executa uma rotina automática de verificação a cada **60 segundos**, consultando todos os monitores cadastrados no painel e evitando sobreposição caso uma rodada anterior ainda esteja em andamento. Também é possível disparar testes manuais diretamente pela interface.

![Fluxo dos modos de monitoramento do Zelador](assets/fluxo-modos.png)

### Tipos de consulta

| Modalidade | Iniciativa | Recursos suportados | Classificação de estado |
| :--- | :--- | :--- | :--- |
| **HTTP / HTTPS** | Ativa (servidor → destino) | `GET`, `HEAD`, `POST`, timeout configurável, validação SSL, headers customizados, body JSON, códigos HTTP aceitos e autenticação `Basic`, `Bearer` ou `Digest`. | **`up`**: código aceito e resposta ≤ 800 ms<br>**`warn`**: código aceito e resposta > 800 ms<br>**`down`**: erro de conexão, timeout ou código rejeitado |
| **ICMP (Ping)** | Ativa (servidor → destino) | Verificação de conectividade de rede via `ping` para roteadores, servidores, câmeras IP e hosts internos/externos. | **`up`**: resposta ≤ 250 ms<br>**`warn`**: resposta > 250 ms<br>**`down`**: sem resposta ou falha |
| **CRON / Heartbeat** | Passiva (destino → servidor) | O equipamento ou tarefa agendada envia um `POST` periódico para a URL exclusiva com token gerada pelo Zelador (carência de **1 a 1440 minutos**). Ideal para backups, scripts e máquinas atrás de NAT/firewall. | **`up`**: sinal recebido dentro da carência<br>**`down`**: prazo de carência expirado sem novo sinal |

Exemplo de envio de sinal no modo **CRON / Heartbeat**:

```bash
curl -X POST "http://localhost:8080/v1/heartbeat/<SEU_TOKEN>"
```

### Cálculo de disponibilidade (SLA)

Cada verificação gera um registro na tabela `consulta`. A disponibilidade percentual considera tanto respostas rápidas (`up`) quanto respostas aceitas porém lentas (`warn`):

$$\text{Disponibilidade (\%)} = 100 \times \frac{N_{\text{up}} + N_{\text{warn}}}{N}$$

- **SLA exibido no painel:** calculado do dia **1º do mês atual (00h00)** até o momento da consulta.
- **Faixa de 30 blocos coloridos:** representa os **últimos 30 dias corridos** de forma independente (verde > 70%, amarelo 1–70%, vermelho 0%, cinza sem dados).

---

## Instalação Self-Hosted com Docker

O repositório já vem pronto para subir **Frontend, Backend e Banco de dados** em conjunto, com criação automática das tabelas (`database/init.sql`) e aplicação das migrações na inicialização.

### Pré-requisitos

- [Docker](https://docs.docker.com/get-docker/)
- [Docker Compose](https://docs.docker.com/compose/install/) (v2+)

### Subindo em 1 minuto

```bash
# 1. Clone o repositório
git clone https://github.com/ogabrielborges/zelador.git
cd zelador

# 2. (Opcional) Crie seu arquivo de configuração a partir do exemplo
cp .env.example .env

# 3. Construa e suba todos os containers (Frontend + Backend + Banco de dados)
docker compose up -d --build
```

Após alguns segundos, o painel estará disponível em:

```text
http://localhost:8080
```

> **Sem SMTP configurado:** por padrão (`AUTO_VERIFY_EMAIL=true`), novas contas são ativadas automaticamente no cadastro para que você possa entrar imediatamente após subir o Docker. Caso configure credenciais SMTP no `.env`, o sistema passa a enviar e-mails de confirmação de conta e redefinição de senha.

### Variáveis de ambiente (`.env`)

Todas as variáveis possuem valores padrão funcionais para testes locais. Para produção, crie um arquivo `.env` baseado no `.env.example` e ajuste principalmente `JWT_SECRET` e as senhas do banco:

| Variável | Padrão | Descrição |
| :--- | :--- | :--- |
| `ZELADOR_PORT` | `8080` | Porta externa onde o painel e a API ficam acessíveis. |
| `FRONTEND_URL` | `http://localhost:8080` | URL pública utilizada nos links de e-mail e CORS. |
| `TZ` | `America/Sao_Paulo` | Fuso horário da aplicação e do banco. |
| `DB_NAME` / `DB_USER` / `DB_PASS` | `zelador` / `zelador` / `zelador_pass` | Credenciais do banco de dados. |
| `DB_ROOT_PASS` | `zelador_root_pass` | Senha root do banco de dados. |
| `JWT_SECRET` | *(definir em produção)* | Chave secreta usada na assinatura dos tokens de sessão. |
| `CORS_ORIGINS` | *(vazio)* | Origens extras permitidas no CORS, separadas por vírgula. |
| `NETWORK_ALLOWED_PRIVATE_HOSTS` | *(vazio)* | Hosts/IPs da rede interna liberados para monitoramento (ex.: `192.168.1.1,10.0.0.5`). |
| `AUTO_VERIFY_EMAIL` | `true` | Ativa contas automaticamente quando não há SMTP configurado. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | *(vazio)* | Configurações opcionais de envio de e-mail. |

---

## Como usar

1. **Crie sua conta:** acesse `http://localhost:8080/auth.html` (ou [painel.zelador.me](https://painel.zelador.me)), clique em **Criar Conta** e faça login.
2. **Cadastre seu primeiro monitor:** no menu **Monitores**, clique em **`+`**, escolha o tipo (`HTTP/HTTPS`, `ICMP` ou `CRON / Heartbeat`), informe o endereço ou a carência e salve.
   - Se for monitorar equipamentos da sua rede local em *self-hosted* (como roteador ou câmeras IP), adicione os IPs permitidos na variável `NETWORK_ALLOWED_PRIVATE_HOSTS` do `.env`.
3. **Configure sua página pública:** em **Página de Status**, defina o nome, slug (ex.: `http://localhost:8080/minha-empresa`), logo, cor da marca e quais monitores ficarão visíveis.
4. **Automatize alertas:** em **Automações**, cadastre webhooks para receber notificações em tempo real quando um serviço ficar lento, cair ou voltar ao ar.
5. **Gere relatórios:** em **Relatórios**, filtre por período e monitores para exportar relatórios gerenciais em PDF ou CSV.

---

## Modelo do Banco de Dados (MER)

O banco relacional é composto por **9 tabelas** que estruturam contas, monitores, histórico de consultas, incidentes, página pública, webhooks e fluxos auxiliares:

![Modelo Entidade-Relacionamento do banco Zelador](assets/mer-banco.png)

| Tabela | Responsabilidade |
| :--- | :--- |
| `usuario` | Contas de acesso, credenciais criptografadas, status de verificação e controle de sessão (`Sessao_Versao`). |
| `monitor` | Cadastro de destinos e parâmetros de verificação (`HTTP/HTTPS`, `ICMP` e `CRON/Heartbeat`). |
| `consulta` | Histórico cronológico de cada verificação (estado, latência, descrição e data). |
| `incidente` | Registro de ocorrências vinculadas a monitores, com nível, tipo, duração e visibilidade pública. |
| `pagina` | Configuração única por usuário da página pública de status (identidade visual, slug e serviços visíveis). |
| `webhooks` | Destinos HTTP cadastrados para automação e notificação de eventos. |
| `webhooks_log` | Auditoria de cada tentativa de disparo de webhook (status HTTP, payload, resposta, tempo e erro). |
| `url_temporaria` | Reserva temporária (15 min) de URLs de heartbeat durante o cadastro de novos monitores. |
| `reset_senha` | Tokens com hash e expiração para o fluxo de recuperação de senha. |

---

## Comandos úteis (Docker)

```bash
# Ver logs em tempo real
docker compose logs -f zelador

# Parar os containers mantendo os dados do banco
docker compose down

# Atualizar e reconstruir após alterações
docker compose up -d --build
```
