const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { randomUUID, randomBytes, createHash } = require("crypto");
const pool = require("../config/database");
const verifierAuthentification = require("../middlewares/auth.middleware");

const routeur = express.Router();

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
            return reponse.status(400).json({ code: "MOT_DE_PASSE_INVALIDE", message: "Le mot de passe doit contenir au moins 8 caractères." });
        }

        const emailNormalise = email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalise)) {
            return reponse.status(400).json({ code: "EMAIL_INVALIDE", message: "Adresse email invalide." });
        }

        const [utilisateurs] = await pool.execute("SELECT id FROM utilisateurs WHERE email = ?", [emailNormalise]);
        if (utilisateurs.length) {
            return reponse.status(409).json({ code: "EMAIL_DEJA_UTILISE", message: "Cette adresse email est déjà utilisée." });
        }

        const motDePasseHash = await bcrypt.hash(motDePasse, 12);
        const [resultat] = await pool.execute(
            "INSERT INTO utilisateurs (nom, email, mot_de_passe_hash, consentement_ia) VALUES (?, ?, ?, ?)",
            [nom.trim(), emailNormalise, motDePasseHash, 1]
        );

        return reponse.status(201).json({
            message: "Compte créé avec succès.",
            utilisateur: { id: resultat.insertId, nom: nom.trim(), email: emailNormalise, statut: "actif" }
        });
    } catch (erreur) {
        console.error("Erreur inscription :", erreur);
        return reponse.status(500).json({ code: "ERREUR_SERVEUR", message: "Une erreur est survenue lors de l'inscription." });
    }
});

routeur.post("/login", async (requete, reponse) => {
    try {
        const { email, motDePasse } = requete.body;
        if (!email || !motDePasse) {
            return reponse.status(400).json({ code: "DONNEES_INVALIDES", message: "L'email et le mot de passe sont obligatoires." });
        }

        const emailNormalise = email.trim().toLowerCase();
        const [utilisateurs] = await pool.execute(
            "SELECT id, nom, email, statut, mot_de_passe_hash FROM utilisateurs WHERE email = ?",
            [emailNormalise]
        );
        if (!utilisateurs.length) {
            return reponse.status(401).json({ code: "IDENTIFIANTS_INVALIDES", message: "Email ou mot de passe incorrect." });
        }

        const utilisateur = utilisateurs[0];
        const motDePasseValide = await bcrypt.compare(motDePasse, utilisateur.mot_de_passe_hash);
        if (!motDePasseValide) {
            return reponse.status(401).json({ code: "IDENTIFIANTS_INVALIDES", message: "Email ou mot de passe incorrect." });
        }
        if (utilisateur.statut !== "actif") {
            return reponse.status(403).json({ code: "COMPTE_SUSPENDU", message: "Ce compte est suspendu." });
        }

        const jti = randomUUID();
        const jeton = jwt.sign({ id: utilisateur.id, jti }, process.env.JWT_SECRET, { expiresIn: "1h" });
        await pool.execute(
            "INSERT INTO sessions (utilisateur_id, jti, expire_le) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))",
            [utilisateur.id, jti]
        );

        return reponse.status(200).json({
            jetonAcces: jeton,
            expireDans: 3600,
            utilisateur: { id: utilisateur.id, nom: utilisateur.nom, email: utilisateur.email, statut: utilisateur.statut }
        });
    } catch (erreur) {
        console.error("Erreur connexion :", erreur);
        return reponse.status(500).json({ code: "ERREUR_SERVEUR", message: "Une erreur est survenue lors de la connexion." });
    }
});

routeur.post("/logout", verifierAuthentification, async (requete, reponse) => {
    try {
        await pool.execute(
            "UPDATE sessions SET revoque_le = UTC_TIMESTAMP() WHERE utilisateur_id = ? AND jti = ? AND revoque_le IS NULL",
            [requete.utilisateur.id, requete.utilisateur.jti]
        );
        return reponse.status(204).send();
    } catch (erreur) {
        console.error("Erreur déconnexion :", erreur);
        return reponse.status(500).json({ code: "ERREUR_SERVEUR", message: "Une erreur est survenue lors de la déconnexion." });
    }
});

