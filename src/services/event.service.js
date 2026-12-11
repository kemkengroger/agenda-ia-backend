const { DateTime } = require("luxon");

function formaterDateUTC(valeur) {
    const date = valeur instanceof Date
        ? DateTime.fromJSDate(valeur, { zone: "utc" })
        : DateTime.fromSQL(String(valeur), { zone: "utc" });

    if (!date.isValid) {
        throw new Error("DATE_EVENEMENT_INVALIDE");
    }

    return date.toUTC().toISO();
}

async function rechercherConflits(pool, { utilisateurId, debutUTC, finUTC, evenementId = null, connexion = null }) {
    const execute = connexion ? connexion.execute.bind(connexion) : pool.execute.bind(pool);
    let sql = `
        SELECT id, titre, date_debut, date_fin, lieu, description, recurrence
        FROM evenements
        WHERE utilisateur_id = ?
          AND date_debut < ?
          AND date_fin > ?
    `;
    const params = [utilisateurId, finUTC, debutUTC];

    if (evenementId) {
        sql += " AND id <> ?";
        params.push(evenementId);
    }

    const [conflits] = await execute(sql, params);

    return conflits.map((evenement) => ({
        id: evenement.id,
        titre: evenement.titre,
        dateDebut: formaterDateUTC(evenement.date_debut),
        dateFin: formaterDateUTC(evenement.date_fin),
        lieu: evenement.lieu,
        description: evenement.description,
        recurrence: evenement.recurrence
    }));
}

async function rechercherEvenementsDansPeriode(
    pool,
    { utilisateurId, debutUTC, finUTC, evenementId = null, connexion = null }
) {
    const execute = connexion ? connexion.execute.bind(connexion) : pool.execute.bind(pool);
    let sql = `
        SELECT id, titre, date_debut, date_fin, lieu, description, recurrence
        FROM evenements
        WHERE utilisateur_id = ?
          AND date_debut < ?
          AND date_fin > ?
    `;
    const params = [utilisateurId, finUTC, debutUTC];

    if (evenementId) {
        sql += " AND id <> ?";
        params.push(evenementId);
    }

    sql += " ORDER BY date_debut ASC";

    const [evenements] = await execute(sql, params);

    return evenements.map((evenement) => ({
        id: evenement.id,
        titre: evenement.titre,
        dateDebut: formaterDateUTC(evenement.date_debut),
        dateFin: formaterDateUTC(evenement.date_fin),
        lieu: evenement.lieu,
        description: evenement.description,
        recurrence: evenement.recurrence
    }));
}

module.exports = { rechercherConflits, rechercherEvenementsDansPeriode };
