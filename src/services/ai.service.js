const URL_API = process.env.AI_API_URL;
const MODELE_IA = process.env.AI_MODEL;
const CLE_API = process.env.AI_API_KEY;

async function analyserDemandeIA({ texte, fuseauHoraire, dateReference, evenements }) {
    if (!URL_API || !MODELE_IA || !CLE_API) {
        throw new Error("CONFIGURATION_IA_INCOMPLETE");
    }

    let url = URL_API.replace(/\/+$/, "");

    if (!url.endsWith("/chat/completions")) {
        url += "/chat/completions";
    }

    const instructions = `
Tu es l'assistant intelligent d'une application de gestion d'agenda.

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
        "dateDebut": "2026-12-01T09:00:00.000Z",
        "dateFin": "2026-12-01T10:00:00.000Z",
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
- Les dates doivent être au format ISO 8601 UTC.
- La date de fin doit être postérieure à la date de début.
- Si l'utilisateur ne donne pas de durée, demande une précision au lieu d'inventer une durée.
- Respecte le fuseau horaire indiqué par l'utilisateur.
- Ne crée pas de proposition si la demande est ambiguë.
- Les champs facultatifs lieu, description et recurrence peuvent être null.
- conflits et alternatives doivent être des tableaux.
`;

    const contenuUtilisateur = {
        demande: texte,
        fuseauHoraire,
        dateReference: dateReference || new Date().toISOString(),
        evenementsExistants: evenements
    };

    const resultat = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${CLE_API}`
        },
        body: JSON.stringify({
            model: MODELE_IA,
            messages: [
                { role: "system", content: instructions },
                {
                    role: "user",
                    content: JSON.stringify(contenuUtilisateur)
                }
            ],
            temperature: 0.2,
            response_format: { type: "json_object" }
        }),
        signal: AbortSignal.timeout(60000)
    });

    if (!resultat.ok) {
        const detail = await resultat.text();
        console.error("Erreur fournisseur IA :", resultat.status, detail.slice(0, 500));
        throw new Error("ERREUR_FOURNISSEUR_IA");
    }

    const donnees = await resultat.json();
    const contenu = donnees.choices?.[0]?.message?.content;

    if (!contenu) {
        throw new Error("REPONSE_IA_VIDE");
    }

    let analyse;

    try {
        analyse = JSON.parse(contenu);
    } catch {
        const debut = contenu.indexOf("{");
        const fin = contenu.lastIndexOf("}");

        if (debut === -1 || fin === -1) {
            throw new Error("REPONSE_IA_INVALIDE");
        }

        analyse = JSON.parse(contenu.slice(debut, fin + 1));
    }

    if (
        !["traite", "precision_requise"].includes(analyse.statut) ||
        !Array.isArray(analyse.propositions)
    ) {
        throw new Error("FORMAT_REPONSE_IA_INVALIDE");
    }

    return analyse;
}

module.exports = { analyserDemandeIA };
