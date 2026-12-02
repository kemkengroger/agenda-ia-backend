require("dotenv").config();
const bcrypt = require("bcrypt");
const pool = require("./src/config/database");

(async () => {
    try {
        const [lignes] = await pool.execute(
            "SELECT mot_de_passe_hash FROM utilisateurs WHERE email = ?",
            ["test.agenda@example.com"]
        );

        if (lignes.length === 0) {
            console.log("COMPTE INTROUVABLE");
            return;
        }

        const mdpSaisi = process.env.MDP_VERIFICATION;

        console.log("Variable reçue :", !!mdpSaisi);
        console.log("Longueur en caractères :", mdpSaisi?.length);
        console.log("Longueur en octets :", Buffer.byteLength(mdpSaisi || "", "utf8"));
        console.log("Espace au début ou à la fin :", mdpSaisi !== mdpSaisi?.trim());

        const correspond = await bcrypt.compare(
            mdpSaisi,
            lignes[0].mot_de_passe_hash
        );

        console.log(correspond
            ? "MOT DE PASSE CORRECT"
            : "MOT DE PASSE DIFFERENT DE CELUI EN BASE");
    } catch (erreur) {
        console.error(erreur.message);
    } finally {
        await pool.end();
    }
})();
