
const express = require("express");
const pool = require("../config/database");
const verifierAuthentification = require("../middlewares/auth.middleware");

const routeur = express.Router();

// Récupération du profil de l'utilisateur connecté
routeur.get("/", verifierAuthentification, async (requete, reponse) => {
    try {
        const [utilisateurs] = await pool.execute(
            `SELECT
                id,
                nom,
                email,
                statut,
                mode_validation,
                langue,
                fuseau_horaire,
                notifications_actives,
                delai_rappel_minutes
             FROM utilisateurs
             WHERE id = ?`,
            [requete.utilisateur.id]
        );

        if (utilisateurs.length === 0) {
            return reponse.status(404).json({
                code: "UTILISATEUR_INTROUVABLE",
                message: "Utilisateur introuvable."
            });
        }

        const utilisateur = utilisateurs[0];

        return reponse.status(200).json({
            id: utilisateur.id,
            nom: utilisateur.nom,
            email: utilisateur.email,
            statut: utilisateur.statut,
            preferences: {
                modeValidation: utilisateur.mode_validation,
                langue: utilisateur.langue,
                fuseauHoraire: utilisateur.fuseau_horaire,
                notificationsActives: Boolean(utilisateur.notifications_actives),
                delaiRappelMinutes: utilisateur.delai_rappel_minutes
            }
        });

    } catch (erreur) {
        console.error("Erreur récupération profil :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Impossible de récupérer votre profil."
        });
    }
});

module.exports = routeur;


// MODIFICATION DES PREFERENCES DE L'UTILISATEUR
routeur.patch("/preferences", verifierAuthentification, async (requete, reponse) => {
    try {
        const preferences = requete.body;

        // Vérification du corps de la requête
        if (
            !preferences ||
            typeof preferences !== "object" ||
            Array.isArray(preferences) ||
            Object.keys(preferences).length === 0
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Vous devez fournir au moins une préférence à modifier."
            });
        }

        // Correspondance entre les champs API et MySQL
        const correspondance = {
            modeValidation: "mode_validation",
            langue: "langue",
            fuseauHoraire: "fuseau_horaire",
            notificationsActives: "notifications_actives",
            delaiRappelMinutes: "delai_rappel_minutes"
        };

        // Refus des champs non autorisés
        const champsRecus = Object.keys(preferences);

        const champsInvalides = champsRecus.filter(
            champ => !Object.hasOwn(correspondance, champ)
        );

        if (champsInvalides.length > 0) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Une ou plusieurs préférences sont inconnues."
            });
        }

        // Vérification des types et des valeurs
        if (
            preferences.modeValidation !== undefined &&
            !["apercu", "automatique"].includes(preferences.modeValidation)
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Le mode de validation doit être apercu ou automatique."
            });
        }

        for (const champ of ["langue", "fuseauHoraire"]) {
            if (
                preferences[champ] !== undefined &&
                (typeof preferences[champ] !== "string" ||
                 preferences[champ].trim() === "")
            ) {
                return reponse.status(400).json({
                    code: "DONNEES_INVALIDES",
                    message: `Le champ ${champ} doit être un texte non vide.`
                });
            }
        }

        if (
            preferences.notificationsActives !== undefined &&
            typeof preferences.notificationsActives !== "boolean"
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "notificationsActives doit être un booléen."
            });
        }

        if (
            preferences.delaiRappelMinutes !== undefined &&
            !Number.isInteger(preferences.delaiRappelMinutes)
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "delaiRappelMinutes doit être un entier."
            });
        }

        // Construction sécurisée de la requête SQL
        const champs = [];
        const valeurs = [];

        for (const [champAPI, valeur] of Object.entries(preferences)) {
            champs.push(`${correspondance[champAPI]} = ?`);
            valeurs.push(
                typeof valeur === "string" ? valeur.trim() : valeur
            );
        }

        valeurs.push(requete.utilisateur.id);

        await pool.execute(
            `UPDATE utilisateurs
             SET ${champs.join(", ")}
             WHERE id = ?`,
            valeurs
        );

        // Récupération des préférences actualisées
        const [utilisateurs] = await pool.execute(
            `SELECT
                mode_validation,
                langue,
                fuseau_horaire,
                notifications_actives,
                delai_rappel_minutes
             FROM utilisateurs
             WHERE id = ?`,
            [requete.utilisateur.id]
        );

        const utilisateur = utilisateurs[0];

        return reponse.status(200).json({
            modeValidation: utilisateur.mode_validation,
            langue: utilisateur.langue,
            fuseauHoraire: utilisateur.fuseau_horaire,
            notificationsActives: Boolean(utilisateur.notifications_actives),
            delaiRappelMinutes: utilisateur.delai_rappel_minutes
        });

    } catch (erreur) {
        console.error("Erreur modification préférences :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Impossible de modifier vos préférences."
        });
    }
});
