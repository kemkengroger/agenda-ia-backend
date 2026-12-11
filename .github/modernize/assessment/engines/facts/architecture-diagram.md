# Architecture Diagram

Ce document décrit les composants confirmés du backend et les éléments client ou passerelle seulement déclarés par le contrat. Les sources mobile et Gateway ne sont pas présentes dans le workspace audité.

## Application Architecture

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are -->|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart TD
    subgraph ClientLayer["Clients et contrat"]
        appMobile["Application mobile<br/>source non fournie"]
        appGateway["Gateway locale<br/>déclarée par OpenAPI"]
        appContract["Contrat OpenAPI"]
    end
    subgraph BackendLayer["Backend vérifié"]
        appExpress["Express REST<br/>port local 3000"]
        appServices["Routes et services"]
        appDatabase[("MySQL")]
    end
    subgraph ExternalLayer["Services et outils externes"]
        appDeepSeek["DeepSeek API<br/>URL en configuration"]
        appPrism["Prism mock<br/>outil de développement"]
    end

    appMobile -.->|"chemin déclaré par le contrat"| appGateway
    appGateway -.->|"serveur déclaré dans OpenAPI"| appExpress
    appExpress -->|"routes HTTP JSON"| appServices
    appServices -->|"requêtes SQL mysql2"| appDatabase
    appServices -->|"requête vers URL configurée"| appDeepSeek
    appPrism -.->|"lit le contrat"| appContract
    appContract -.->|"déclare la Gateway"| appGateway
