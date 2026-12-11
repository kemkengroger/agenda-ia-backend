CREATE TABLE invitations (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  evenement_id    BIGINT UNSIGNED NOT NULL,
  createur_id     BIGINT UNSIGNED NOT NULL,
  email_invite    VARCHAR(255) NULL,
  jeton_hash      CHAR(64) NOT NULL,
  statut          ENUM('en_attente', 'acceptee', 'refusee') NOT NULL DEFAULT 'en_attente',
  expire_le       DATETIME NOT NULL,
  repondu_le      DATETIME NULL,
  cree_le         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY uk_invitations_jeton_hash (jeton_hash),
  KEY idx_invitations_evenement (evenement_id),
  KEY idx_invitations_createur (createur_id),
  CONSTRAINT fk_invitations_evenement
    FOREIGN KEY (evenement_id) REFERENCES evenements (id) ON DELETE CASCADE,
  CONSTRAINT fk_invitations_createur
    FOREIGN KEY (createur_id) REFERENCES utilisateurs (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE journal_actions_admin (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  utilisateur_id      BIGINT UNSIGNED NOT NULL,
  administrateur_email VARCHAR(255) NOT NULL,
  action              ENUM('suspendu', 'reactive') NOT NULL,
  cree_le             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  KEY idx_journal_admin_utilisateur (utilisateur_id, cree_le),
  CONSTRAINT fk_journal_admin_utilisateur
    FOREIGN KEY (utilisateur_id) REFERENCES utilisateurs (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE OR REPLACE VIEW vue_admin_comptes AS
SELECT
  u.id,
  u.nom,
  u.email,
  u.statut,
  u.cree_le,
  DATE_FORMAT(MAX(s.cree_le), '%Y-%m-%dT%H:%i:%sZ') AS derniere_activite
FROM utilisateurs AS u
LEFT JOIN sessions AS s ON s.utilisateur_id = u.id
GROUP BY u.id, u.nom, u.email, u.statut, u.cree_le;
