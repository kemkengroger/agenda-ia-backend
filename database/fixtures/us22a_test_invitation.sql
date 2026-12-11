-- À exécuter uniquement dans une base de test contenant au moins un événement.
-- Le lien de test public utilise le jeton clair "jeton-test-123" ;
-- seul son SHA-256 est stocké dans la table.
INSERT INTO invitations (evenement_id, createur_id, jeton_hash, expire_le)
SELECT id, utilisateur_id, SHA2('jeton-test-123', 256), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY)
FROM evenements
ORDER BY id
LIMIT 1
ON DUPLICATE KEY UPDATE
  statut = 'en_attente',
  expire_le = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY),
  repondu_le = NULL;
