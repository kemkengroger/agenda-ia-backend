require("dotenv").config();
const mysql = require("mysql2/promise");

(async () => {
    const connexion = await mysql.createConnection({
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT),
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME
    });

    const [resultats] = await connexion.query(`
        SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
        AND COLUMN_NAME IN (
            'date_debut',
            'date_fin',
            'date_reference'
        )
    `);

    console.table(resultats);
    await connexion.end();
})().catch(console.error);
