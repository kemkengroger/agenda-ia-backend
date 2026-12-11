const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const express = require("express");
const {
    obtenirJourLocal,
    calculerCreneauxAlternatifs,
    formulerMessageConflit
} = require("../src/services/availability.service");
const {
    rechercherConflits,
    rechercherEvenementsDansPeriode
} = require("../src/services/event.service");

const anciennesValeursIA = {
    url: process.env.AI_API_URL,
    modele: process.env.AI_MODEL,
    cle: process.env.AI_API_KEY
};
process.env.AI_API_URL = "https://provider.test";
process.env.AI_MODEL = "test-model";
process.env.AI_API_KEY = "test-key-not-used";
const { formulerConflitIA } = require("../src/services/ai.service");
for (const [cle, valeur] of Object.entries({
    AI_API_URL: anciennesValeursIA.url,
    AI_MODEL: anciennesValeursIA.modele,
    AI_API_KEY: anciennesValeursIA.cle
})) {
    if (valeur === undefined) {
        delete process.env[cle];
    } else {
        process.env[cle] = valeur;
    }
}

const evenements = [
    { id: 1, utilisateur_id: 7, titre: "Réunion", date_debut: new Date("2026-12-01T10:00:00.000Z"), date_fin: new Date("2026-12-01T11:30:00.000Z") },
    { id: 2, utilisateur_id: 7, titre: "Déjeuner", date_debut: new Date("2026-12-01T12:00:00.000Z"), date_fin: new Date("2026-12-01T13:00:00.000Z") },
    { id: 3, utilisateur_id: 8, titre: "Privé", date_debut: new Date("2026-12-01T10:00:00.000Z"), date_fin: new Date("2026-12-01T12:00:00.000Z") }
];

function comparerDate(valeur, dateSQL) {
    function enMillis(date) {
        return date instanceof Date
            ? date.getTime()
            : new Date(`${date.replace(" ", "T")}Z`).getTime();
    }

    return enMillis(valeur) < enMillis(dateSQL);
}

function creerPoolFactice() {
    const requetes = [];
    return {
        requetes,
        async execute(sql, params) {
            requetes.push({ sql, params });
            const [utilisateurId, finUTC, debutUTC, evenementId] = params;
            const resultats = evenements.filter(evenement =>
                evenement.utilisateur_id === utilisateurId &&
                comparerDate(evenement.date_debut, finUTC) &&
                comparerDate(debutUTC, evenement.date_fin) &&
                (!evenementId || evenement.id !== evenementId)
            );
            return [resultats];
        }
    };
}

const demande = {
    debutUTC: "2026-12-01T10:30:00.000Z",
    finUTC: "2026-12-01T11:30:00.000Z",
    fuseauHoraire: "UTC"
};

test("détecte un chevauchement partiel", async () => {
    const conflits = await rechercherConflits(creerPoolFactice(), {
        utilisateurId: 7,
        debutUTC: "2026-12-01 10:30:00",
        finUTC: "2026-12-01 11:30:00"
    });
    assert.deepEqual(conflits.map(e => e.id), [1]);
});

test("détecte une demande entièrement incluse dans un événement", async () => {
    const conflits = await rechercherConflits(creerPoolFactice(), {
        utilisateurId: 7,
        debutUTC: "2026-12-01 10:15:00",
        finUTC: "2026-12-01 11:00:00"
    });
    assert.deepEqual(conflits.map(e => e.id), [1]);
});

test("ne détecte pas deux événements qui se suivent", async () => {
    const conflits = await rechercherConflits(creerPoolFactice(), {
        utilisateurId: 7,
        debutUTC: "2026-12-01 11:30:00",
        finUTC: "2026-12-01 12:00:00"
    });
    assert.deepEqual(conflits, []);
});

test("retourne plusieurs événements en conflit", async () => {
    const conflits = await rechercherConflits(creerPoolFactice(), {
        utilisateurId: 7,
        debutUTC: "2026-12-01 10:30:00",
        finUTC: "2026-12-01 12:30:00"
    });
    assert.deepEqual(conflits.map(e => e.id), [1, 2]);
});

test("isole les événements de l'utilisateur et borne la recherche à la période", async () => {
    const pool = creerPoolFactice();
    const resultat = await rechercherEvenementsDansPeriode(pool, {
        utilisateurId: 7,
        debutUTC: "2026-12-01 10:00:00",
        finUTC: "2026-12-01 12:00:00"
    });
    assert.deepEqual(resultat.map(e => e.id), [1]);
    assert.match(pool.requetes[0].sql, /utilisateur_id = \?/);
    assert.match(pool.requetes[0].sql, /date_debut < \?/);
    assert.match(pool.requetes[0].sql, /date_fin > \?/);
});

