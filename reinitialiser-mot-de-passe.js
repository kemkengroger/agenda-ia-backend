require("dotenv").config();
const bcrypt = require("bcrypt");
const pool = require("./src/config/database");

(async () => {
    try {
        const hash = await bcrypt.hash(process.env.NOUVEAU_MDP, 12);

        const [resultat] = await pool.execute(
            "UPDATE utilisateurs SET mot_de_passe_hash = ? WHERE id = ? AND email = ?",
            [hash, 1, "test.agenda@example.com"]
        );

        console.log(resultat.affectedRows === 1
            ? "Mot de passe réinitialisé avec succès."
            : "Aucun compte modifié.");
    } catch (erreur) {
        console.error(erreur.message);
    } finally {
        await pool.end();
    }
})();
