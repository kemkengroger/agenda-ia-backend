const { DateTime } = require("luxon");

const URL_API = process.env.AI_API_URL;
const MODELE_IA = process.env.AI_MODEL;
const CLE_API = process.env.AI_API_KEY;

function convertirDateLocaleEnUTC(dateLocale, fuseauHoraire) {
    // On exige une date locale sans suffixe UTC ni décalage horaire.
    if (
        typeof dateLocale !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})(\.\d{1,3})?$/.test(dateLocale)
    ) {
        return { valide: false };
    }

    const date = DateTime.fromISO(dateLocale, {
        zone: fuseauHoraire
    });

    if (!date.isValid) {
        return { valide: false };
    }

    // Détecter les heures ambiguës lors du changement d'heure.
    if (date.getPossibleOffsets().length !== 1) {
        return { valide: false };
    }

    return {
        valide: true,
        dateUTC: date.toUTC().toISO()
    };
}

function obtenirContexteTemporel(dateReference, fuseauHoraire) {
    const instant = new Date(dateReference);

    const parties = new Intl.DateTimeFormat("en-GB", {
        timeZone: fuseauHoraire,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        weekday: "long",
        hourCycle: "h23",
        timeZoneName: "longOffset"
    }).formatToParts(instant);

    const valeurs = Object.fromEntries(
        parties.map(partie => [partie.type, partie.value])
    );

    return {
        instantUTC: instant.toISOString(),
        dateLocale: `${valeurs.year}-${valeurs.month}-${valeurs.day}`,
        heureLocale: `${valeurs.hour}:${valeurs.minute}:${valeurs.second}`,
        jourSemaine: valeurs.weekday,
        decalageUTC: valeurs.timeZoneName
    };
}

