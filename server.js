const path = require('path');
const express = require('express');
const rateLimit = require('express-rate-limit');
require('dotenv').config();
const db = require('./db');

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const API_SECRET_KEY = process.env.API_SECRET_KEY;
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

const accesoLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        status: 'error',
        mensaje: 'Demasiadas peticiones. Intenta de nuevo en un minuto.'
    }
});

function verificarApiKey(req, res, next) {
    if (!API_SECRET_KEY) {
        console.error('Error: API_SECRET_KEY no está configurada en .env');
        return res.status(500).json({
            status: 'error',
            mensaje: 'Configuracion de seguridad incompleta en el servidor'
        });
    }

    const apiKeyRecibida = req.header('x-api-key');

    if (!apiKeyRecibida || apiKeyRecibida !== API_SECRET_KEY) {
        console.warn(`Intento no autorizado en ${req.originalUrl} desde IP: ${req.ip}`);
        return res.status(401).json({
            status: 'error',
            mensaje: 'No autorizado: clave API invalida o ausente'
        });
    }

    next();
}

async function registrarLog({ uidLeido, usuarioId = null, resultado, motivoDetalle }) {
    try {
        await db.execute(
            `INSERT INTO logs_acceso (uid_leido, usuario_id, resultado, motivo_detalle)
             VALUES (?, ?, ?, ?)`,
            [uidLeido, usuarioId, resultado, motivoDetalle]
        );
    } catch (logError) {
        console.error('Aviso al guardar en logs_acceso:', logError.message);
    }
}

function enviarAlertaTelegram(mensajeTexto) {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
        return;
    }

    const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;

    fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            chat_id: TELEGRAM_CHAT_ID,
            text: mensajeTexto
        })
    })
        .then(async (resp) => {
            if (!resp.ok) {
                const detalle = await resp.text();
                console.warn('Aviso Telegram:', resp.status, detalle);
            }
        })
        .catch((err) => {
            console.warn('No se pudo enviar alerta a Telegram:', err.message);
        });
}