routeur.post("/password-reset/request", async (requete, reponse) => {
    try {
        const email = requete.body?.email;
        if (typeof email !== "string" || !email.trim()) {
            return reponse.status(400).json({ code: "DONNEES_INVALIDES", message: "L'adresse email est obligatoire." });
        }

        const emailNormalise = email.trim().toLowerCase();
        const [utilisateurs] = await pool.execute("SELECT id FROM utilisateurs WHERE email = ?", [emailNormalise]);

        if (utilisateurs.length) {
            const token = randomBytes(32).toString("hex");
            const tokenHash = createHash("sha256").update(token).digest("hex");
            await pool.execute(
                "UPDATE demandes_reinitialisation SET utilise_le = COALESCE(utilise_le, UTC_TIMESTAMP()) WHERE utilisateur_id = ? AND utilise_le IS NULL",
                [utilisateurs[0].id]
            );
            await pool.execute(
                "INSERT INTO demandes_reinitialisation (utilisateur_id, token_hash, expire_le) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 30 MINUTE))",
                [utilisateurs[0].id, tokenHash]
            );

            if (process.env.PASSWORD_RESET_RETURN_TOKEN === "true") {
                return reponse.status(200).json({
                    message: "Lien de réinitialisation créé.",
                    jetonReinitialisation: token
                });
            }
        }

        return reponse.status(200).json({
            message: "Si cette adresse existe, un lien de réinitialisation a été envoyé."
        });
    } catch (erreur) {
        console.error("Erreur demande réinitialisation :", erreur);
        return reponse.status(500).json({ code: "ERREUR_SERVEUR", message: "Impossible de traiter la demande." });
    }
});

routeur.post("/password-reset/confirm", async (requete, reponse) => {
    try {
        const token = requete.body?.token;
        const nouveauMotDePasse = requete.body?.motDePasse;
        if (typeof token !== "string" || !token.trim() ||
            typeof nouveauMotDePasse !== "string" || nouveauMotDePasse.length < 8) {
            return reponse.status(400).json({
                code: "DONNEES_INVALIDES",
                message: "Le jeton est requis et le mot de passe doit contenir au moins 8 caractères."
            });
        }

        const tokenHash = createHash("sha256").update(token.trim()).digest("hex");
        const connexion = await pool.getConnection();
        try {
            await connexion.beginTransaction();
            const [demandes] = await connexion.execute(
                `SELECT id, utilisateur_id FROM demandes_reinitialisation
                 WHERE token_hash = ? AND utilise_le IS NULL AND expire_le > UTC_TIMESTAMP()
                 FOR UPDATE`,
                [tokenHash]
            );
            if (!demandes.length) {
                await connexion.rollback();
                return reponse.status(400).json({ code: "LIEN_INVALIDE", message: "Le lien est invalide ou expiré." });
            }

            const motDePasseHash = await bcrypt.hash(nouveauMotDePasse, 12);
            await connexion.execute("UPDATE utilisateurs SET mot_de_passe_hash = ? WHERE id = ?", [motDePasseHash, demandes[0].utilisateur_id]);
            await connexion.execute("UPDATE demandes_reinitialisation SET utilise_le = UTC_TIMESTAMP() WHERE id = ?", [demandes[0].id]);
            await connexion.execute("UPDATE sessions SET revoque_le = UTC_TIMESTAMP() WHERE utilisateur_id = ? AND revoque_le IS NULL", [demandes[0].utilisateur_id]);
            await connexion.commit();
            return reponse.status(200).json({ message: "Mot de passe réinitialisé avec succès." });
        } catch (erreur) {
            await connexion.rollback();
            throw erreur;
        } finally {
            connexion.release();
        }
    } catch (erreur) {
        console.error("Erreur confirmation réinitialisation :", erreur);
        return reponse.status(500).json({ code: "ERREUR_SERVEUR", message: "Impossible de réinitialiser le mot de passe." });
    }
});

module.exports = routeur;
