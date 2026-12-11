const express = require("express");
const { timingSafeEqual } = require("crypto");
const pool = require("../config/database");

function verifierCleAdmin(requete, reponse, suite) {
    const cleConfiguree = process.env.ADMIN_API_KEY;
    const cleRecue = requete.get("x-admin-api-key");
    if (!cleConfiguree) {
        return reponse.status(503).json({
            code: "ADMIN_NON_CONFIGURE",
            message: "Le service d’administration n’est pas configuré.",
        });
    }
    if (!cleRecue) {
        return reponse.status(401).json({
            code: "ACCES_ADMIN_REFUSE",
            message: "Accès administrateur refusé.",
        });
    }

    const cleConfigureeBuffer = Buffer.from(cleConfiguree);
    const cleRecueBuffer = Buffer.from(cleRecue);
    if (cleConfigureeBuffer.length !== cleRecueBuffer.length || !timingSafeEqual(cleConfigureeBuffer, cleRecueBuffer)) {
        return reponse.status(401).json({
            code: "ACCES_ADMIN_REFUSE",
            message: "Accès administrateur refusé.",
        });
    }
    return suite();
}

function creerRouteur(basePool = pool) {
    const routeur = express.Router();

    routeur.patch("/accounts/:id/status", verifierCleAdmin, async (requete, reponse) => {
        const utilisateurId = Number(requete.params.id);
        const statut = requete.body?.statut;
        const administrateurEmail = requete.get("x-admin-email");

        if (
            !Number.isSafeInteger(utilisateurId) ||
            utilisateurId < 1 ||
            !["actif", "suspendu"].includes(statut) ||
            typeof administrateurEmail !== "string" ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(administrateurEmail)
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Identifiant, statut et administrateur sont invalides.",
            });
        }

        let connexion;
        try {
            connexion = await basePool.getConnection();
            await connexion.beginTransaction();
            const [utilisateurs] = await connexion.execute("SELECT statut FROM utilisateurs WHERE id = ? FOR UPDATE", [
                utilisateurId,
            ]);
            if (!utilisateurs.length) {
                await connexion.rollback();
                return reponse.status(404).json({
                    code: "UTILISATEUR_INTROUVABLE",
                    message: "Compte introuvable.",
                });
            }

            if (utilisateurs[0].statut !== statut) {
                await connexion.execute("UPDATE utilisateurs SET statut = ? WHERE id = ?", [statut, utilisateurId]);
                if (statut === "suspendu") {
                    await connexion.execute(
                        "UPDATE sessions SET revoque_le = UTC_TIMESTAMP() WHERE utilisateur_id = ? AND revoque_le IS NULL",
                        [utilisateurId],
                    );
                }
                await connexion.execute(
                    "INSERT INTO journal_actions_admin (utilisateur_id, administrateur_email, action) VALUES (?, ?, ?)",
                    [
                        utilisateurId,
                        administrateurEmail.trim().toLowerCase(),
                        statut === "suspendu" ? "suspendu" : "reactive",
                    ],
                );
            }

            await connexion.commit();
            return reponse.status(200).json({
                id: utilisateurId,
                statut,
                message: statut === "suspendu" ? "Compte suspendu." : "Compte réactivé.",
            });
        } catch (erreur) {
            if (connexion) {
                try {
                    await connexion.rollback();
                } catch (erreurAnnulation) {
                    console.error("Erreur annulation action admin :", erreurAnnulation);
                }
            }
            console.error("Erreur modification statut compte par admin :", erreur);
            return reponse.status(500).json({
                code: "ERREUR_SERVEUR",
                message: "Impossible de modifier le statut du compte.",
            });
        } finally {
            connexion?.release();
        }
    });

    return routeur;
}

module.exports = creerRouteur;
