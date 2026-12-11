const express = require("express");
const { createHash, randomBytes } = require("crypto");
const pool = require("../config/database");
const verifierAuthentification = require("../middlewares/auth.middleware");

const emailValide = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function hacherJeton(jeton) {
    return createHash("sha256").update(jeton).digest("hex");
}

function creerRouteur(basePool = pool, verifierJeton = verifierAuthentification) {
    const routeur = express.Router();

    routeur.post("/", verifierJeton, async (requete, reponse) => {
        const evenementId = Number(requete.body?.evenementId);
        const email = requete.body?.email;

        if (
            !Number.isSafeInteger(evenementId) ||
            evenementId < 1 ||
            (email !== undefined &&
                (typeof email !== "string" || email.trim().length > 255 || !emailValide.test(email.trim())))
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Un identifiant d’événement valide et, le cas échéant, une adresse email valide sont requis.",
            });
        }

        const jeton = randomBytes(32).toString("hex");
        let connexion;
        try {
            connexion = await basePool.getConnection();
            await connexion.beginTransaction();
            const [evenements] = await connexion.execute(
                `SELECT id, titre,
                    DATE_FORMAT(date_debut, '%Y-%m-%dT%H:%i:%sZ') AS date_debut,
                    DATE_FORMAT(date_fin, '%Y-%m-%dT%H:%i:%sZ') AS date_fin,
                    lieu
             FROM evenements
             WHERE id = ? AND utilisateur_id = ?
             FOR UPDATE`,
                [evenementId, requete.utilisateur.id],
            );

            if (!evenements.length) {
                await connexion.rollback();
                return reponse.status(404).json({
                    code: "EVENEMENT_INTROUVABLE",
                    message: "Événement introuvable.",
                });
            }

            const [resultat] = await connexion.execute(
                `INSERT INTO invitations (evenement_id, createur_id, email_invite, jeton_hash, expire_le)
             VALUES (?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY))`,
                [evenementId, requete.utilisateur.id, email ? email.trim().toLowerCase() : null, hacherJeton(jeton)],
            );
            await connexion.commit();

            return reponse.status(201).json({
                id: resultat.insertId,
                jetonInvitation: jeton,
                expireDansJours: 7,
                evenement: evenements[0],
            });
        } catch (erreur) {
            if (connexion) {
                try {
                    await connexion.rollback();
                } catch (erreurAnnulation) {
                    console.error("Erreur annulation transaction invitation :", erreurAnnulation);
                }
            }
            console.error("Erreur création invitation :", erreur);
            return reponse.status(500).json({
                code: "ERREUR_SERVEUR",
                message: "Impossible de créer l’invitation.",
            });
        } finally {
            connexion?.release();
        }
    });

    routeur.get("/:jeton", async (requete, reponse) => {
        const jeton = requete.params.jeton;
        if (typeof jeton !== "string" || !jeton.trim() || jeton.length > 512) {
            return reponse.status(404).json({ code: "INVITATION_INTROUVABLE", message: "Invitation introuvable." });
        }

        try {
            const [invitations] = await basePool.execute(
                `SELECT i.id, i.statut, i.email_invite,
                    DATE_FORMAT(i.expire_le, '%Y-%m-%dT%H:%i:%sZ') AS expire_le,
                    (i.expire_le <= UTC_TIMESTAMP()) AS est_expire,
                    e.titre,
                    DATE_FORMAT(e.date_debut, '%Y-%m-%dT%H:%i:%sZ') AS date_debut,
                    DATE_FORMAT(e.date_fin, '%Y-%m-%dT%H:%i:%sZ') AS date_fin,
                    e.lieu, e.description,
                    u.nom AS organisateur
             FROM invitations AS i
             JOIN evenements AS e ON e.id = i.evenement_id
             JOIN utilisateurs AS u ON u.id = i.createur_id
             WHERE i.jeton_hash = ?`,
                [hacherJeton(jeton)],
            );

            if (!invitations.length) {
                return reponse.status(404).json({
                    code: "INVITATION_INTROUVABLE",
                    message: "Invitation introuvable.",
                });
            }

            const invitation = invitations[0];
            if (invitation.est_expire) {
                return reponse.status(410).json({
                    code: "INVITATION_EXPIREE",
                    message: "Cette invitation a expiré.",
                });
            }

            return reponse.status(200).json({
                statut: invitation.statut,
                emailInvite: invitation.email_invite,
                expireLe: invitation.expire_le,
                evenement: {
                    titre: invitation.titre,
                    dateDebut: invitation.date_debut,
                    dateFin: invitation.date_fin,
                    lieu: invitation.lieu,
                    description: invitation.description,
                    organisateur: invitation.organisateur,
                },
            });
        } catch (erreur) {
            console.error("Erreur lecture invitation :", erreur);
            return reponse.status(500).json({
                code: "ERREUR_SERVEUR",
                message: "Impossible de lire l’invitation.",
            });
        }
    });

    routeur.post("/:jeton/repondre", async (requete, reponse) => {
        const jeton = requete.params.jeton;
        const statut = requete.body?.reponse;
        if (
            typeof jeton !== "string" ||
            !jeton.trim() ||
            jeton.length > 512 ||
            !["acceptee", "refusee"].includes(statut)
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Le jeton et une réponse « acceptee » ou « refusee » sont requis.",
            });
        }

        let connexion;
        try {
            connexion = await basePool.getConnection();
            await connexion.beginTransaction();
            const [invitations] = await connexion.execute(
                `SELECT id, statut, (expire_le <= UTC_TIMESTAMP()) AS est_expire
             FROM invitations
             WHERE jeton_hash = ?
             FOR UPDATE`,
                [hacherJeton(jeton)],
            );

            if (!invitations.length) {
                await connexion.rollback();
                return reponse.status(404).json({
                    code: "INVITATION_INTROUVABLE",
                    message: "Invitation introuvable.",
                });
            }
            const invitation = invitations[0];
            if (invitation.est_expire) {
                await connexion.rollback();
                return reponse.status(410).json({
                    code: "INVITATION_EXPIREE",
                    message: "Cette invitation a expiré.",
                });
            }
            if (invitation.statut !== "en_attente") {
                await connexion.rollback();
                return reponse.status(409).json({
                    code: "INVITATION_DEJA_TRAITEE",
                    message: "Une réponse a déjà été enregistrée pour cette invitation.",
                });
            }

            await connexion.execute("UPDATE invitations SET statut = ?, repondu_le = UTC_TIMESTAMP() WHERE id = ?", [
                statut,
                invitation.id,
            ]);
            await connexion.commit();
            return reponse.status(200).json({
                message: "Votre réponse a été enregistrée.",
                statut,
            });
        } catch (erreur) {
            if (connexion) {
                try {
                    await connexion.rollback();
                } catch (erreurAnnulation) {
                    console.error("Erreur annulation réponse invitation :", erreurAnnulation);
                }
            }
            console.error("Erreur réponse invitation :", erreur);
            return reponse.status(500).json({
                code: "ERREUR_SERVEUR",
                message: "Impossible d’enregistrer votre réponse.",
            });
        } finally {
            connexion?.release();
        }
    });

    return routeur;
}

module.exports = creerRouteur;
