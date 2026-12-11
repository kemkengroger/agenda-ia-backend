const express = require("express");
const pool = require("../config/database");
const verifierAuthentification = require("../middlewares/auth.middleware");
const {
    analyserDemandeIA,
    formulerConflitIA
} = require("../services/ai.service");
const {
    rechercherConflits,
    rechercherEvenementsDansPeriode
} = require("../services/event.service");
const {
    obtenirJourLocal,
    calculerCreneauxAlternatifs,
    formulerMessageConflit
} = require("../services/availability.service");

const routeur = express.Router();

function convertirDateUTC(date) {
    const valeur = new Date(date);

    if (Number.isNaN(valeur.getTime())) {
        return null;
    }

    return valeur.toISOString().slice(0, 19).replace("T", " ");
}

function formaterEvenement(evenement) {
    return {
        id: evenement.id,
        titre: evenement.titre,
        dateDebut: evenement.date_debut
            ? new Date(evenement.date_debut).toISOString()
            : null,
        dateFin: evenement.date_fin
            ? new Date(evenement.date_fin).toISOString()
            : null,
        lieu: evenement.lieu,
        description: evenement.description,
        recurrence: evenement.recurrence
    };
}

function formaterProposition(p) {
    const conflits = typeof p.conflits === "string"
        ? JSON.parse(p.conflits)
        : p.conflits || [];

    return {
        id: p.id,
        action: p.action,
        statut: p.statut,
        evenement: p.evenement_titre ? {
            titre: p.evenement_titre,
            dateDebut: p.evenement_date_debut
                ? new Date(p.evenement_date_debut).toISOString()
                : null,
            dateFin: p.evenement_date_fin
                ? new Date(p.evenement_date_fin).toISOString()
                : null,
            lieu: p.evenement_lieu,
            description: p.evenement_description,
            recurrence: p.evenement_recurrence
        } : null,
        evenementCibleId: p.evenement_cible_id,
        messageIA: p.message_ia,
        conflits,
        alternatives: typeof p.alternatives === "string"
            ? JSON.parse(p.alternatives)
            : p.alternatives || [],
        conflitDetecte: conflits.length > 0,
        validationRequise: p.statut === "en_attente"
    };
}

function validerEvenement(e) {
    if (
        !e ||
        typeof e.titre !== "string" ||
        !e.titre.trim() ||
        typeof e.dateDebut !== "string" ||
        typeof e.dateFin !== "string"
    ) {
        return false;
    }

    // Les dates doivent être au format ISO 8601 UTC
    const formatUTC =
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

    if (
        !formatUTC.test(e.dateDebut) ||
        !formatUTC.test(e.dateFin)
    ) {
        return false;
    }

    const debut = new Date(e.dateDebut);
    const fin = new Date(e.dateFin);

    return (
        !Number.isNaN(debut.getTime()) &&
        !Number.isNaN(fin.getTime()) &&
        fin > debut
    );
}

// US12 : ENVOYER UNE DEMANDE A L'ASSISTANT IA

