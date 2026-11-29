
const mysql = require("mysql2/promise");
const dotenv = require("dotenv");

// Chargement des variables du fichier .env
dotenv.config();

// Création du pool de connexions MySQL
const pool = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,

    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// Exportation du pool pour les autres fichiers
module.exports = pool;