test("exclut l'événement modifié de la recherche de conflits", async () => {
    const pool = creerPoolFactice();
    const conflits = await rechercherConflits(pool, {
        utilisateurId: 7,
        debutUTC: "2026-12-01 10:00:00",
        finUTC: "2026-12-01 11:30:00",
        evenementId: 1
    });
    assert.deepEqual(conflits, []);
    assert.match(pool.requetes[0].sql, /id <> \?/);
});

test("propose un créneau libre de même durée et ne chevauchant pas les événements", () => {
    const alternatives = calculerCreneauxAlternatifs({
        ...demande,
        evenements: [
            { dateDebut: "2026-12-01T10:00:00.000Z", dateFin: "2026-12-01T11:30:00.000Z" },
            { dateDebut: "2026-12-01T12:00:00.000Z", dateFin: "2026-12-01T13:00:00.000Z" }
        ]
    });
    assert.ok(alternatives.length > 0);
    assert.equal(
        Date.parse(alternatives[0].dateFin) - Date.parse(alternatives[0].dateDebut),
        60 * 60 * 1000
    );
    assert.ok(
        Date.parse(alternatives[0].dateFin) <= Date.parse("2026-12-01T10:00:00.000Z") ||
        Date.parse(alternatives[0].dateDebut) >= Date.parse("2026-12-01T13:00:00.000Z")
    );
});

test("ne propose aucun créneau quand la journée est entièrement occupée", () => {
    const alternatives = calculerCreneauxAlternatifs({
        ...demande,
        evenements: [{
            dateDebut: "2026-12-01T00:00:00.000Z",
            dateFin: "2026-12-02T00:00:00.000Z"
        }]
    });
    assert.deepEqual(alternatives, []);
});

test("les créneaux proposés conservent la durée de l'événement demandé", () => {
    const alternatives = calculerCreneauxAlternatifs({
        debutUTC: "2026-12-01T10:30:00.000Z",
        finUTC: "2026-12-01T12:00:00.000Z",
        fuseauHoraire: "UTC",
        evenements: [{ dateDebut: "2026-12-01T10:00:00.000Z", dateFin: "2026-12-01T11:00:00.000Z" }]
    });
    assert.ok(alternatives.length);
    assert.equal(
        Date.parse(alternatives[0].dateFin) - Date.parse(alternatives[0].dateDebut),
        90 * 60 * 1000
    );
});

test("calcule le jour local correctement autour du changement d'heure", () => {
    const { debutUTC, finUTC } = obtenirJourLocal(
        "2026-03-08T15:00:00.000Z",
        "America/New_York"
    );
    assert.equal(debutUTC.toISO(), "2026-03-08T05:00:00.000Z");
    assert.equal(finUTC.toISO(), "2026-03-09T04:00:00.000Z");
});

test("formule un message clair sans inventer d'alternative quand il n'y en a pas", () => {
    const message = formulerMessageConflit({
        evenement: demande,
        conflits: [{
            titre: "Réunion",
            dateDebut: "2026-12-01T10:00:00.000Z",
            dateFin: "2026-12-01T11:00:00.000Z"
        }],
        alternatives: [],
        fuseauHoraire: "UTC"
    });
    assert.match(message, /Réunion/);
    assert.match(message, /occupé/);
    assert.match(message, /Aucun créneau libre/);
});

test("transmet à DeepSeek les conflits et alternatives calculés par le backend", async () => {
    const fetchInitial = global.fetch;
    let corpsRequete;
    global.fetch = async (url, options) => {
        corpsRequete = JSON.parse(options.body);
        return {
            ok: true,
            async json() {
                return { choices: [{ message: { content: JSON.stringify({ message: "Conflit détecté, voici une alternative." }) } }] };
            }
        };
    };

    try {
        const conflits = [{
            id: 1,
            titre: "Réunion",
            dateDebut: "2026-12-01T10:00:00.000Z",
            dateFin: "2026-12-01T11:30:00.000Z"
        }];
        const alternatives = [{
            dateDebut: "2026-12-01T11:30:00.000Z",
            dateFin: "2026-12-01T12:30:00.000Z"
        }];
        const evenementsExistants = [...conflits, {
            id: 2,
            titre: "Déjeuner",
            dateDebut: "2026-12-01T13:00:00.000Z",
            dateFin: "2026-12-01T14:00:00.000Z"
        }];
        const message = await formulerConflitIA({
            evenement: { dateDebut: demande.debutUTC, dateFin: demande.finUTC },
            conflits,
            alternatives,
            fuseauHoraire: "UTC",
            evenementsExistants,
            messageControle: "Message de référence contrôlé."
        });
        const contexte = JSON.parse(corpsRequete.messages[1].content);
        assert.equal(message, "Conflit détecté, voici une alternative.");
        assert.deepEqual(contexte.evenementsEnConflit, conflits);
        assert.deepEqual(contexte.evenementsPertinentsDansLaJournee, evenementsExistants);
        assert.deepEqual(contexte.alternativesLibresVerifiees, alternatives);
        assert.equal(corpsRequete.response_format.type, "json_object");
    } finally {
        global.fetch = fetchInitial;
    }
});