routeur.post("/requests", verifierAuthentification, async (requete, reponse) => {
    try {
        const { texte, typeSaisie, fuseauHoraire, dateReference } = requete.body;

        if (
            typeof texte !== "string" ||
            !texte.trim() ||
            typeof fuseauHoraire !== "string" ||
            !fuseauHoraire.trim()
        ) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Le texte et le fuseau horaire sont obligatoires."
            });
        }
        // Vérifier que le fuseau horaire est reconnu par le système
        try {
            new Intl.DateTimeFormat("fr-FR", {
                timeZone: fuseauHoraire
            });
        } catch {
            return reponse.status(400).json({
                code: "FUSEAU_HORAIRE_INVALIDE",
                message: "Le fuseau horaire fourni n'est pas reconnu."
            });
        }

        if (!["texte", "voix"].includes(typeSaisie)) {
            return reponse.status(400).json({
                code: "TYPE_SAISIE_INVALIDE",
                message: "Le type de saisie doit être texte ou voix."
            });
        }

        if (texte.trim().length > 5000) {
            return reponse.status(400).json({
                code: "TEXTE_TROP_LONG",
                message: "La demande ne doit pas dépasser 5000 caractères."
            });
        }

        if (dateReference && !convertirDateUTC(dateReference)) {
            return reponse.status(400).json({
                code: "DATE_INVALIDE",
                message: "La date de référence est invalide."
            });
        }

        const [utilisateurs] = await pool.execute(
            `SELECT consentement_ia, mode_validation
             FROM utilisateurs WHERE id = ?`,
            [requete.utilisateur.id]
        );

        if (!utilisateurs.length || Number(utilisateurs[0].consentement_ia) !== 1) {
            return reponse.status(403).json({
                code: "CONSENTEMENT_IA_REQUIS",
                message: "Vous devez autoriser le traitement de vos données par l'IA."
            });
        }

        const [evenements] = await pool.execute(
            `SELECT id, titre, date_debut, date_fin, lieu, description, recurrence
             FROM evenements
             WHERE utilisateur_id = ?
             ORDER BY date_debut ASC
             LIMIT 100`,
            [requete.utilisateur.id]
        );

        const analyse = await analyserDemandeIA({
            texte: texte.trim(),
            fuseauHoraire,
            dateReference,
            evenements: evenements.map(formaterEvenement)
        });

        if (
            analyse.statut === "traite" &&
            analyse.propositions.some(p =>
                !["ajout", "modification", "suppression"].includes(p.action)
            )
        ) {
            throw new Error("ACTION_IA_INVALIDE");
        }

        const connexion = await pool.getConnection();

        try {
            await connexion.beginTransaction();

            const [demande] = await connexion.execute(
                `INSERT INTO demandes_ia
                 (utilisateur_id, texte, type_saisie, fuseau_horaire,
                  date_reference, statut, question)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    requete.utilisateur.id,
                    texte.trim(),
                    typeSaisie,
                    fuseauHoraire,
                    dateReference ? convertirDateUTC(dateReference) : null,
                    analyse.statut,
                    analyse.question || null
                ]
            );

            const demandeId = demande.insertId;
            const propositionsRetour = [];

            for (const p of analyse.propositions) {
                const evenement = p.evenement || null;

                if (
                    (p.action === "ajout" || p.action === "modification") &&
                    !validerEvenement(evenement)
                ) {
                    throw new Error("EVENEMENT_IA_INVALIDE");
                }

                let cibleId = p.evenementCibleId || null;

                if (p.action === "modification" || p.action === "suppression") {
                    if (!Number.isInteger(Number(cibleId)) || Number(cibleId) <= 0) {
                        throw new Error("CIBLE_IA_INVALIDE");
                    }

                    const [cibles] = await connexion.execute(
                        `SELECT id FROM evenements
                         WHERE id = ? AND utilisateur_id = ?`,
                        [cibleId, requete.utilisateur.id]
                    );

                    if (!cibles.length) {
                        throw new Error("EVENEMENT_CIBLE_INTROUVABLE");
                    }
                }

                let conflits = [];
                let alternatives = [];
                if ((p.action === "ajout" || p.action === "modification") && evenement) {
                    conflits = await rechercherConflits(pool, {
                        utilisateurId: requete.utilisateur.id,
                        debutUTC: convertirDateUTC(evenement.dateDebut),
                        finUTC: convertirDateUTC(evenement.dateFin),
                        evenementId: p.action === "modification" ? cibleId : null,
                        connexion
                    });

                    if (conflits.length) {
                        const jour = obtenirJourLocal(
                            evenement.dateDebut,
                            fuseauHoraire
                        );
                        const evenementsJour = await rechercherEvenementsDansPeriode(
                            pool,
                            {
                                utilisateurId: requete.utilisateur.id,
                                debutUTC: convertirDateUTC(jour.debutUTC.toISO()),
                                finUTC: convertirDateUTC(jour.finUTC.toISO()),
                                evenementId: p.action === "modification" ? cibleId : null,
                                connexion
                            }
                        );

                        alternatives = calculerCreneauxAlternatifs({
                            debutUTC: evenement.dateDebut,
                            finUTC: evenement.dateFin,
                            fuseauHoraire,
                            evenements: evenementsJour
                        });
                        const messageControle = formulerMessageConflit({
                            evenement,
                            conflits,
                            alternatives,
                            fuseauHoraire
                        });
                        p.messageIA = await formulerConflitIA({
                            evenement,
                            conflits,
                            alternatives,
                            fuseauHoraire,
                            evenementsExistants: evenementsJour,
                            messageControle
                        });
                    }
                }

                const modeAutomatique = utilisateurs[0].mode_validation === "automatique";
                let statut = "en_attente";
                let evenementApplique = null;

                if (p.action === "ajout" && modeAutomatique && conflits.length === 0) {
                    const [creation] = await connexion.execute(
                        `INSERT INTO evenements
                         (utilisateur_id, titre, date_debut, date_fin, lieu, description, recurrence)
                         VALUES (?, ?, ?, ?, ?, ?, ?)`,
                        [
                            requete.utilisateur.id,
                            evenement.titre.trim(),
                            convertirDateUTC(evenement.dateDebut),
                            convertirDateUTC(evenement.dateFin),
                            evenement.lieu ?? null,
                            evenement.description ?? null,
                            evenement.recurrence ?? null
                        ]
                    );
                    const [resultat] = await connexion.execute(
                        "SELECT * FROM evenements WHERE id = ? AND utilisateur_id = ?",
                        [creation.insertId, requete.utilisateur.id]
                    );
                    evenementApplique = formaterEvenement(resultat[0]);
                    statut = "appliquee";
                }

                const [creation] = await connexion.execute(
                    `INSERT INTO propositions
                     (demande_id, action, statut,
                      evenement_titre, evenement_date_debut, evenement_date_fin,
                      evenement_lieu, evenement_description, evenement_recurrence,
                      evenement_cible_id, message_ia, conflits, alternatives)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        demandeId,
                        p.action,
                        statut,
                        evenement?.titre?.trim() || null,
                        evenement ? convertirDateUTC(evenement.dateDebut) : null,
                        evenement ? convertirDateUTC(evenement.dateFin) : null,
                        evenement?.lieu ?? null,
                        evenement?.description ?? null,
                        evenement?.recurrence ?? null,
                        cibleId,
                        p.messageIA || null,
                        JSON.stringify(conflits),
                        JSON.stringify(alternatives)
                    ]
                );

                propositionsRetour.push({
                    id: creation.insertId,
                    action: p.action,
                    statut,
                    evenement: evenementApplique || evenement,
                    evenementCibleId: cibleId,
                    messageIA: p.messageIA || null,
                    conflits,
                    alternatives,
                    conflitDetecte: conflits.length > 0,
                    validationRequise: statut === "en_attente"
                });
            }

            await connexion.commit();

            return reponse.status(200).json({
                demandeId,
                statut: analyse.statut,
                question: analyse.question || null,
                propositions: propositionsRetour
            });

        } catch (erreur) {
            await connexion.rollback();
            throw erreur;
        } finally {
            connexion.release();
        }

    } catch (erreur) {
        console.error("Erreur demande IA :", erreur.message);

        if (erreur.message === "CONFIGURATION_IA_INCOMPLETE") {
            return reponse.status(503).json({
                code: "IA_NON_CONFIGUREE",
                message: "Le service IA n'est pas correctement configuré."
            });
        }

        if (erreur.message === "ERREUR_FOURNISSEUR_IA" ||
            erreur.message === "REPONSE_IA_VIDE" ||
            erreur.message === "REPONSE_IA_INVALIDE" ||
            erreur.message === "FORMAT_REPONSE_IA_INVALIDE" ||
            erreur.name === "TimeoutError" ||
            erreur.name === "AbortError") {
            return reponse.status(502).json({
                code: "IA_INDISPONIBLE",
                message: "Le fournisseur IA est momentanément indisponible."
            });
        }

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Impossible de traiter la demande IA."
        });
    }
});


