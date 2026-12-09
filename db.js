const mysql = require('mysql2');
require('dotenv').config();

const usarSSL = String(process.env.DB_SSL || 'false').toLowerCase() === 'true';

// Crear la conexión usando las variables del archivo .env
const pool = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    ...(usarSSL ? { ssl: { rejectUnauthorized: false } } : {})
});

// Verificar que la conexión sea exitosa
pool.getConnection((err, connection) => {
    if (err) {
        console.error('❌ Error al conectar a la base de datos MySQL:', err.message);
        if (connection) connection.release();
        return;
    }
    console.log('✅ Conexión exitosa a la base de datos MySQL control_accesos_iot');
    if (connection) connection.release();
});

module.exports = pool.promise();