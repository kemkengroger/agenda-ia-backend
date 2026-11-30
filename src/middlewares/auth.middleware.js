
const jwt = require("jsonwebtoken");
const pool = require("../config/database");

// Middleware de vérification de l'authentification
const verifierAuthentification = async (requete, reponse, suite) => {
    try {
        // Récupération de l'en-tête Authorization
        const enteteAutorisation = requete.headers.authorization;

        if (!enteteAutorisation || !enteteAutorisation.startsWith("Bearer ")) {
            return reponse.status(401).json({
                code: "JETON_MANQUANT",
                message: "Vous devez être connecté pour accéder à cette ressource."
            });
        }

        // Extraction du jeton
        const jeton = enteteAutorisation.split(" ")[1];

        // Vérification du JWT
        let donneesJeton;

        try {
            donneesJeton = jwt.verify(jeton, process.env.JWT_SECRET);
        } catch (erreur) {
            return reponse.status(401).json({
                code: "JETON_INVALIDE",
                message: "Votre jeton est invalide ou expiré."
            });
        }

        // Vérification des informations du jeton
        if (!donneesJeton.id || !donneesJeton.jti) {
            return reponse.status(401).json({
                code: "JETON_INVALIDE",
                message: "Les informations du jeton sont invalides."
            });
        }

        // Vérification de la session dans MySQL
        const [sessions] = await pool.execute(
            `SELECT id
             FROM sessions
             WHERE utilisateur_id = ?
             AND jti = ?
             AND revoque_le IS NULL
             AND expire_le > UTC_TIMESTAMP()`,
            [donneesJeton.id, donneesJeton.jti]
        );

        if (sessions.length === 0) {
            return reponse.status(401).json({
                code: "SESSION_INVALIDE",
                message: "Votre session est expirée ou révoquée."
            });
        }

        // Vérification du statut de l'utilisateur
        const [utilisateurs] = await pool.execute(
            `SELECT id, nom, email, statut
             FROM utilisateurs
             WHERE id = ?`,
            [donneesJeton.id]
        );

        if (utilisateurs.length === 0 || utilisateurs[0].statut !== "actif") {
            return reponse.status(401).json({
                code: "UTILISATEUR_INACTIF",
                message: "Votre compte est introuvable ou suspendu."
            });
        }

        // Informations disponibles pour les routes protégées
        requete.utilisateur = {
            id: donneesJeton.id,
            jti: donneesJeton.jti,
            nom: utilisateurs[0].nom,
            email: utilisateurs[0].email
        };

        // Passage à la route suivante
        return suite();

    } catch (erreur) {
        console.error("Erreur middleware authentification :", erreur);

        return reponse.status(500).json({
            code: "ERREUR_SERVEUR",
            message: "Une erreur est survenue lors de la vérification de votre session."
        });
    }
};

module.exports = verifierAuthentification;
