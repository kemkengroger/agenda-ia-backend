-- Agenda IA — Schéma MySQL (palier 1)
-- Cible : MySQL 8.0.16+ ou MariaDB 10.2.1+ (CHECK supportés)
-- Convention : les DATETIME sont stockés en UTC ; le backend fait la
-- conversion vers le fuseau de l'utilisateur (contrat ISO 8601 avec offset).

CREATE DATABASE IF NOT EXISTS agenda_ia
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE agenda_ia;

-- ---------------------------------------------------------------------------
-- Utilisateurs  (contract: Utilisateur + Preferences, 1:1)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS utilisateurs (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  nom                    VARCHAR(120)    NOT NULL,
  email                  VARCHAR(255)    NOT NULL,
  mot_de_passe_hash      VARCHAR(255)    NOT NULL,        -- bcrypt/argon2, jamais en clair
  statut                 ENUM('actif','suspendu') NOT NULL DEFAULT 'actif',
  consentement_ia        TINYINT(1)      NOT NULL DEFAULT 0,

  -- Préférences (PATCH /me/preferences)
  mode_validation        ENUM('apercu','automatique') NOT NULL DEFAULT 'apercu',
  langue                 VARCHAR(10)     NOT NULL DEFAULT 'fr',
  fuseau_horaire         VARCHAR(64)     NOT NULL DEFAULT 'Africa/Douala',
  notifications_actives  TINYINT(1)      NOT NULL DEFAULT 1,
  delai_rappel_minutes   INT             NOT NULL DEFAULT 15,

  cree_le                DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  maj_le                 DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP
                                          ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY uk_utilisateurs_email (email)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Sessions  (nécessaire pour que /auth/logout invalide réellement le jeton)
-- On stocke le jti du JWT ; le backend rejette tout jeton dont la session
-- est révoquée ou expirée.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sessions (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  utilisateur_id BIGINT UNSIGNED NOT NULL,
  jti            CHAR(36)        NOT NULL,               -- UUID du jeton
  cree_le        DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expire_le      DATETIME        NOT NULL,
  revoque_le     DATETIME        NULL,

  PRIMARY KEY (id),
  UNIQUE KEY uk_sessions_jti (jti),
  KEY idx_sessions_user (utilisateur_id),
  CONSTRAINT fk_sessions_utilisateur
    FOREIGN KEY (utilisateur_id) REFERENCES utilisateurs (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Demandes de réinitialisation du mot de passe
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS demandes_reinitialisation (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  utilisateur_id BIGINT UNSIGNED NOT NULL,
  token_hash     CHAR(64)        NOT NULL,
  expire_le      DATETIME        NOT NULL,
  utilise_le     DATETIME        NULL,
  cree_le        DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY uk_reinitialisation_token (token_hash),
  KEY idx_reinitialisation_utilisateur (utilisateur_id),
  CONSTRAINT fk_reinitialisation_utilisateur
    FOREIGN KEY (utilisateur_id) REFERENCES utilisateurs (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Événements  (contract: Evenement / EvenementSaisie)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS evenements (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  utilisateur_id   BIGINT UNSIGNED NOT NULL,
  titre            VARCHAR(255)    NOT NULL,
  date_debut       DATETIME        NOT NULL,             -- UTC
  date_fin         DATETIME        NOT NULL,             -- UTC
  lieu             VARCHAR(255)    NULL,
  description      TEXT            NULL,
  recurrence       VARCHAR(255)    NULL,                  -- ex: FREQ=WEEKLY;UNTIL=20270131

  -- Palier 2 : anti-doublon de synchronisation hors ligne
  idempotency_key  VARCHAR(64)     NULL,

  cree_le          DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  maj_le           DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP
                                    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  KEY idx_evenements_user_debut (utilisateur_id, date_debut),
  UNIQUE KEY uk_evenements_user_idem (utilisateur_id, idempotency_key),
  CONSTRAINT fk_evenements_utilisateur
    FOREIGN KEY (utilisateur_id) REFERENCES utilisateurs (id) ON DELETE CASCADE,
  CONSTRAINT ck_evenements_dates CHECK (date_fin > date_debut)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Demandes IA  (contract: DemandeIARequete -> DemandeIAReponse)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS demandes_ia (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  utilisateur_id   BIGINT UNSIGNED NOT NULL,
  texte            TEXT            NOT NULL,
  type_saisie      ENUM('texte','voix') NOT NULL,
  fuseau_horaire   VARCHAR(64)     NOT NULL,
  date_reference   DATETIME        NULL,                  -- UTC
  statut           ENUM('traite','precision_requise') NOT NULL,
  question         VARCHAR(500)    NULL,                  -- rempli si statut = precision_requise

  cree_le          DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  KEY idx_demandes_user_date (utilisateur_id, cree_le),
  CONSTRAINT fk_demandes_utilisateur
    FOREIGN KEY (utilisateur_id) REFERENCES utilisateurs (id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------------
-- Propositions  (contract: Proposition)
-- On aplatit le sous-objet "evenement" (EvenementSaisie) en colonnes prefixées,
-- plus lisible en SQL qu'une colonne JSON pour un palier 1.
-- conflits / alternatives sont laissés en JSON nullable pour le palier 2/3.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS propositions (
  id                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  demande_id               BIGINT UNSIGNED NOT NULL,
  action                   ENUM('ajout','modification','suppression') NOT NULL,
  statut                   ENUM('en_attente','appliquee','validee','annulee')
                            NOT NULL DEFAULT 'en_attente',

  evenement_titre          VARCHAR(255)    NULL,
  evenement_date_debut     DATETIME        NULL,          -- UTC
  evenement_date_fin       DATETIME        NULL,          -- UTC
  evenement_lieu           VARCHAR(255)    NULL,
  evenement_description    TEXT            NULL,
  evenement_recurrence     VARCHAR(255)    NULL,

  evenement_cible_id       BIGINT UNSIGNED NULL,          -- modification / suppression
  message_ia               TEXT            NULL,

  -- Palier 2/3 (prêts mais non utilisés au palier 1)
  conflits                 JSON            NULL,
  alternatives             JSON            NULL,

  cree_le                  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  maj_le                   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP
                                            ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  KEY idx_propositions_demande (demande_id),
  KEY idx_propositions_cible (evenement_cible_id),
  CONSTRAINT fk_propositions_demande
    FOREIGN KEY (demande_id) REFERENCES demandes_ia (id) ON DELETE CASCADE,
  CONSTRAINT fk_propositions_cible
    FOREIGN KEY (evenement_cible_id) REFERENCES evenements (id) ON DELETE SET NULL
) ENGINE=InnoDB;