let routeServeur;
let routePool;
let analyseMock;

before(async () => {
    const poolPath = require.resolve("../src/config/database");
    const authPath = require.resolve("../src/middlewares/auth.middleware");
    const aiPath = require.resolve("../src/services/ai.service");
    const routePath = require.resolve("../src/routes/ai.routes");
    const originals = new Map(
        [poolPath, authPath, aiPath, routePath].map(path => [path, require.cache[path]])
    );
    routePool = creerPoolPourRoute();
    analyseMock = {
        valeur: {
            statut: "traite",
            propositions: [{
                action: "ajout",
                evenement: {
                    titre: "Nouvelle réunion",
                    dateDebut: "2026-12-01T10:30:00.000Z",
                    dateFin: "2026-12-01T11:30:00.000Z"
                }
            }]
        }
    };
    require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: routePool };
    require.cache[authPath] = {
        id: authPath,
        filename: authPath,
        loaded: true,
        exports: (req, res, next) => {
            req.utilisateur = { id: 7 };
            next();
        }
    };
    require.cache[aiPath] = {
        id: aiPath,
        filename: aiPath,
        loaded: true,
        exports: {
            analyserDemandeIA: async () => {
                if (analyseMock.erreur) {
                    throw analyseMock.erreur;
                }
                return analyseMock.valeur;
            },
            formulerConflitIA: async contexte =>
                formulerMessageConflit(contexte)
        }
    };
    delete require.cache[routePath];
    const router = require(routePath);
    for (const [path, original] of originals) {
        if (path === routePath) {
            continue;
        }
        if (original) {
            require.cache[path] = original;
        } else {
            delete require.cache[path];
        }
    }

    const app = express();
    app.use(express.json());
    app.use("/ai", router);
    routeServeur = app.listen(0);
    await new Promise(resolve => routeServeur.once("listening", resolve));
});

after(async () => {
    if (routeServeur) {
        await new Promise((resolve, reject) =>
            routeServeur.close(error => error ? reject(error) : resolve())
        );
    }
});

function creerPoolPourRoute() {
    const donnees = {
        evenements: [evenements[0]],
        insertionsEvenement: 0,
        insertionsProposition: [],
        proposition: null
    };

    async function executer(sql, params) {
        if (sql.includes("SELECT consentement_ia, mode_validation")) {
            return [[{ consentement_ia: 1, mode_validation: "automatique" }]];
        }
        if (sql.includes("ORDER BY date_debut ASC") && sql.includes("LIMIT 100")) {
            return [donnees.evenements];
        }
        if (sql.includes("FROM evenements") && sql.includes("date_debut < ?")) {
            const [utilisateurId, finUTC, debutUTC, evenementId] = params;
            return [donnees.evenements.filter(e =>
                (!e.utilisateur_id || e.utilisateur_id === utilisateurId) &&
                comparerDate(e.date_debut, finUTC) &&
                comparerDate(debutUTC, e.date_fin) &&
                (!evenementId || e.id !== evenementId)
            )];
        }
        if (sql.startsWith("INSERT INTO evenements")) {
            donnees.insertionsEvenement++;
            donnees.evenementCree = {
                id: 33,
                titre: params[1],
                date_debut: new Date(`${params[2].replace(" ", "T")}Z`),
                date_fin: new Date(`${params[3].replace(" ", "T")}Z`),
                lieu: params[4],
                description: params[5],
                recurrence: params[6]
            };
            return [{ insertId: 33 }];
        }
        if (sql.startsWith("INSERT INTO propositions")) {
            donnees.insertionsProposition.push(params);
            donnees.proposition = {
                id: 21,
                action: params[1],
                statut: params[2],
                evenement_titre: params[3],
                evenement_date_debut: new Date(`${params[4].replace(" ", "T")}Z`),
                evenement_date_fin: new Date(`${params[5].replace(" ", "T")}Z`),
                evenement_lieu: params[6],
                evenement_description: params[7],
                evenement_recurrence: params[8],
                evenement_cible_id: params[9],
                message_ia: params[10],
                conflits: params[11],
                alternatives: params[12],
                utilisateur_id: 7
            };
            return [{ insertId: 21 }];
        }
        if (sql.startsWith("INSERT INTO demandes_ia")) {
            return [{ insertId: 15 }];
        }
        if (sql.startsWith("SELECT * FROM evenements WHERE id = ?")) {
            return [[donnees.evenementCree]];
        }
        if (sql.includes("FROM propositions p") && sql.includes("FOR UPDATE")) {
            return [[donnees.proposition]];
        }
        if (sql.startsWith("UPDATE propositions SET statut")) {
            donnees.proposition.statut = "appliquee";
            return [{ affectedRows: 1 }];
        }
        if (sql.startsWith("SELECT * FROM propositions WHERE id = ?")) {
            return [[donnees.proposition]];
        }
        if (sql.includes("SELECT id FROM evenements")) {
            return [[]];
        }
        return [[]];
    }

    return {
        donnees,
        execute: executer,
        async getConnection() {
            return {
                execute: executer,
                async beginTransaction() {},
                async commit() {},
                async rollback() {},
                release() {}
            };
        }
    };
}

