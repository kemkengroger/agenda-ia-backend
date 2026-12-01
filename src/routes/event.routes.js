
const express = require("express");
const pool = require("../config/database");
const verifierAuthentification = require("../middlewares/auth.middleware");
const { rechercherConflits } = require("../services/event.service");

const routeur = express.Router();


// 1. CREATION D'UN EVENEMENT

routeur.post("/", verifierAuthentification, async (requete, reponse) => {
    try {
        const {
            titre,
            dateDebut,
            dateFin,
            lieu,
            description,
            recurrence
        } = requete.body;

        // Verification des champs obligatoires
        if (
            typeof titre !== "string" ||
            titre.trim() === "" ||
            typeof dateDebut !== "string" ||
            typeof dateFin !== "string"
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Le titre, la date de debut et la date de fin sont obligatoires."
            });
        }

        // Verification du format des dates
        const debut = new Date(dateDebut);
        const fin = new Date(dateFin);

        if (
            Number.isNaN(debut.getTime()) ||
            Number.isNaN(fin.getTime())
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Les dates fournies ne sont pas valides."
            });
        }

        // La date de fin doit etre apres la date de debut
        if (fin <= debut) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "La date de fin doit etre posterieure a la date de debut."
            });
        }

        // Conversion des dates en UTC pour MySQL
        const debutUTC = debut.toISOString().slice(0, 19).replace("T", " ");
        const finUTC = fin.toISOString().slice(0, 19).replace("T", " ");

        const idempotencyKey = requete.headers["idempotency-key"];

        if (idempotencyKey) {
            const [existants] = await pool.execute(
                `SELECT id, titre, date_debut, date_fin, lieu, description, recurrence
                 FROM evenements
                 WHERE utilisateur_id = ? AND idempotency_key = ?`,
                [requete.utilisateur.id, idempotencyKey]
            );

            if (existants.length) {
                const evenement = existants[0];
                return reponse.status(200).json({
                    id: evenement.id,
                    titre: evenement.titre,
                    dateDebut: new Date(evenement.date_debut + "Z").toISOString(),
                    dateFin: new Date(evenement.date_fin + "Z").toISOString(),
                    lieu: evenement.lieu,
                    description: evenement.description,
                    recurrence: evenement.recurrence
                });
            }
        }

        const conflits = await rechercherConflits(pool, {
            utilisateurId: requete.utilisateur.id,
            debutUTC,
            finUTC
        });

        if (conflits.length && requete.query.confirmerConflit !== "true") {
            return reponse.status(409).json({
                code: "CONFLIT_HORAIRES",
                message: "Cet événement chevauche un ou plusieurs événements existants.",
                conflits
            });
        }

        // Enregistrement de l'evenement dans MySQL
        const [resultat] = await pool.execute(
            `INSERT INTO evenements
                (utilisateur_id, titre, date_debut, date_fin, lieu, description, recurrence, idempotency_key)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                requete.utilisateur.id,
                titre.trim(),
                debutUTC,
                finUTC,
                lieu ?? null,
                description ?? null,
                recurrence ?? null,
                idempotencyKey || null
            ]
        );

        // Recuperation de l'evenement cree
        const [evenements] = await pool.execute(
            `SELECT id, titre, date_debut, date_fin, lieu, description, recurrence
             FROM evenements
             WHERE id = ? AND utilisateur_id = ?`,
            [resultat.insertId, requete.utilisateur.id]
        );

        const evenement = evenements[0];

        return reponse.status(201).json({
            id: evenement.id,
            titre: evenement.titre,
            dateDebut: new Date(evenement.date_debut + "Z").toISOString(),
            dateFin: new Date(evenement.date_fin + "Z").toISOString(),
            lieu: evenement.lieu,
            description: evenement.description,
            recurrence: evenement.recurrence
        });

    } catch (erreur) {
        console.error("Erreur creation evenement :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Impossible de creer l'evenement."
        });
    }
});


// 2. CONSULTATION DE LA LISTE DES EVENEMENTS AVEC FILTRES

routeur.get("/", verifierAuthentification, async (requete, reponse) => {
    try {
        // Recuperation des parametres de filtrage
        const { du, au, q } = requete.query;

        // Verification des dates fournies
        const dateDu = du ? new Date(du) : null;
        const dateAu = au ? new Date(au) : null;

        if (
            (du && Number.isNaN(dateDu.getTime())) ||
            (au && Number.isNaN(dateAu.getTime()))
        ) {
            return reponse.status(400).json({
                code: "DATES_INVALIDES",
                message: "Les dates de filtrage fournies sont invalides."
            });
        }

        // La date de debut doit etre anterieure a la date de fin
        if (dateDu && dateAu && dateDu >= dateAu) {
            return reponse.status(400).json({
                code: "INTERVALLE_INVALIDE",
                message: "La date du debut doit etre anterieure a la date de fin."
            });
        }

        // Construction de la requete SQL
        let sql = `
            SELECT id, titre, date_debut, date_fin, lieu, description, recurrence
            FROM evenements
            WHERE utilisateur_id = ?
        `;

        const parametres = [requete.utilisateur.id];

        // Application du filtre de date de debut (inclusif)
        if (dateDu) {
            sql += " AND date_debut >= ?";
            parametres.push(
                dateDu.toISOString().slice(0, 19).replace("T", " ")
            );
        }

        // Application du filtre de date de fin (exclusif)
        if (dateAu) {
            sql += " AND date_debut < ?";
            parametres.push(
                dateAu.toISOString().slice(0, 19).replace("T", " ")
            );
        }

        if (q && typeof q === "string" && q.trim()) {
            sql += " AND (titre LIKE ? OR lieu LIKE ? OR description LIKE ?)";
            const terme = `%${q.trim()}%`;
            parametres.push(terme, terme, terme);
        }

        sql += " ORDER BY date_debut ASC";

        // Execution de la requete SQL
        const [evenements] = await pool.execute(sql, parametres);

        // Conversion des donnees au format attendu par l'API
        const resultat = evenements.map((evenement) => ({
            id: evenement.id,
            titre: evenement.titre,
            dateDebut: new Date(evenement.date_debut + "Z").toISOString(),
            dateFin: new Date(evenement.date_fin + "Z").toISOString(),
            lieu: evenement.lieu,
            description: evenement.description,
            recurrence: evenement.recurrence
        }));

        return reponse.status(200).json(resultat);

    } catch (erreur) {
        console.error("Erreur consultation evenements :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Impossible de recuperer les evenements."
        });
    }
});

// 3. CONSULTATION D'UN EVENEMENT PAR SON ID

routeur.get("/:id", verifierAuthentification, async (requete, reponse) => {
    try {
        const id = Number(requete.params.id);

        // Verification de l'identifiant
        if (!Number.isInteger(id) || id <= 0) {
            return reponse.status(400).json({
                code: "ID_INVALIDE",
                message: "L'identifiant de l'evenement est invalide."
            });
        }

        // Recherche de l'evenement appartenant a l'utilisateur connecte
        const [evenements] = await pool.execute(
            `SELECT id, titre, date_debut, date_fin, lieu, description, recurrence
             FROM evenements
             WHERE id = ? AND utilisateur_id = ?`,
            [id, requete.utilisateur.id]
        );

        // Verification de l'existence de l'evenement
        if (evenements.length === 0) {
            return reponse.status(404).json({
                code: "EVENEMENT_INTROUVABLE",
                message: "Cet evenement est introuvable."
            });
        }

        const evenement = evenements[0];

        return reponse.status(200).json({
            id: evenement.id,
            titre: evenement.titre,
            dateDebut: new Date(evenement.date_debut + "Z").toISOString(),
            dateFin: new Date(evenement.date_fin + "Z").toISOString(),
            lieu: evenement.lieu,
            description: evenement.description,
            recurrence: evenement.recurrence
        });

    } catch (erreur) {
        console.error("Erreur consultation evenement :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Impossible de recuperer cet evenement."
        });
    }
});

// 4. MODIFICATION D'UN EVENEMENT

routeur.put("/:id", verifierAuthentification, async (requete, reponse) => {
    try {
        const id = Number(requete.params.id);

        // Verification de l'identifiant
        if (!Number.isInteger(id) || id <= 0) {
            return reponse.status(400).json({
                code: "ID_INVALIDE",
                message: "L'identifiant de l'evenement est invalide."
            });
        }

        const {
            titre,
            dateDebut,
            dateFin,
            lieu,
            description,
            recurrence
        } = requete.body;

        // Verification des champs obligatoires
        if (
            typeof titre !== "string" ||
            titre.trim() === "" ||
            typeof dateDebut !== "string" ||
            typeof dateFin !== "string"
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Le titre, la date de debut et la date de fin sont obligatoires."
            });
        }

        // Verification des dates
        const debut = new Date(dateDebut);
        const fin = new Date(dateFin);

        if (
            Number.isNaN(debut.getTime()) ||
            Number.isNaN(fin.getTime())
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Les dates fournies ne sont pas valides."
            });
        }

        if (fin <= debut) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "La date de fin doit etre posterieure a la date de debut."
            });
        }

        // Verification de l'existence de l'evenement
        const [evenementsExistants] = await pool.execute(
            `SELECT id
             FROM evenements
             WHERE id = ? AND utilisateur_id = ?`,
            [id, requete.utilisateur.id]
        );

        if (evenementsExistants.length === 0) {
            return reponse.status(404).json({
                code: "EVENEMENT_INTROUVABLE",
                message: "Cet evenement est introuvable."
            });
        }

        // Conversion des dates en UTC
        const debutUTC = debut.toISOString().slice(0, 19).replace("T", " ");
        const finUTC = fin.toISOString().slice(0, 19).replace("T", " ");

        const conflits = await rechercherConflits(pool, {
            utilisateurId: requete.utilisateur.id,
            debutUTC,
            finUTC,
            evenementId: id
        });

        if (conflits.length && requete.query.confirmerConflit !== "true") {
            return reponse.status(409).json({
                code: "CONFLIT_HORAIRES",
                message: "Cet événement chevauche un ou plusieurs événements existants.",
                conflits
            });
        }

        // Mise a jour de l'evenement dans MySQL
        await pool.execute(
            `UPDATE evenements
             SET titre = ?,
                 date_debut = ?,
                 date_fin = ?,
                 lieu = ?,
                 description = ?,
                 recurrence = ?
             WHERE id = ? AND utilisateur_id = ?`,
            [
                titre.trim(),
                debutUTC,
                finUTC,
                lieu ?? null,
                description ?? null,
                recurrence ?? null,
                id,
                requete.utilisateur.id
            ]
        );

        // Recuperation de l'evenement modifie
        const [evenements] = await pool.execute(
            `SELECT id, titre, date_debut, date_fin, lieu, description, recurrence
             FROM evenements
             WHERE id = ? AND utilisateur_id = ?`,
            [id, requete.utilisateur.id]
        );

        const evenement = evenements[0];

        return reponse.status(200).json({
            id: evenement.id,
            titre: evenement.titre,
            dateDebut: new Date(evenement.date_debut + "Z").toISOString(),
            dateFin: new Date(evenement.date_fin + "Z").toISOString(),
            lieu: evenement.lieu,
            description: evenement.description,
            recurrence: evenement.recurrence
        });

    } catch (erreur) {
        console.error("Erreur modification evenement :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Impossible de modifier cet evenement."
        });
    }
});

// 5. SUPPRESSION D'UN EVENEMENT

routeur.delete("/:id", verifierAuthentification, async (requete, reponse) => {
    try {
        const id = Number(requete.params.id);

        // Verification de l'identifiant
        if (!Number.isInteger(id) || id <= 0) {
            return reponse.status(400).json({
                code: "ID_INVALIDE",
                message: "L'identifiant de l'evenement est invalide."
            });
        }

        // Suppression uniquement si l'evenement appartient a l'utilisateur
        const [resultat] = await pool.execute(
            `DELETE FROM evenements
             WHERE id = ? AND utilisateur_id = ?`,
            [id, requete.utilisateur.id]
        );

        if (resultat.affectedRows === 0) {
            return reponse.status(404).json({
                code: "EVENEMENT_INTROUVABLE",
                message: "Cet evenement est introuvable."
            });
        }

        // Reponse 204 : suppression reussie, sans contenu
        return reponse.status(204).send();

    } catch (erreur) {
        console.error("Erreur suppression evenement :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Impossible de supprimer cet evenement."
        });
    }
});

// EXPORTATION DU ROUTEUR


module.exports = routeur;

