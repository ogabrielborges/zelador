-- Schema inicial do Zelador (MariaDB / MySQL)
SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS `usuario` (
  `Ide` varchar(36) NOT NULL,
  `Nome` varchar(255) NOT NULL,
  `Apelido` varchar(255) NOT NULL,
  `Email` varchar(255) NOT NULL,
  `Senha` varchar(255) DEFAULT NULL,
  `Login` varchar(50) DEFAULT 'local',
  `Termos` tinyint(4) DEFAULT 1,
  `VerificadoEmail` tinyint(4) DEFAULT 0,
  `TokenVerificacao` varchar(255) DEFAULT NULL,
  `Status` tinyint(4) DEFAULT 0,
  `Data_Cadastro` timestamp NULL DEFAULT current_timestamp(),
  `Sessao_Versao` int(10) unsigned NOT NULL DEFAULT 0,
  PRIMARY KEY (`Ide`),
  UNIQUE KEY `Email` (`Email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `monitor` (
  `Ide` varchar(36) NOT NULL,
  `Usuario__Ide` varchar(36) NOT NULL,
  `Nome` varchar(255) NOT NULL,
  `URL` varchar(512) DEFAULT NULL,
  `Tipo_Monitor` varchar(50) NOT NULL,
  `Metodo_HTTP` varchar(10) DEFAULT NULL,
  `Timeout` int(11) DEFAULT NULL,
  `VerificaSSL` tinyint(4) DEFAULT 1,
  `Codigo_Aceitos` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`Codigo_Aceitos`)),
  `Tipo_Autenticacao` varchar(50) DEFAULT 'NONE',
  `Configuracao_Autenticacao` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`Configuracao_Autenticacao`)),
  `Body_Requisicao` text DEFAULT NULL,
  `EnviaJSON` tinyint(4) DEFAULT 0,
  `HeadersJSON` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`HeadersJSON`)),
  `TimeoutCron` int(11) DEFAULT NULL,
  `CronToken` varchar(255) DEFAULT NULL,
  `Status` tinyint(4) DEFAULT 0,
  `Data_Cadastro` timestamp NULL DEFAULT current_timestamp(),
  `DataAlteracao` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`Ide`),
  UNIQUE KEY `uq_monitor_cron_token` (`CronToken`),
  KEY `Usuario__Ide` (`Usuario__Ide`),
  CONSTRAINT `fk_monitor_usuario` FOREIGN KEY (`Usuario__Ide`) REFERENCES `usuario` (`Ide`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `consulta` (
  `Ide` int(11) NOT NULL AUTO_INCREMENT,
  `Monitor__Ide` varchar(36) NOT NULL,
  `Status` varchar(50) NOT NULL,
  `Latencia` int(11) DEFAULT NULL,
  `Descricao` text DEFAULT NULL,
  `Data_Consulta` datetime NOT NULL,
  PRIMARY KEY (`Ide`),
  KEY `idx_consulta_monitor_data_ide` (`Monitor__Ide`,`Data_Consulta`,`Ide`),
  CONSTRAINT `fk_consulta_monitor` FOREIGN KEY (`Monitor__Ide`) REFERENCES `monitor` (`Ide`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `incidente` (
  `Ide` varchar(36) NOT NULL,
  `Usuario__Ide` varchar(36) NOT NULL,
  `Titulo` varchar(255) NOT NULL,
  `Monitor__Ide` varchar(36) NOT NULL,
  `Nivel` tinyint(4) NOT NULL,
  `Tipo` tinyint(4) NOT NULL,
  `Descricao` text DEFAULT NULL,
  `Visivel` tinyint(4) DEFAULT 1,
  `Status` tinyint(4) DEFAULT 1,
  `Data_Inicio` datetime NOT NULL,
  `Data_Concluido` datetime DEFAULT NULL,
  `Duracao` int(11) DEFAULT NULL,
  `Data_Cadastro` datetime NOT NULL,
  `DataAlteracao` datetime NOT NULL,
  PRIMARY KEY (`Ide`),
  KEY `Usuario__Ide` (`Usuario__Ide`),
  KEY `Monitor__Ide` (`Monitor__Ide`),
  CONSTRAINT `fk_incidente_usuario` FOREIGN KEY (`Usuario__Ide`) REFERENCES `usuario` (`Ide`) ON DELETE CASCADE,
  CONSTRAINT `fk_incidente_monitor` FOREIGN KEY (`Monitor__Ide`) REFERENCES `monitor` (`Ide`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `pagina` (
  `Ide` varchar(36) NOT NULL,
  `Usuario__Ide` varchar(36) NOT NULL,
  `Nome` varchar(255) NOT NULL,
  `Descricao` text DEFAULT NULL,
  `Cor` varchar(50) DEFAULT '#5b6af5',
  `Logo` longtext DEFAULT NULL,
  `Logo_URL` varchar(512) DEFAULT NULL,
  `Suporte` varchar(255) DEFAULT NULL,
  `Historico` int(11) DEFAULT 30,
  `Redes_Sociais` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`Redes_Sociais`)),
  `Visivel` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`Visivel`)),
  `Tipo_Dominio` tinyint(4) DEFAULT 0,
  `URL` varchar(255) DEFAULT NULL,
  `Data_Cadastro` datetime NOT NULL,
  `DataAlteracao` datetime NOT NULL,
  PRIMARY KEY (`Ide`),
  UNIQUE KEY `uq_pagina_usuario` (`Usuario__Ide`),
  UNIQUE KEY `uq_pagina_url` (`URL`),
  CONSTRAINT `fk_pagina_usuario` FOREIGN KEY (`Usuario__Ide`) REFERENCES `usuario` (`Ide`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `reset_senha` (
  `Ide` varchar(36) NOT NULL,
  `Email` varchar(255) NOT NULL,
  `Token_Hash` varchar(255) NOT NULL,
  `Data_Expiracao` datetime NOT NULL,
  `Data_Cadastro` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`Ide`),
  UNIQUE KEY `uq_reset_email` (`Email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `url_temporaria` (
  `Ide` varchar(36) NOT NULL,
  `Usuario__Ide` varchar(36) NOT NULL,
  `Token` varchar(255) NOT NULL,
  `Data_Expiracao` datetime NOT NULL,
  `Ultima_Consulta` datetime DEFAULT NULL,
  `Data_Consumo` datetime DEFAULT NULL,
  `Data_Cadastro` datetime NOT NULL,
  `DataAlteracao` datetime NOT NULL,
  PRIMARY KEY (`Ide`),
  UNIQUE KEY `Token` (`Token`),
  KEY `Usuario__Ide` (`Usuario__Ide`),
  CONSTRAINT `fk_url_temporaria_usuario` FOREIGN KEY (`Usuario__Ide`) REFERENCES `usuario` (`Ide`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `webhooks` (
  `Ide` varchar(36) NOT NULL,
  `Usuario__Ide` varchar(36) NOT NULL,
  `URL` varchar(512) NOT NULL,
  `Eventos` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`Eventos`)),
  `Payload_JSON` text DEFAULT NULL,
  `Monitores` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`Monitores`)),
  `Ativo` tinyint(4) DEFAULT 1,
  `Data_Cadastro` datetime NOT NULL,
  `DataAlteracao` datetime NOT NULL,
  PRIMARY KEY (`Ide`),
  KEY `Usuario__Ide` (`Usuario__Ide`),
  CONSTRAINT `fk_webhooks_usuario` FOREIGN KEY (`Usuario__Ide`) REFERENCES `usuario` (`Ide`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `webhooks_log` (
  `Ide` int(11) NOT NULL AUTO_INCREMENT,
  `Usuario__Ide` varchar(36) NOT NULL,
  `Webhooks__Ide` varchar(36) NOT NULL,
  `Evento` varchar(255) NOT NULL,
  `URL` varchar(512) NOT NULL,
  `Status_Retorno` int(11) DEFAULT NULL,
  `Enviado` tinyint(4) NOT NULL,
  `Tempo` int(11) DEFAULT NULL,
  `Request_Payload` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`Request_Payload`)),
  `Response_Body` text DEFAULT NULL,
  `Erro` text DEFAULT NULL,
  `Data_Cadastro` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`Ide`),
  KEY `Usuario__Ide` (`Usuario__Ide`),
  KEY `Webhooks__Ide` (`Webhooks__Ide`),
  CONSTRAINT `fk_webhooks_log_usuario` FOREIGN KEY (`Usuario__Ide`) REFERENCES `usuario` (`Ide`) ON DELETE CASCADE,
  CONSTRAINT `fk_webhooks_log_webhook` FOREIGN KEY (`Webhooks__Ide`) REFERENCES `webhooks` (`Ide`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
