
const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { randomUUID } = require("crypto");
const pool = require("../config/database");
const verifierAuthentification = require("../middlewares/auth.middleware");

const routeur = express.Router();

// INSCRIPTION D'UN UTILISATEUR
routeur.post("/register", async (requete, reponse) => {
    try {
        const { nom, email, motDePasse, consentementIA } = requete.body;

        if (!nom || !email || !motDePasse || consentementIA !== true) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Tous les champs sont obligatoires et le consentement IA doit être accepté."
            });
        }

        if (motDePasse.length < 8) {
            return reponse.status(400).json({
                code: "MOT_DE_PASSE_INVALIDE",
                message: "Le mot de passe doit contenir au moins 8 caractères."
            });
        }

        const emailNormalise = email.trim().toLowerCase();

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalise)) {
            return reponse.status(400).json({
                code: "EMAIL_INVALIDE",
                message: "Adresse email invalide."
            });
        }

        const [utilisateurs] = await pool.execute(
            "SELECT id FROM utilisateurs WHERE email = ?",
            [emailNormalise]
        );

        if (utilisateurs.length > 0) {
            return reponse.status(409).json({
                code: "EMAIL_DEJA_UTILISE",
                message: "Cette adresse email est déjà utilisée."
            });
        }

        const motDePasseHash = await bcrypt.hash(motDePasse, 12);

        const [resultat] = await pool.execute(
            `INSERT INTO utilisateurs
            (nom, email, mot_de_passe_hash, consentement_ia)
            VALUES (?, ?, ?, ?)`,
            [nom.trim(), emailNormalise, motDePasseHash, 1]
        );

        return reponse.status(201).json({
            message: "Compte créé avec succès.",
            utilisateur: {
                id: resultat.insertId,
                nom: nom.trim(),
                email: emailNormalise,
                statut: "actif"
            }
        });

    } catch (erreur) {
        console.error("Erreur inscription :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Une erreur est survenue lors de l'inscription."
        });
    }
});


// CONNEXION D'UN UTILISATEUR
routeur.post("/login", async (requete, reponse) => {
    try {
        const { email, motDePasse } = requete.body;

        if (!email || !motDePasse) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "L'email et le mot de passe sont obligatoires."
            });
        }

        const emailNormalise = email.trim().toLowerCase();

        const [utilisateurs] = await pool.execute(
            `SELECT id, nom, email, statut, mot_de_passe_hash
             FROM utilisateurs WHERE email = ?`,
            [emailNormalise]
        );

        if (utilisateurs.length === 0) {
            return reponse.status(401).json({
                code: "IDENTIFIANTS_INVALIDES",
                message: "Email ou mot de passe incorrect."
            });
        }

        const utilisateur = utilisateurs[0];

        const motDePasseValide = await bcrypt.compare(
            motDePasse,
            utilisateur.mot_de_passe_hash
        );

        if (!motDePasseValide || utilisateur.statut !== "actif") {
            return reponse.status(401).json({
                code: "IDENTIFIANTS_INVALIDES",
                message: "Email ou mot de passe incorrect."
            });
        }

        // Création de l'identifiant unique de session
        const jti = randomUUID();

        // Génération du JWT
        const jeton = jwt.sign(
            {
                id: utilisateur.id,
                jti: jti
            },
            process.env.JWT_SECRET,
            { expiresIn: "1h" }
        );

        // Enregistrement de la session dans MySQL
        await pool.execute(
            `INSERT INTO sessions
            (utilisateur_id, jti, expire_le)
            VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))`,
            [utilisateur.id, jti]
        );

        return reponse.status(200).json({
            jetonAcces: jeton,
            expireDans: 3600,
            utilisateur: {
                id: utilisateur.id,
                nom: utilisateur.nom,
                email: utilisateur.email,
                statut: utilisateur.statut
            }
        });

    } catch (erreur) {
        console.error("Erreur connexion :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Une erreur est survenue lors de la connexion."
        });
    }
});

module.exports = routeur;


// DECONNEXION D'UN UTILISATEUR
routeur.post("/logout", verifierAuthentification, async (requete, reponse) => {
    try {
        // Révocation de la session actuelle dans MySQL
        await pool.execute(
            `UPDATE sessions
             SET revoque_le = UTC_TIMESTAMP()
             WHERE utilisateur_id = ?
             AND jti = ?
             AND revoque_le IS NULL`,
            [requete.utilisateur.id, requete.utilisateur.jti]
        );

        return reponse.status(200).json({
            message: "Déconnexion effectuée avec succès."
        });

    } catch (erreur) {
        console.error("Erreur déconnexion :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Une erreur est survenue lors de la déconnexion."
        });
    }
});