async function configurarComandosPrivadosTelegram() {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;

    const baseUrl = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}`;
    const comandosAdmin = [
        { command: 'logs', description: 'Ver últimos accesos (ej: /logs 5)' },
        { command: 'tarjetas', description: 'Listar tarjetas registradas' },
        { command: 'bloquear', description: 'Bloquear tarjeta por UID' },
        { command: 'activar', description: 'Activar tarjeta por UID' },
        { command: 'ayuda', description: 'Mostrar comandos disponibles' }
    ];

    try {
        await fetch(`${baseUrl}/deleteMyCommands`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scope: { type: 'default' } })
        });

        const resp = await fetch(`${baseUrl}/setMyCommands`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                commands: comandosAdmin,
                scope: {
                    type: 'chat',
                    chat_id: Number(TELEGRAM_CHAT_ID)
                }
            })
        });

        if (resp.ok) {
            console.log('Comandos de Telegram configurados solo para el administrador.');
        }
    } catch (err) {
        console.warn('No se pudieron configurar los comandos privados de Telegram:', err.message);
    }
}

app.get('/', (req, res) => {
    res.send('Servidor de Control de Accesos IoT funcionando correctamente');
});

app.get('/dashboard', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.post('/api/verificar-acceso', accesoLimiter, verificarApiKey, async (req, res) => {
    const { uid } = req.body;

    if (!uid) {
        return res.status(400).json({
            status: 'error',
            mensaje: 'No se recibio ningun UID'
        });
    }

    const uidLimpio = String(uid).trim().toUpperCase();

    try {
        console.log(`Tarjeta escaneada - UID: ${uidLimpio}`);

        const queryTarjeta = `
            SELECT
                t.id AS tarjeta_id,
                t.uid_rfid,
                t.usuario_id,
                t.estado AS estado_tarjeta,
                u.nombre,
                u.activo AS usuario_activo,
                r.nombre_rol
            FROM tarjetas_rfid t
            LEFT JOIN usuarios u ON t.usuario_id = u.id
            LEFT JOIN roles r ON u.rol_id = r.id
            WHERE UPPER(t.uid_rfid) = ?
            LIMIT 1
        `;

        const [rows] = await db.execute(queryTarjeta, [uidLimpio]);

        if (rows.length === 0) {
            console.log(`Acceso DENEGADO - UID no registrado: ${uidLimpio}`);
            await registrarLog({
                uidLeido: uidLimpio,
                usuarioId: null,
                resultado: 'Denegado_Desconocida',
                motivoDetalle: 'UID no registrado en tarjetas_rfid'
            });

            enviarAlertaTelegram(
                `🚨 Acceso DENEGADO (Tarjeta desconocida)\nUID: ${uidLimpio}\nMotivo: UID no registrado`
            );

            return res.json({
                acceso: false,
                mensaje: 'No Registrada',
                nombre: ''
            });
        }

        const registro = rows[0];

        if (registro.estado_tarjeta !== 'Activa') {
            console.log(`Acceso DENEGADO - Tarjeta ${registro.estado_tarjeta}: ${uidLimpio}`);
            await registrarLog({
                uidLeido: uidLimpio,
                usuarioId: registro.usuario_id,
                resultado: 'Denegado_Bloqueada',
                motivoDetalle: `Tarjeta en estado ${registro.estado_tarjeta}`
            });

            enviarAlertaTelegram(
                `⛔ Acceso DENEGADO (${registro.estado_tarjeta})\nUID: ${uidLimpio}\nUsuario: ${registro.nombre || 'Sin asignar'}`
            );

            return res.json({
                acceso: false,
                mensaje: `Tarjeta ${registro.estado_tarjeta}`,
                nombre: registro.nombre || ''
            });
        }

        if (registro.usuario_id !== null && Number(registro.usuario_activo) === 0) {
            console.log(`Acceso DENEGADO - Usuario inactivo: ${registro.nombre}`);
            await registrarLog({
                uidLeido: uidLimpio,
                usuarioId: registro.usuario_id,
                resultado: 'Denegado_Bloqueada',
                motivoDetalle: `Usuario inactivo (${registro.nombre || 'ID ' + registro.usuario_id})`
            });

            enviarAlertaTelegram(
                `⚠️ Acceso DENEGADO (Usuario inactivo)\nUID: ${uidLimpio}\nUsuario: ${registro.nombre || 'ID ' + registro.usuario_id}`
            );

            return res.json({
                acceso: false,
                mensaje: 'Usuario Inactivo',
                nombre: registro.nombre || ''
            });
        }

        const nombreMostrar = registro.nombre || 'Usuario';
        console.log(`Acceso CONCEDIDO para: ${nombreMostrar} (${uidLimpio})`);

        await registrarLog({
            uidLeido: uidLimpio,
            usuarioId: registro.usuario_id,
            resultado: 'Permitido',
            motivoDetalle: `Acceso concedido a ${nombreMostrar}`
        });

        enviarAlertaTelegram(
            `✅ Acceso CONCEDIDO\nUsuario: ${nombreMostrar}\nUID: ${uidLimpio}${registro.nombre_rol ? `\nRol: ${registro.nombre_rol}` : ''}`
        );

        return res.json({
            acceso: true,
            mensaje: 'Acceso Concedido',
            nombre: nombreMostrar
        });

    } catch (error) {
        console.error('Error en el servidor al procesar la tarjeta:', error.message);
        return res.status(500).json({
            status: 'error',
            mensaje: 'Error interno en el servidor'
        });
    }
});

app.get('/api/logs', verificarApiKey, async (req, res) => {
    const limiteSolicitado = Number(req.query.limite) || 20;
    const limiteSeguro = Math.min(Math.max(Math.trunc(limiteSolicitado), 1), 200);

    try {
        const [rows] = await db.execute(
            `SELECT
                l.id,
                l.uid_leido,
                l.usuario_id,
                u.nombre AS usuario_nombre,
                r.nombre_rol,
                l.resultado,
                l.motivo_detalle,
                l.fecha_hora
             FROM logs_acceso l
             LEFT JOIN usuarios u ON l.usuario_id = u.id
             LEFT JOIN roles r ON u.rol_id = r.id
             ORDER BY l.id DESC
             LIMIT ${limiteSeguro}`
        );

        return res.json({
            status: 'ok',
            cantidad: rows.length,
            logs: rows
        });
    } catch (error) {
        console.error('Error al consultar logs_acceso:', error.message);
        return res.status(500).json({
            status: 'error',
            mensaje: 'Error al obtener los registros de acceso'
        });
    }
});

app.get('/api/tarjetas', verificarApiKey, async (req, res) => {
    try {
        const [rows] = await db.execute(
            `SELECT
                t.id,
                t.uid_rfid,
                t.usuario_id,
                u.nombre AS usuario_nombre,
                u.activo AS usuario_activo,
                t.estado
             FROM tarjetas_rfid t
             LEFT JOIN usuarios u ON t.usuario_id = u.id
             ORDER BY t.id ASC`
        );

        return res.json({
            status: 'ok',
            cantidad: rows.length,
            tarjetas: rows
        });
    } catch (error) {
        console.error('Error al consultar tarjetas_rfid:', error.message);
        return res.status(500).json({
            status: 'error',
            mensaje: 'Error al obtener las tarjetas'
        });
    }
});

app.post('/api/tarjetas', verificarApiKey, async (req, res) => {
    const uidLimpio = String(req.body.uid_rfid || '').trim().toUpperCase();
    const usuarioId = req.body.usuario_id === '' || req.body.usuario_id === undefined || req.body.usuario_id === null
        ? null
        : Number(req.body.usuario_id);
    const estado = String(req.body.estado || 'Activa').trim();

    if (!uidLimpio) {
        return res.status(400).json({
            status: 'error',
            mensaje: 'Debes ingresar el UID de la tarjeta'
        });
    }

    if (usuarioId !== null && (!Number.isInteger(usuarioId) || usuarioId <= 0)) {
        return res.status(400).json({
            status: 'error',
            mensaje: 'usuario_id no es válido'
        });
    }

    try {
        const [existente] = await db.execute(
            'SELECT id FROM tarjetas_rfid WHERE UPPER(uid_rfid) = ? LIMIT 1',
            [uidLimpio]
        );

        if (existente.length > 0) {
            return res.status(409).json({
                status: 'error',
                mensaje: `La tarjeta ${uidLimpio} ya está registrada`
            });
        }

        const [result] = await db.execute(
            'INSERT INTO tarjetas_rfid (uid_rfid, usuario_id, estado) VALUES (?, ?, ?)',
            [uidLimpio, usuarioId, estado]
        );

        return res.status(201).json({
            status: 'ok',
            id: result.insertId,
            mensaje: `Tarjeta ${uidLimpio} registrada correctamente`
        });
    } catch (error) {
        console.error('Error al registrar tarjeta:', error.message);
        return res.status(500).json({
            status: 'error',
            mensaje: 'Error al registrar la tarjeta en la base de datos'
        });
    }
});

app.patch('/api/tarjetas/:uid/usuario', verificarApiKey, async (req, res) => {
    const uidLimpio = String(req.params.uid || '').trim().toUpperCase();
    const usuarioId = req.body.usuario_id === '' || req.body.usuario_id === undefined || req.body.usuario_id === null
        ? null
        : Number(req.body.usuario_id);

    if (!uidLimpio) {
        return res.status(400).json({
            status: 'error',
            mensaje: 'UID inválido'
        });
    }

    if (usuarioId !== null && (!Number.isInteger(usuarioId) || usuarioId <= 0)) {
        return res.status(400).json({
            status: 'error',
            mensaje: 'usuario_id no es válido'
        });
    }

    try {
        const [result] = await db.execute(
            'UPDATE tarjetas_rfid SET usuario_id = ? WHERE UPPER(uid_rfid) = ?',
            [usuarioId, uidLimpio]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                status: 'error',
                mensaje: 'Tarjeta no encontrada'
            });
        }

        return res.json({
            status: 'ok',
            mensaje: `Usuario de la tarjeta ${uidLimpio} actualizado`
        });
    } catch (error) {
        console.error('Error al asignar usuario a tarjeta:', error.message);
        return res.status(500).json({
            status: 'error',
            mensaje: 'Error al asignar el usuario a la tarjeta'
        });
    }
});

app.patch('/api/tarjetas/:uid/estado', verificarApiKey, async (req, res) => {
    const uidLimpio = String(req.params.uid || '').trim().toUpperCase();
    const nuevoEstado = String(req.body.estado || '').trim();

    if (!uidLimpio || !nuevoEstado) {
        return res.status(400).json({
            status: 'error',
            mensaje: 'Debes enviar un UID valido y el campo estado'
        });
    }

    try {
        const [result] = await db.execute(
            `UPDATE tarjetas_rfid
             SET estado = ?
             WHERE UPPER(uid_rfid) = ?`,
            [nuevoEstado, uidLimpio]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                status: 'error',
                mensaje: 'Tarjeta no encontrada'
            });
        }

        return res.json({
            status: 'ok',
            mensaje: `Estado de la tarjeta ${uidLimpio} actualizado a ${nuevoEstado}`
        });
    } catch (error) {
        console.error('Error al actualizar estado de tarjeta:', error.message);
        return res.status(500).json({
            status: 'error',
            mensaje: 'Error al actualizar el estado de la tarjeta'
        });
    }
});

// Listar roles disponibles
app.get('/api/roles', verificarApiKey, async (req, res) => {
    try {
        const [rows] = await db.execute(
            'SELECT id, nombre_rol FROM roles ORDER BY id ASC'
        );

        return res.json({
            status: 'ok',
            cantidad: rows.length,
            roles: rows
        });
    } catch (error) {
        console.error('Error al consultar roles:', error.message);
        return res.status(500).json({
            status: 'error',
            mensaje: 'Error al obtener los roles'
        });
    }
});

app.get('/api/usuarios', verificarApiKey, async (req, res) => {
    try {
        const [rows] = await db.execute(
            `SELECT
                u.id,
                u.nombre,
                u.documento,
                u.rol_id,
                r.nombre_rol,
                u.activo
             FROM usuarios u
             LEFT JOIN roles r ON u.rol_id = r.id
             ORDER BY u.id ASC`
        );

        return res.json({
            status: 'ok',
            cantidad: rows.length,
            usuarios: rows
        });
    } catch (error) {
        console.error('Error al consultar usuarios:', error.message);
        return res.status(500).json({
            status: 'error',
            mensaje: 'Error al obtener los usuarios'
        });
    }
});

app.post('/api/usuarios', verificarApiKey, async (req, res) => {
    const nombre = String(req.body.nombre || '').trim();
    const documentoRaw = req.body.documento;
    const documento = documentoRaw === undefined || documentoRaw === null || String(documentoRaw).trim() === ''
        ? null
        : String(documentoRaw).trim().slice(0, 20);
    const rolId = req.body.rol_id === '' || req.body.rol_id === undefined || req.body.rol_id === null
        ? null
        : Number(req.body.rol_id);
    const activo = req.body.activo === undefined ? 1 : Number(req.body.activo) ? 1 : 0;

    if (!nombre) {
        return res.status(400).json({
            status: 'error',
            mensaje: 'El nombre del usuario es obligatorio'
        });
    }

    if (rolId !== null && (!Number.isInteger(rolId) || rolId <= 0)) {
        return res.status(400).json({
            status: 'error',
            mensaje: 'rol_id no es válido'
        });
    }

    try {
        const [result] = await db.execute(
            'INSERT INTO usuarios (nombre, documento, rol_id, activo) VALUES (?, ?, ?, ?)',
            [nombre, documento, rolId, activo]
        );

        return res.status(201).json({
            status: 'ok',
            id: result.insertId,
            mensaje: `Usuario "${nombre}" creado correctamente`
        });
    } catch (error) {
        console.error('Error al crear usuario:', error.message);
        if (error.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({
                status: 'error',
                mensaje: 'Ya existe un usuario con ese documento'
            });
        }
        return res.status(500).json({
            status: 'error',
            mensaje: 'Error al crear el usuario en la base de datos'
        });
    }
});

// Cambiar rol de un usuario
app.patch('/api/usuarios/:id/rol', verificarApiKey, async (req, res) => {
    const usuarioId = Number(req.params.id);
    const rolId = req.body.rol_id === '' || req.body.rol_id === undefined || req.body.rol_id === null
        ? null
        : Number(req.body.rol_id);

    if (!Number.isInteger(usuarioId) || usuarioId <= 0) {
        return res.status(400).json({
            status: 'error',
            mensaje: 'ID de usuario no válido'
        });
    }

    if (rolId !== null && (!Number.isInteger(rolId) || rolId <= 0)) {
        return res.status(400).json({
            status: 'error',
            mensaje: 'rol_id no es válido'
        });
    }

    try {
        const [result] = await db.execute(
            'UPDATE usuarios SET rol_id = ? WHERE id = ?',
            [rolId, usuarioId]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                status: 'error',
                mensaje: 'Usuario no encontrado'
            });
        }

        return res.json({
            status: 'ok',
            mensaje: `Rol del usuario #${usuarioId} actualizado`
        });
    } catch (error) {
        console.error('Error al actualizar rol de usuario:', error.message);
        return res.status(500).json({
            status: 'error',
            mensaje: 'Error al actualizar el rol del usuario'
        });
    }
});

