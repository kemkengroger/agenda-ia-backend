
const mysql = require("mysql2/promise");
const dotenv = require("dotenv");

// Chargement des variables du fichier .env
dotenv.config();

// Toutes les dates DATETIME de la base sont interprétées en UTC.
const pool = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,

    timezone: "Z",

    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

module.exports = pool;