async function demanderJSONIA(messages) {
    if (!URL_API || !MODELE_IA || !CLE_API) {
        throw new Error("CONFIGURATION_IA_INCOMPLETE");
    }

    let url = URL_API.replace(/\/+$/, "");

    if (!url.endsWith("/chat/completions")) {
        url += "/chat/completions";
    }

    let resultat;
    try {
        resultat = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${CLE_API}`
            },
            body: JSON.stringify({
                model: MODELE_IA,
                messages,
                temperature: 0.2,
                response_format: { type: "json_object" }
            }),
            signal: AbortSignal.timeout(60000)
        });
    } catch (erreur) {
        if (erreur.name === "TimeoutError" || erreur.name === "AbortError") {
            throw erreur;
        }
        console.error("Erreur de connexion au fournisseur IA :", erreur.message);
        throw new Error("ERREUR_FOURNISSEUR_IA");
    }

    if (!resultat.ok) {
        const detail = await resultat.text();
        console.error("Erreur fournisseur IA :", resultat.status, detail.slice(0, 500));
        throw new Error("ERREUR_FOURNISSEUR_IA");
    }

    let donnees;
    try {
        donnees = await resultat.json();
    } catch {
        throw new Error("REPONSE_IA_INVALIDE");
    }
    const contenu = donnees.choices?.[0]?.message?.content;

    if (!contenu) {
        throw new Error("REPONSE_IA_VIDE");
    }

    try {
        return JSON.parse(contenu);
    } catch {
        const debut = contenu.indexOf("{");
        const fin = contenu.lastIndexOf("}");

        if (debut === -1 || fin === -1) {
            throw new Error("REPONSE_IA_INVALIDE");
        }

        try {
            return JSON.parse(contenu.slice(debut, fin + 1));
        } catch {
            throw new Error("REPONSE_IA_INVALIDE");
        }
    }
}

async function analyserDemandeIA({ texte, fuseauHoraire, dateReference, evenements }) {
    const instructions = `
Tu es l'assistant intelligent d'une application de gestion d'agenda.

CONTEXTE TEMPOREL ET FUSEAUX HORAIRES :

- L'utilisateur effectue sa demande dans le fuseau horaire indiqué.
- Utilise obligatoirement le contexte temporel fourni dans le message utilisateur.
- Interprète les expressions "aujourd'hui", "demain", "ce soir" et les heures selon la date et l'heure locales de l'utilisateur.
- Interprète toutes les dates et heures dans le fuseau horaire fourni.
- Retourne les dates au format ISO local : AAAA-MM-JJTHH:mm:ss.
- N'ajoute jamais de suffixe Z ni de décalage UTC aux dates retournées.
- Ne convertis jamais toi-même les dates en UTC : le backend effectuera cette conversion avec Luxon.
- Ne confonds jamais l'heure locale de l'utilisateur avec l'heure UTC.
- Ne suppose jamais un décalage horaire fixe.
- Prends en compte les changements d'heure été/hiver à la date de l'événement.
- Si une heure locale n'existe pas ou correspond à deux instants différents lors d'un changement d'heure, demande une précision.

Analyse la demande de l'utilisateur et retourne UNIQUEMENT un objet JSON valide.
N'ajoute aucun texte avant ou après le JSON.

Format obligatoire :
{
  "statut": "traite",
  "question": null,
  "propositions": [
    {
      "action": "ajout",
      "evenement": {
        "titre": "Titre",
        "dateDebut": "2026-12-01T10:00:00",
        "dateFin": "2026-12-01T11:00:00",
        "lieu": null,
        "description": null,
        "recurrence": null
      },
      "evenementCibleId": null,
      "messageIA": "Explication courte",
      "conflits": [],
      "alternatives": []
    }
  ]
}

Règles :
- statut vaut "traite" ou "precision_requise".
- Si des informations indispensables manquent, utilise "precision_requise", pose une question claire et retourne une liste de propositions vide.
- action vaut obligatoirement "ajout", "modification" ou "suppression".
- Pour un ajout, fournis un objet evenement complet.
- Pour une modification ou suppression, utilise l'identifiant exact d'un événement existant dans evenementCibleId.
- N'invente jamais d'identifiant d'événement.
- Pour une modification, fournis l'objet evenement complet avec les nouvelles valeurs.
- Les dates doivent être au format ISO local : AAAA-MM-JJTHH:mm:ss, sans suffixe Z ni décalage UTC.
- La date de fin doit être postérieure à la date de début.
- Si l'utilisateur ne donne pas de durée, demande une précision au lieu d'inventer une durée.
- Respecte le fuseau horaire indiqué par l'utilisateur.
- Ne crée pas de proposition si la demande est ambiguë.
- Les champs facultatifs lieu, description et recurrence peuvent être null.
- conflits et alternatives issus de l'analyse sont provisoires : le backend les recalculera.
- Détecte un conflit uniquement si debutExistant < finDemandee ET finExistant > debutDemandee.
- Deux événements qui se suivent exactement ne sont pas en conflit.
- Utilise uniquement les evenementsExistants fournis, et n'inclus pas evenementCibleId dans les conflits lors d'une modification.
- Ne fabrique jamais de disponibilité ni d'alternative.
- conflits et alternatives doivent être des tableaux.
`;


const instantReference = dateReference
    ? new Date(dateReference)
    : new Date();

const contexteTemporel = obtenirContexteTemporel(
    instantReference,
    fuseauHoraire
);

    const contenuUtilisateur = {
        demande: texte,
        fuseauHoraire,
        contexteTemporel,
        evenementsExistants: evenements
    };

    const analyse = await demanderJSONIA([
        { role: "system", content: instructions },
        {
            role: "user",
            content: JSON.stringify(contenuUtilisateur)
        }
    ]);

    if (
        !["traite", "precision_requise"].includes(analyse.statut) ||
        !Array.isArray(analyse.propositions)
    ) {
        throw new Error("FORMAT_REPONSE_IA_INVALIDE");
    }

    // Conversion des dates locales en UTC avec Luxon
    for (const proposition of analyse.propositions) {
        if (!proposition.evenement) {
            continue;
        }

        const debut = convertirDateLocaleEnUTC(
            proposition.evenement.dateDebut,
            fuseauHoraire
        );

        const fin = convertirDateLocaleEnUTC(
            proposition.evenement.dateFin,
            fuseauHoraire
        );

        if (!debut.valide || !fin.valide) {
            throw new Error("DATE_EVENEMENT_INVALIDE");
        }

        if (new Date(fin.dateUTC) <= new Date(debut.dateUTC)) {
            throw new Error("INTERVALLE_EVENEMENT_INVALIDE");
        }

        proposition.evenement.dateDebut = debut.dateUTC;
        proposition.evenement.dateFin = fin.dateUTC;
    }

    return analyse;
}

async function formulerConflitIA({
    evenement,
    conflits,
    alternatives,
    fuseauHoraire,
    evenementsExistants,
    messageControle
}) {
    const instructions = `
Tu rédiges en français un message court et clair pour expliquer un conflit d'agenda.
Les conflits et alternatives fournis par le backend sont la seule source de vérité.
Le message de référence fourni est factuellement exact : reformule-le sans retirer ni modifier ses informations.
Explique quels événements occupent le créneau demandé. Si une alternative est fournie, propose uniquement la première et demande confirmation.
Si aucune alternative n'est fournie, indique clairement qu'aucun créneau libre n'a été trouvé dans la période examinée.
N'invente aucun titre, horaire, disponibilité, durée ou événement.
Retourne uniquement un objet JSON valide de la forme {"message":"..."}.
`;
    const resultat = await demanderJSONIA([
        { role: "system", content: instructions },
        {
            role: "user",
            content: JSON.stringify({
                fuseauHoraire,
                evenementDemande: evenement,
                evenementsPertinentsDansLaJournee: evenementsExistants,
                evenementsEnConflit: conflits,
                alternativesLibresVerifiees: alternatives,
                messageDeReference: messageControle
            })
        }
    ]);

    if (typeof resultat.message !== "string" || !resultat.message.trim()) {
        throw new Error("FORMAT_REPONSE_IA_INVALIDE");
    }

    return resultat.message.trim();
}

module.exports = { analyserDemandeIA, formulerConflitIA };