// US14 : VALIDER ET APPLIQUER UNE PROPOSITION

routeur.post("/proposals/:id/validate", verifierAuthentification, async (requete, reponse) => {
    const id = Number(requete.params.id);
    const corrections = requete.body?.corrections;

    if (!Number.isInteger(id) || id <= 0) {
        return reponse.status(400).json({
            code: "ID_INVALIDE",
            message: "Identifiant de proposition invalide."
        });
    }

    const connexion = await pool.getConnection();

    try {
        await connexion.beginTransaction();

        const [propositions] = await connexion.execute(
            `SELECT p.*, d.utilisateur_id
             FROM propositions p
             INNER JOIN demandes_ia d ON d.id = p.demande_id
             WHERE p.id = ? AND d.utilisateur_id = ?
             FOR UPDATE`,
            [id, requete.utilisateur.id]
        );

        if (!propositions.length) {
            await connexion.rollback();
            return reponse.status(404).json({
                code: "PROPOSITION_INTROUVABLE",
                message: "Cette proposition est introuvable."
            });
        }

        const p = propositions[0];

        if (!["ajout", "modification", "suppression"].includes(p.action)) {
            await connexion.rollback();

            return reponse.status(400).json({
                code: "ACTION_INVALIDE",
                message: "L'action de cette proposition est invalide."
            });
        }

        if (p.statut !== "en_attente") {
            await connexion.rollback();
            return reponse.status(409).json({
                code: "PROPOSITION_DEJA_TRAITEE",
                message: "Cette proposition a déjà été traitée."
            });
        }

        let evenement = null;

        if (p.action === "ajout" || p.action === "modification") {
            const donnees = corrections || {
                titre: p.evenement_titre,
                dateDebut: p.evenement_date_debut
                    ? new Date(p.evenement_date_debut).toISOString()
                    : null,
                dateFin: p.evenement_date_fin
                    ? new Date(p.evenement_date_fin).toISOString()
                    : null,
                lieu: p.evenement_lieu,
                description: p.evenement_description,
                recurrence: p.evenement_recurrence
            };

            if (!validerEvenement(donnees)) {
                await connexion.rollback();
                return reponse.status(400).json({
                    code: "DONNEES_INVALIDES",
                    message: "Les données de l'événement sont invalides."
                });
            }

            const debutUTC = convertirDateUTC(donnees.dateDebut);
            const finUTC = convertirDateUTC(donnees.dateFin);
            const conflits = await rechercherConflits(pool, {
                utilisateurId: requete.utilisateur.id,
                debutUTC,
                finUTC,
                evenementId: p.action === "modification" ? p.evenement_cible_id : null,
                connexion
            });

            if (conflits.length && requete.query.confirmerConflit !== "true") {
                await connexion.rollback();
                return reponse.status(409).json({
                    code: "CONFLIT_HORAIRES",
                    message: "Cette proposition chevauche un ou plusieurs événements existants.",
                    conflits
                });
            }

            if (p.action === "ajout") {
                const [creation] = await connexion.execute(
                    `INSERT INTO evenements
                     (utilisateur_id, titre, date_debut, date_fin, lieu, description, recurrence)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [
                        requete.utilisateur.id,
                        donnees.titre.trim(),
                        debutUTC,
                        finUTC,
                        donnees.lieu ?? null,
                        donnees.description ?? null,
                        donnees.recurrence ?? null
                    ]
                );

                const [resultat] = await connexion.execute(
                    "SELECT * FROM evenements WHERE id = ? AND utilisateur_id = ?",
                    [creation.insertId, requete.utilisateur.id]
                );

                evenement = formaterEvenement(resultat[0]);

            } else {
                const [cibles] = await connexion.execute(
                    `SELECT id FROM evenements
                     WHERE id = ? AND utilisateur_id = ?`,
                    [p.evenement_cible_id, requete.utilisateur.id]
                );

                if (!cibles.length) {
                    await connexion.rollback();
                    return reponse.status(404).json({
                        code: "EVENEMENT_INTROUVABLE",
                        message: "L'événement à modifier est introuvable."
                    });
                }

                await connexion.execute(
                    `UPDATE evenements
                     SET titre = ?, date_debut = ?, date_fin = ?,
                         lieu = ?, description = ?, recurrence = ?
                     WHERE id = ? AND utilisateur_id = ?`,
                    [
                        donnees.titre.trim(),
                        debutUTC,
                        finUTC,
                        donnees.lieu ?? null,
                        donnees.description ?? null,
                        donnees.recurrence ?? null,
                        p.evenement_cible_id,
                        requete.utilisateur.id
                    ]
                );

                const [resultat] = await connexion.execute(
                    "SELECT * FROM evenements WHERE id = ? AND utilisateur_id = ?",
                    [p.evenement_cible_id, requete.utilisateur.id]
                );

                evenement = formaterEvenement(resultat[0]);
            }
        }

        if (p.action === "suppression") {
            const [suppression] = await connexion.execute(
                `DELETE FROM evenements
                 WHERE id = ? AND utilisateur_id = ?`,
                [p.evenement_cible_id, requete.utilisateur.id]
            );

            if (!suppression.affectedRows) {
                await connexion.rollback();
                return reponse.status(404).json({
                    code: "EVENEMENT_INTROUVABLE",
                    message: "L'événement à supprimer est introuvable."
                });
            }
        }

        await connexion.execute(
            "UPDATE propositions SET statut = 'appliquee' WHERE id = ?",
            [id]
        );

        const [propositionFinale] = await connexion.execute(
            "SELECT * FROM propositions WHERE id = ?",
            [id]
        );

        await connexion.commit();

        return reponse.status(200).json({
            proposition: formaterProposition(propositionFinale[0]),
            ...(evenement ? { evenement } : {})
        });

    } catch (erreur) {
        await connexion.rollback();
        console.error("Erreur validation proposition :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Impossible d'appliquer cette proposition."
        });
    } finally {
        connexion.release();
    }
});


// US13 : CONSULTER LES PROPOSITIONS DE L'ASSISTANT IA

routeur.get("/proposals", verifierAuthentification, async (requete, reponse) => {
    try {
        const [propositions] = await pool.execute(
            `SELECT p.*
             FROM propositions p
             INNER JOIN demandes_ia d ON d.id = p.demande_id
             WHERE d.utilisateur_id = ?
             ORDER BY p.cree_le DESC`,
            [requete.utilisateur.id]
        );

        return reponse.status(200).json({
            propositions: propositions.map(formaterProposition)
        });

    } catch (erreur) {
        console.error("Erreur consultation propositions :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Impossible de récupérer les propositions."
        });
    }
});

// US14 : ANNULER UNE PROPOSITION SANS MODIFIER L'AGENDA

routeur.post("/proposals/:id/cancel", verifierAuthentification, async (requete, reponse) => {
    try {
        const id = Number(requete.params.id);

        if (!Number.isInteger(id) || id <= 0) {
            return reponse.status(400).json({
                code: "ID_INVALIDE",
                message: "Identifiant de proposition invalide."
            });
        }

        const [resultat] = await pool.execute(
            `UPDATE propositions p
             INNER JOIN demandes_ia d ON d.id = p.demande_id
             SET p.statut = 'annulee'
             WHERE p.id = ?
               AND d.utilisateur_id = ?
               AND p.statut = 'en_attente'`,
            [id, requete.utilisateur.id]
        );

        if (!resultat.affectedRows) {
            const [existantes] = await pool.execute(
                `SELECT p.id
                 FROM propositions p
                 INNER JOIN demandes_ia d ON d.id = p.demande_id
                 WHERE p.id = ? AND d.utilisateur_id = ?`,
                [id, requete.utilisateur.id]
            );

            return reponse.status(404).json({
                code: "PROPOSITION_INTROUVABLE",
                message: existantes.length
                    ? "Cette proposition a déjà été traitée."
                    : "Cette proposition est introuvable."
            });
        }

        const [propositions] = await pool.execute(
            "SELECT * FROM propositions WHERE id = ?",
            [id]
        );

        return reponse.status(200).json(
            formaterProposition(propositions[0])
        );

    } catch (erreur) {
        console.error("Erreur annulation proposition :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Impossible d'annuler cette proposition."
        });
    }
});

module.exports = routeur;






