const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const express = require("express");
const { once } = require("node:events");
const test = require("node:test");
const creerRouteurAdmin = require("../src/routes/admin.routes");
const creerRouteurInvitation = require("../src/routes/invitation.routes");

const jetonTest = "jeton-test-123";
const hashJetonTest = createHash("sha256").update(jetonTest).digest("hex");

async function avecServeur(routeur, effectuer) {
    const application = express();
    application.use(express.json());
    application.use(routeur);
    const serveur = application.listen(0, "127.0.0.1");
    await once(serveur, "listening");
    const adresse = serveur.address();
    try {
        await effectuer(`http://127.0.0.1:${adresse.port}`);
    } finally {
        serveur.close();
        await once(serveur, "close");
    }
}

function baseInvitation({ expired = false, status = "en_attente" } = {}) {
    const state = { hash: null, statut: status, miseAJour: null, insert: null };
    const connexion = {
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        release() {},
        async execute(sql, valeurs) {
            if (sql.includes("FROM evenements")) {
                return [
                    [
                        {
                            id: 8,
                            titre: "Réunion d’équipe",
                            date_debut: "2026-12-15T10:00:00Z",
                            date_fin: "2026-12-15T11:00:00Z",
                            lieu: "En ligne",
                        },
                    ],
                ];
            }
            if (sql.includes("INSERT INTO invitations")) {
                state.insert = valeurs;
                return [{ insertId: 31 }];
            }
            if (sql.includes("FROM invitations") && sql.includes("FOR UPDATE")) {
                state.hash = valeurs[0];
                return [[{ id: 31, statut: state.statut, est_expire: expired ? 1 : 0 }]];
            }
            if (sql.startsWith("UPDATE invitations")) {
                state.miseAJour = valeurs;
                state.statut = valeurs[0];
                return [{ affectedRows: 1 }];
            }
            throw new Error(`Requête non simulée : ${sql}`);
        },
    };
    return {
        state,
        pool: {
            async getConnection() {
                return connexion;
            },
            async execute(sql, valeurs) {
                state.hash = valeurs[0];
                return [
                    [
                        {
                            id: 31,
                            statut: state.statut,
                            email_invite: null,
                            expire_le: "2026-12-16T10:00:00Z",
                            est_expire: expired ? 1 : 0,
                            titre: "Réunion d’équipe",
                            date_debut: "2026-12-15T10:00:00Z",
                            date_fin: "2026-12-15T11:00:00Z",
                            lieu: "En ligne",
                            description: null,
                            organisateur: "Awa",
                        },
                    ],
                ];
            },
        },
    };
}

test("US22a crée un jeton partageable mais ne stocke que son empreinte", async () => {
    const base = baseInvitation();
    const authentifier = (requete, _reponse, suite) => {
        requete.utilisateur = { id: 4 };
        suite();
    };
    await avecServeur(creerRouteurInvitation(base.pool, authentifier), async (url) => {
        const resultat = await fetch(`${url}/`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ evenementId: 8 }),
        });
        const corps = await resultat.json();
        assert.equal(resultat.status, 201);
        assert.equal(corps.evenement.titre, "Réunion d’équipe");
        assert.match(corps.jetonInvitation, /^[a-f0-9]{64}$/);
        assert.equal(base.state.insert[3], createHash("sha256").update(corps.jetonInvitation).digest("hex"));
        assert.notEqual(base.state.insert[3], corps.jetonInvitation);
    });
});

test("US22a lit le jeton de test en vérifiant son empreinte", async () => {
    const base = baseInvitation();
    await avecServeur(creerRouteurInvitation(base.pool), async (url) => {
        const resultat = await fetch(`${url}/${jetonTest}`);
        const corps = await resultat.json();
        assert.equal(resultat.status, 200);
        assert.equal(base.state.hash, hashJetonTest);
        assert.equal(corps.evenement.titre, "Réunion d’équipe");
        assert.equal(corps.statut, "en_attente");
    });
});

test("US22a accepte une seule réponse et refuse un jeton expiré", async () => {
    const base = baseInvitation();
    await avecServeur(creerRouteurInvitation(base.pool), async (url) => {
        const resultat = await fetch(`${url}/${jetonTest}/repondre`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reponse: "acceptee" }),
        });
        const corps = await resultat.json();
        assert.equal(resultat.status, 200);
        assert.equal(corps.statut, "acceptee");
        assert.equal(base.state.hash, hashJetonTest);
        assert.deepEqual(base.state.miseAJour, ["acceptee", 31]);

        const secondResponse = await fetch(`${url}/${jetonTest}/repondre`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reponse: "refusee" }),
        });
        assert.equal(secondResponse.status, 409);
    });

    const expired = baseInvitation({ expired: true });
    await avecServeur(creerRouteurInvitation(expired.pool), async (url) => {
        const resultat = await fetch(`${url}/${jetonTest}/repondre`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reponse: "acceptee" }),
        });
        assert.equal(resultat.status, 410);
        assert.equal(expired.state.miseAJour, null);
    });
});

test("US24b exige la clé de service, révoque les sessions et journalise la suspension", async (t) => {
    const ancienneCle = process.env.ADMIN_API_KEY;
    process.env.ADMIN_API_KEY = "a".repeat(40);
    t.after(() => {
        if (ancienneCle === undefined) delete process.env.ADMIN_API_KEY;
        else process.env.ADMIN_API_KEY = ancienneCle;
    });

    const appels = [];
    const connexion = {
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        release() {},
        async execute(sql, valeurs) {
            appels.push({ sql, valeurs });
            if (sql.startsWith("SELECT statut")) return [[{ statut: "actif" }]];
            return [{ affectedRows: 1 }];
        },
    };
    const routeur = creerRouteurAdmin({ getConnection: async () => connexion });
    await avecServeur(routeur, async (url) => {
        const refuse = await fetch(`${url}/accounts/22/status`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", "X-Admin-Email": "admin@agenda-ia.fr" },
            body: JSON.stringify({ statut: "suspendu" }),
        });
        assert.equal(refuse.status, 401);
        assert.equal(appels.length, 0);

        const resultat = await fetch(`${url}/accounts/22/status`, {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
                "X-Admin-Api-Key": process.env.ADMIN_API_KEY,
                "X-Admin-Email": "admin@agenda-ia.fr",
            },
            body: JSON.stringify({ statut: "suspendu" }),
        });
        assert.equal(resultat.status, 200);
        assert.ok(appels.some((appel) => appel.sql.startsWith("UPDATE sessions")));
        assert.ok(appels.some((appel) => appel.sql.startsWith("INSERT INTO journal_actions_admin")));
    });
});