app.patch('/api/usuarios/:id/estado', verificarApiKey, async (req, res) => {
    const usuarioId = Number(req.params.id);
    const activo = Number(req.body.activo) ? 1 : 0;

    if (!Number.isInteger(usuarioId) || usuarioId <= 0) {
        return res.status(400).json({
            status: 'error',
            mensaje: 'ID de usuario no válido'
        });
    }

    try {
        const [result] = await db.execute(
            'UPDATE usuarios SET activo = ? WHERE id = ?',
            [activo, usuarioId]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                status: 'error',
                mensaje: 'Usuario no encontrado'
            });
        }

        return res.json({
            status: 'ok',
            mensaje: `Estado del usuario actualizado a ${activo ? 'Activo' : 'Inactivo'}`
        });
    } catch (error) {
        console.error('Error al actualizar estado de usuario:', error.message);
        return res.status(500).json({
            status: 'error',
            mensaje: 'Error al actualizar el estado del usuario'
        });
    }
});

async function manejarComandoTelegram(msg) {
    const chatId = String(msg.chat?.id || '');
    const texto = String(msg.text || '').trim();

    if (!texto.startsWith('/')) return;

    if (!TELEGRAM_CHAT_ID || chatId !== String(TELEGRAM_CHAT_ID)) {
        console.warn(`Comando de Telegram ignorado desde chat no autorizado: ${chatId}`);
        return;
    }

    const partes = texto.split(/\s+/);
    const comando = partes[0].toLowerCase().split('@')[0];
    const argumento = (partes[1] || '').trim().toUpperCase();

    try {
        if (comando === '/start' || comando === '/ayuda') {
            enviarAlertaTelegram(
                '🤖 Comandos disponibles:\n' +
                '/logs [n] - Últimos accesos (ej: /logs 5)\n' +
                '/tarjetas - Listar tarjetas registradas\n' +
                '/bloquear <UID> - Bloquear tarjeta\n' +
                '/activar <UID> - Activar tarjeta'
            );
            return;
        }

        if (comando === '/logs') {
            const limite = Math.min(Math.max(parseInt(argumento, 10) || 5, 1), 20);
            const [rows] = await db.execute(
                `SELECT l.uid_leido, l.resultado, l.fecha_hora, u.nombre AS usuario_nombre
                 FROM logs_acceso l
                 LEFT JOIN usuarios u ON l.usuario_id = u.id
                 ORDER BY l.id DESC
                 LIMIT ${limite}`
            );

            if (rows.length === 0) {
                enviarAlertaTelegram('📋 No hay registros de acceso todavía.');
                return;
            }

            const lineas = rows.map((r) => {
                const quien = r.usuario_nombre || 'Desconocido';
                return `• ${r.resultado} | ${r.uid_leido} (${quien})`;
            });

            enviarAlertaTelegram(`📋 Últimos ${rows.length} accesos:\n` + lineas.join('\n'));
            return;
        }

        if (comando === '/tarjetas') {
            const [rows] = await db.execute(
                `SELECT t.uid_rfid, t.estado, u.nombre AS usuario_nombre
                 FROM tarjetas_rfid t
                 LEFT JOIN usuarios u ON t.usuario_id = u.id
                 ORDER BY t.id ASC`
            );

            if (rows.length === 0) {
                enviarAlertaTelegram('💳 No hay tarjetas registradas.');
                return;
            }

            const lineas = rows.map((t) => {
                const usr = t.usuario_nombre || 'Sin usuario';
                return `• ${t.uid_rfid} [${t.estado}] - ${usr}`;
            });

            enviarAlertaTelegram('💳 Tarjetas registradas:\n' + lineas.join('\n'));
            return;
        }

        if (comando === '/bloquear' || comando === '/activar') {
            if (!argumento) {
                enviarAlertaTelegram(`⚠️ Uso correcto: ${comando} <UID> (ej: ${comando} 926BF206)`);
                return;
            }

            const nuevoEstado = comando === '/bloquear' ? 'Bloqueada' : 'Activa';
            const [result] = await db.execute(
                'UPDATE tarjetas_rfid SET estado = ? WHERE UPPER(uid_rfid) = ?',
                [nuevoEstado, argumento]
            );

            if (result.affectedRows === 0) {
                enviarAlertaTelegram(`❌ No se encontró la tarjeta con UID ${argumento}.`);
                return;
            }

            const icono = nuevoEstado === 'Bloqueada' ? '🔒' : '🔓';
            enviarAlertaTelegram(`${icono} Tarjeta ${argumento} actualizada a: ${nuevoEstado}`);
            return;
        }

        enviarAlertaTelegram('❓ Comando no reconocido. Usa /ayuda para ver la lista.');
    } catch (err) {
        console.error('Error ejecutando comando de Telegram:', err.message);
        enviarAlertaTelegram('❌ Error al consultar la base de datos.');
    }
}

let offsetTelegram = 0;
let pollingActivo = false;

async function iniciarPollingTelegram() {
    if (!TELEGRAM_BOT_TOKEN || pollingActivo) return;
    pollingActivo = true;

    while (pollingActivo) {
        try {
            const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getUpdates?timeout=25&offset=${offsetTelegram}`;
            const resp = await fetch(url);
            if (!resp.ok) {
                await new Promise((r) => setTimeout(r, 3000));
                continue;
            }

            const data = await resp.json();
            if (data.ok && Array.isArray(data.result)) {
                for (const update of data.result) {
                    offsetTelegram = update.update_id + 1;
                    if (update.message) {
                        await manejarComandoTelegram(update.message);
                    }
                }
            }
        } catch (err) {
            console.warn('Reintentando conexión con Telegram:', err.message);
            await new Promise((r) => setTimeout(r, 4000));
        }
    }
}

app.listen(PORT, () => {
    console.log(`Servidor IoT corriendo en http://localhost:${PORT}`);
    configurarComandosPrivadosTelegram();
    iniciarPollingTelegram();
});