
const express = require("express");
require("dotenv").config();

const application = express();
const PORT = Number(process.env.PORT || 3000);

// Lecture des données JSON
application.use(express.json());

// Route de vérification du serveur
application.get("/health", (requete, reponse) => {
    reponse.status(200).json({
        statut: "OK",
        message: "Le backend Agenda IA fonctionne correctement.",
        service: "agenda-ia-backend"
    });
});

// Branchement des routes d'authentification
application.use("/auth", require("./src/routes/auth.routes"));

// Branchement des routes utilisateur
application.use("/me", require("./src/routes/user.routes"));

// Branchement des routes des evenements
application.use("/events", require("./src/routes/event.routes"));

// Branchement des routes de l'assistant IA
application.use('/ai', require('./src/routes/ai.routes'));

// Route technique réservée au serveur d’administration
application.use("/admin", require("./src/routes/admin.routes")());

// Invitations accessibles via un jeton de partage
application.use("/invitations", require("./src/routes/invitation.routes")());

// Démarrage du serveur
application.listen(PORT, () => {
    console.log(`Backend démarré sur http://localhost:${PORT}`);
});
