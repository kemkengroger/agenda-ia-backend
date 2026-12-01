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
        dateDebut: new Date(evenement.date_debut + "Z").toISOString(),
        dateFin: new Date(evenement.date_fin + "Z").toISOString(),
        lieu: evenement.lieu,
        description: evenement.description,
        recurrence: evenement.recurrence
    }));
}

module.exports = { rechercherConflits };