```

Les traits pointillés signalent des relations décrites par le contrat ou la documentation, mais non vérifiables dans un dépôt Gateway ou mobile, absents du workspace. Le backend Express, MySQL et l'intégration fournisseur IA sont présents dans le dépôt audité.

### Technology Stack Summary

| Couche | Technologie | Version déclarée | Rôle |
|---|---|---:|---|
| Exécution backend | Node.js | Non fixée dans le dépôt | Exécute `index.js` |
| API | Express.js | `^5.3.0` | Routes HTTP et réponses JSON |
| Persistance | MySQL | MySQL 8.0.16+ ou MariaDB 10.2.1+ selon le commentaire du schéma | Comptes, sessions, événements et propositions |
| Driver SQL | mysql2 | `^3.24.6` | Pool de connexions et requêtes préparées |
| Authentification | jsonwebtoken | `^9.0.3` | Signature et vérification des JWT |
| Hachage | bcrypt | `^6.0.0` | Hachage des mots de passe, facteur 12 à l'inscription |
| Dates | Luxon | `^3.7.2` | Conversion entre heure locale et UTC |
| IA | API DeepSeek | Version non fixée dans le dépôt | Interprétation et reformulation de demandes |
| Contrat et mocks | OpenAPI 3.0.3, Prism | Prism `^5.16.0` | Description API et simulation locale |

Les versions sont les plages déclarées dans `package.json`; le dépôt ne fixe pas de version Node.js ni la version réellement déployée de MySQL.

### Data Storage & External Services

MySQL est la seule persistance confirmée. Le backend utilise un pool mysql2 configuré par variables d'environnement et traite les colonnes `DATETIME` comme UTC. DeepSeek est appelé à l'adresse fournie par `AI_API_URL`; aucun cache, broker ou stockage objet n'a été identifié dans le dépôt. Prism est un outil de développement, pas un composant du chemin d'exécution de l'API.

### Key Architectural Decisions

- L'application Express regroupe les routes et l'orchestration métier; les routes accèdent aussi directement au pool SQL.
- Les données de date sont persistées en UTC; les fuseaux locaux sont traités à la frontière de l'API IA avec Luxon.
- Une proposition IA reste soumise au mécanisme existant de prévisualisation et de validation; les conflits d'agenda sont recalculés côté backend.

## Component Relationships

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are -->|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart LR
    subgraph cClientLayer["Client et interface déclarés"]
        cMobile["Application mobile<br/>source absente"]
        cGateway["Gateway<br/>contrat seulement"]
        cOpenAPI["Contrat OpenAPI"]
    end
    subgraph cHttpLayer["Serveur HTTP"]
        cIndex["Initialisation Express"]
        cAuthRoutes["Routes authentification"]
        cUserRoutes["Routes utilisateur"]
        cEventRoutes["Routes événements"]
        cAIRoutes["Routes assistant IA"]
    end
    subgraph cCrossLayer["Composants transverses"]
        cAuthMiddleware["Middleware JWT et session"]
        cPool["Pool mysql2"]
        cCrypto["bcrypt et jsonwebtoken"]
    end
    subgraph cBusinessLayer["Services métier"]
        cAIService["Service DeepSeek"]
        cEventService["Service événements"]
        cAvailability["Calcul conflits et créneaux"]
    end
    subgraph cDataLayer["Persistance"]
        cMySQL[("Base MySQL")]
    end
    subgraph cExternalLayer["Service externe"]
        cDeepSeek["API DeepSeek"]
    end

    cMobile -.->|"base déclarée"| cGateway
    cGateway -.->|"chemin décrit dans OpenAPI"| cIndex
    cOpenAPI -.->|"décrit les opérations"| cGateway
    cIndex -->|"branche"| cAuthRoutes
    cIndex -->|"branche"| cUserRoutes
    cIndex -->|"branche"| cEventRoutes
    cIndex -->|"branche"| cAIRoutes
    cAuthMiddleware -.->|"protège"| cUserRoutes
    cAuthMiddleware -.->|"protège"| cEventRoutes
    cAuthMiddleware -.->|"protège"| cAIRoutes
    cAuthRoutes -->|"hachage et jetons"| cCrypto
    cAuthRoutes -->|"lecture et écriture"| cPool
    cUserRoutes -->|"lecture et écriture"| cPool
    cEventRoutes -->|"vérifie les chevauchements"| cEventService
    cEventRoutes -->|"lecture et écriture"| cPool
    cAIRoutes -->|"interprète et reformule"| cAIService
    cAIRoutes -->|"vérifie les chevauchements"| cEventService
    cAIRoutes -->|"calcule les créneaux libres"| cAvailability
    cAIRoutes -->|"transactions et propositions"| cPool
    cEventService -->|"requêtes SQL"| cPool
    cPool -->|"connexion SQL"| cMySQL
    cAIService -->|"requêtes API"| cDeepSeek
```

### Component Inventory

| Composant | Couche | Type | Responsabilité |
|---|---|---|---|
| `index.js` | Serveur HTTP | Composition Express | Initialise JSON, `/health` et monte les routeurs; port 3000 |
| Routes `/auth` | API | Routeur Express | Inscription, connexion et révocation de session |
| Routes `/me` | API | Routeur Express | Profil et préférences utilisateur |
| Routes `/events` | API | Routeur Express | CRUD des événements et contrôle de conflits |
| Routes `/ai` | API | Routeur Express | Demandes, propositions, validation et annulation |
| Middleware d'authentification | Transverse | Middleware Express | Vérifie JWT, session non révoquée et compte actif |
| `ai.service.js` | Métier / intégration | Service | Appelle DeepSeek et convertit les dates locales en UTC |
| `event.service.js` | Métier / données | Service SQL | Recherche les événements et les chevauchements pour un utilisateur |
| `availability.service.js` | Métier | Service de calcul | Établit les intervalles libres dans la journée locale |
| Pool mysql2 | Accès aux données | Pool SQL | Connexions, fuseau UTC et exécution des requêtes |
| `schema.sql` | Données | Schéma relationnel | Déclare utilisateurs, sessions, événements, demandes IA et propositions |
| Gateway et application mobile | Client / exposition | Contrat seulement | Déclarées dans OpenAPI; leurs dépôts et leur exécution ne sont pas disponibles ici |