async function envoyerDemande() {
    return fetch(`http://127.0.0.1:${routeServeur.address().port}/ai/requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            texte: "Ajouter une réunion",
            typeSaisie: "texte",
            fuseauHoraire: "UTC"
        })
    });
}

test("le conflit en mode automatique ne crée pas l'événement et renvoie une alternative", async () => {
    routePool.donnees.insertionsEvenement = 0;
    const reponse = await envoyerDemande();
    const corps = await reponse.json();
    assert.equal(reponse.status, 200);
    assert.equal(corps.propositions[0].conflitDetecte, true);
    assert.equal(corps.propositions[0].validationRequise, true);
    assert.match(corps.propositions[0].messageIA, /Réunion/);
    assert.ok(corps.propositions[0].alternatives.length > 0);
    assert.equal(routePool.donnees.insertionsEvenement, 0);
});

test("l'utilisateur peut valider l'alternative via la route de proposition existante", async () => {
    const demandeInitiale = await envoyerDemande();
    const corpsInitial = await demandeInitiale.json();
    const alternative = corpsInitial.propositions[0].alternatives[0];
    const reponse = await fetch(
        `http://127.0.0.1:${routeServeur.address().port}/ai/proposals/21/validate`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                corrections: {
                    titre: "Nouvelle réunion",
                    dateDebut: alternative.dateDebut,
                    dateFin: alternative.dateFin
                }
            })
        }
    );
    const corps = await reponse.json();
    assert.equal(reponse.status, 200);
    assert.equal(corps.proposition.statut, "appliquee");
    assert.equal(corps.evenement.dateDebut, alternative.dateDebut);
});

test("une demande sans conflit est appliquée en mode automatique", async () => {
    const analyseInitiale = analyseMock.valeur;
    analyseMock.valeur = {
        statut: "traite",
        propositions: [{
            action: "ajout",
            evenement: {
                titre: "Déjeuner",
                dateDebut: "2026-12-01T14:00:00.000Z",
                dateFin: "2026-12-01T15:00:00.000Z"
            }
        }]
    };
    routePool.donnees.insertionsEvenement = 0;
    try {
        const reponse = await envoyerDemande();
        const corps = await reponse.json();
        assert.equal(reponse.status, 200);
        assert.equal(corps.propositions[0].conflitDetecte, false);
        assert.equal(corps.propositions[0].statut, "appliquee");
        assert.equal(routePool.donnees.insertionsEvenement, 1);
    } finally {
        analyseMock.valeur = analyseInitiale;
    }
});

test("une indisponibilité DeepSeek renvoie une erreur contrôlée sans exposer de détails", async () => {
    analyseMock.erreur = new Error("ERREUR_FOURNISSEUR_IA");
    try {
        const reponse = await envoyerDemande();
        const corps = await reponse.json();
        assert.equal(reponse.status, 502);
        assert.equal(corps.code, "IA_INDISPONIBLE");
    } finally {
        analyseMock.erreur = null;
    }
});
