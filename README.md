# Agenda IA — Backend

API REST du projet universitaire Agenda IA.

## 1. Technologies utilisées

- Node.js
- Express.js
- MySQL
- mysql2
- JSON Web Token (JWT)
- bcrypt
- DeepSeek API (service d'intelligence artificielle)

## 2. Prérequis

- Node.js installé
- npm installé
- MySQL installé et démarré
- Une base de données MySQL accessible

## 3. Installation

Cloner ou copier le projet, puis ouvrir un terminal dans le dossier agenda-ia-backend.

Installer les dépendances :

```bash
npm install
```

## 4. Configuration de l'environnement

Créer un fichier `.env` à la racine du projet.

Renseigner les variables suivantes avec les valeurs de votre environnement local :

```env
PORT=3000

DB_HOST=localhost
DB_PORT=3306
DB_USER=votre_utilisateur
DB_PASSWORD=votre_mot_de_passe
DB_NAME=agenda_ia

JWT_SECRET=votre_secret_jwt

AI_API_URL=https://api.deepseek.com
AI_MODEL=votre_modele
AI_API_KEY=votre_cle_api
```

Ne jamais partager le fichier `.env` ni publier ses clés et mots de passe.

## 5. Initialisation de la base de données

Créer la base de données MySQL, puis importer le fichier :

`database/schema.sql`

Vérifier que les identifiants configurés dans `.env` permettent au backend de se connecter à cette base.

## 6. Démarrage du serveur

En développement :

```bash
npm run dev
```

En démarrage normal :

```bash
npm start
```

Par défaut, le serveur est accessible à :

`http://localhost:3000`

## 7. Vérification du serveur

Route :

`GET /health`

Cette route permet de vérifier que le backend fonctionne.

## 8. Principales routes de l'API

| Préfixe | Fonctionnalité |
|---|---|
| `/auth` | Inscription, connexion et déconnexion |
| `/me` | Profil et préférences utilisateur |
| `/events` | Gestion des événements |
| `/ai` | Demandes et propositions IA |
| `/invitations` | Création authentifiée et lecture/réponse par jeton |
| `/admin` | Changement interne du statut d’un compte (clé de service) |

Pour les routes protégées, transmettre le jeton JWT dans l'en-tête HTTP :

```http
Authorization: Bearer <jeton>
```

## 9. Documentation de l'API

Le fichier `openapi_palier1.yaml` contient la documentation OpenAPI du premier palier.

## 9.1 Migration Sprint 2

Après l’import initial de `database/schema.sql`, appliquer `database/migrations/20261211_admin_invitations.sql`. Elle ajoute les invitations à jeton haché avec expiration, le journal des actions de suspension/réactivation et la vue en lecture seule `vue_admin_comptes`.

Routes Sprint 2 :

| Méthode | Route | Accès |
|---|---|---|
| `POST` | `/invitations` | JWT utilisateur, crée un jeton partageable pour un événement appartenant à l’utilisateur |
| `GET` | `/invitations/:jeton` | Public, affiche l’invitation si le jeton existe et n’a pas expiré |
| `POST` | `/invitations/:jeton/repondre` | Public, corps `{ "reponse": "acceptee" }` ou `{ "reponse": "refusee" }` |
| `PATCH` | `/admin/accounts/:id/status` | Clé interne `X-Admin-Api-Key`, corps `{ "statut": "actif" }` ou `{ "statut": "suspendu" }` |

Définir `ADMIN_API_KEY` dans l’environnement du backend et du serveur admin avec la même valeur. La route interne refuse tout appel si la clé n’est pas configurée. Une suspension révoque les sessions encore actives et les changements sont inscrits dans `journal_actions_admin`.

Pour vérifier le parcours US22a sur une base de test contenant au moins un événement, exécuter `database/fixtures/us22a_test_invitation.sql`. Le jeton `jeton-test-123` est alors disponible pour lecture et réponse. Cette fixture ne doit pas être exécutée en production.

## 10. Intégration de l'intelligence artificielle

Le backend communique avec le fournisseur DeepSeek à travers le service IA.

L'utilisation effective de l'API nécessite une clé valide et un solde suffisant auprès du fournisseur.

En cas d'indisponibilité du fournisseur, les fonctionnalités IA peuvent retourner une erreur d'indisponibilité.

## 11. Structure du projet

```text
agenda-ia-backend/
├── database/
│   └── schema.sql
├── src/
│   ├── config/
│   │   └── database.js
│   ├── middlewares/
│   │   └── auth.middleware.js
│   ├── routes/
│   │   ├── ai.routes.js
│   │   ├── auth.routes.js
│   │   ├── event.routes.js
│   │   └── user.routes.js
│   └── services/
│       └── ai.service.js
├── .env
├── .gitignore
├── index.js
├── openapi_palier1.yaml
├── package.json
└── package-lock.json
```

## 12. Consignes de sécurité

- Ne pas transmettre le fichier `.env`.
- Ne pas partager les clés API ou les secrets JWT.
- Ne pas publier les mots de passe de la base de données.
- Utiliser un compte de test pour les essais.
