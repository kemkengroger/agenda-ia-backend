const { DateTime } = require("luxon");

function obtenirJourLocal(debutUTC, fuseauHoraire) {
    const instant = DateTime.fromISO(debutUTC, { zone: "utc" });
    const debutLocal = instant.setZone(fuseauHoraire).startOf("day");

    if (!instant.isValid || !debutLocal.isValid) {
        throw new Error("DATE_EVENEMENT_INVALIDE");
    }

    const finLocal = debutLocal.plus({ days: 1 });

    return {
        debutUTC: debutLocal.toUTC(),
        finUTC: finLocal.toUTC()
    };
}

function dateHeureLocale(dateUTC, fuseauHoraire) {
    return DateTime.fromISO(dateUTC, { setZone: true })
        .setZone(fuseauHoraire)
        .toLocaleString({ hour: "2-digit", minute: "2-digit" }, { locale: "fr-FR" });
}

function calculerCreneauxAlternatifs({
    debutUTC,
    finUTC,
    fuseauHoraire,
    evenements,
    limite = 3
}) {
    const demandeDebut = DateTime.fromISO(debutUTC, { setZone: true }).toMillis();
    const demandeFin = DateTime.fromISO(finUTC, { setZone: true }).toMillis();
    const { debutUTC: jourDebut, finUTC: jourFin } = obtenirJourLocal(
        debutUTC,
        fuseauHoraire
    );
    const borneDebut = jourDebut.toMillis();
    const borneFin = jourFin.toMillis();
    const duree = demandeFin - demandeDebut;

    if (
        !Number.isFinite(demandeDebut) ||
        !Number.isFinite(demandeFin) ||
        duree <= 0 ||
        !Array.isArray(evenements)
    ) {
        throw new Error("INTERVALLE_EVENEMENT_INVALIDE");
    }

    const occupes = evenements
        .map((evenement) => ({
            debut: DateTime.fromISO(evenement.dateDebut, { setZone: true }).toMillis(),
            fin: DateTime.fromISO(evenement.dateFin, { setZone: true }).toMillis()
        }))
        .filter(intervalle =>
            Number.isFinite(intervalle.debut) &&
            Number.isFinite(intervalle.fin) &&
            intervalle.debut < borneFin &&
            intervalle.fin > borneDebut
        )
        .map(intervalle => ({
            debut: Math.max(intervalle.debut, borneDebut),
            fin: Math.min(intervalle.fin, borneFin)
        }))
        .sort((a, b) => a.debut - b.debut);

    const intervallesFusionnes = [];
    for (const intervalle of occupes) {
        const precedent = intervallesFusionnes[intervallesFusionnes.length - 1];
        if (precedent && intervalle.debut <= precedent.fin) {
            precedent.fin = Math.max(precedent.fin, intervalle.fin);
        } else {
            intervallesFusionnes.push({ ...intervalle });
        }
    }

    const creneaux = [];
    let curseur = borneDebut;

    for (const occupe of [...intervallesFusionnes, { debut: borneFin, fin: borneFin }]) {
        const finDernierDebutPossible = occupe.debut - duree;
        if (finDernierDebutPossible >= curseur) {
            const debutCandidat = Math.max(
                curseur,
                Math.min(demandeDebut, finDernierDebutPossible)
            );
            creneaux.push({
                debut: debutCandidat,
                fin: debutCandidat + duree
            });
        }
        curseur = Math.max(curseur, occupe.fin);
    }

    return creneaux
        .sort((a, b) =>
            Math.abs(a.debut - demandeDebut) - Math.abs(b.debut - demandeDebut)
        )
        .slice(0, limite)
        .map(creneau => ({
            dateDebut: DateTime.fromMillis(creneau.debut, { zone: "utc" }).toISO(),
            dateFin: DateTime.fromMillis(creneau.fin, { zone: "utc" }).toISO()
        }));
}

function formulerMessageConflit({
    evenement,
    conflits,
    alternatives,
    fuseauHoraire
}) {
    const evenementsEnConflit = conflits.length
        ? `vous avez déjà ${conflits.map(conflit =>
            `« ${conflit.titre} » de ${dateHeureLocale(conflit.dateDebut, fuseauHoraire)} à ${dateHeureLocale(conflit.dateFin, fuseauHoraire)}`
        ).join(", ")}`
        : "un autre événement est déjà présent";
    const debutDemande = dateHeureLocale(evenement.dateDebut, fuseauHoraire);
    const finDemande = dateHeureLocale(evenement.dateFin, fuseauHoraire);
    let message = `Attention, ${evenementsEnConflit}. Le créneau demandé entre ${debutDemande} et ${finDemande} est donc occupé.`;

    if (alternatives.length) {
        const alternative = alternatives[0];
        message += ` Je vous propose plutôt ${dateHeureLocale(alternative.dateDebut, fuseauHoraire)} à ${dateHeureLocale(alternative.dateFin, fuseauHoraire)}. Souhaitez-vous utiliser ce nouveau créneau ?`;
    } else {
        message += " Aucun créneau libre n'a été trouvé ce jour-là dans votre agenda.";
    }

    return message;
}

module.exports = {
    obtenirJourLocal,
    calculerCreneauxAlternatifs,
    formulerMessageConflit
};
