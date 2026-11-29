
const express = require("express");
const bcrypt = require("bcrypt");
const pool = require("../config/database");

const routeur = express.Router();

// Inscription d'un nouvel utilisateur
routeur.post("/register", async (requete, reponse) => {
    try {
        const { nom, email, motDePasse, consentementIA } = requete.body;

        // Vérification des champs obligatoires
        if (!nom || !email || !motDePasse || consentementIA !== true) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Tous les champs sont obligatoires et le consentement IA doit être accepté."
            });
        }

        // Vérification du mot de passe
        if (motDePasse.length < 8) {
            return reponse.status(400).json({
                code: "MOT_DE_PASSE_INVALIDE",
                message: "Le mot de passe doit contenir au moins 8 caractères."
            });
        }

        // Vérification de l'adresse email
        const emailNormalise = email.trim().toLowerCase();

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalise)) {
            return reponse.status(400).json({
                code: "EMAIL_INVALIDE",
                message: "Adresse email invalide."
            });
        }

        // Vérification de l'existence du compte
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

        // Hachage du mot de passe
        const motDePasseHash = await bcrypt.hash(motDePasse, 12);

        // Enregistrement dans MySQL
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

module.exports = routeur;


// Connexion d'un utilisateur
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

        // Recherche de l'utilisateur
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

        // Vérification du mot de passe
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

        // Création du jeton JWT
        const jeton = require("jsonwebtoken").sign(
            { id: utilisateur.id },
            process.env.JWT_SECRET,
            { expiresIn: "1h" }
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
