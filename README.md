# AccessGuard IoT — Control de Acceso con ESP32, RFID y Telegram

![Vista general del circuito AccessGuard IoT](img/img_circuit.jpg)

Sistema de control de acceso por radiofrecuencia (**RFID MIFARE 13.56 MHz**) gestionado desde la nube, con panel web administrativo (**AccessGuard IoT**), notificaciones y control vía **Telegram**, y controles orientados al cumplimiento de datos personales (**Ley 1581 de 2012 — Habeas Data**).

Integra hardware con **ESP32** (`proyectoGabbo.ino`), backend en **Node.js / Express**, base de datos **MySQL**, autenticación por cabecera **`x-api-key`** sobre **HTTPS** y despliegue en **Railway**.

## Características Principales

* **Validación RFID en Tiempo Real:** Lectura de UIDs con lector RC522 y consulta segura a la API desde el ESP32.
* **Dashboard AccessGuard IoT:** Interfaz con selector de tema oscuro/claro, métricas y gráfica de actividad, gestión de usuarios y tarjetas, exportación CSV, cierre automático por inactividad y avisos de Habeas Data.
* **Integración con Telegram:** Alertas de accesos permitidos/denegados y administración remota mediante el bot.
* **Seguridad:** Comunicación HTTPS y validación por `x-api-key` entre el firmware, el panel y el backend.
* **Nube y Trazabilidad:** Alojamiento en Railway con registro de eventos (`logs_acceso`), fecha/hora, UID y usuario.

---

## Hardware y Conexiones

El montaje físico reúne el microcontrolador ESP32, el lector RFID-RC522, una pantalla LCD 16x2 con módulo I2C (`0x27`), un módulo de relé y un buzzer.

| Componente | Rol en el Sistema | Pinout principal (ESP32) | Imagen |
| :--- | :--- | :--- | :--- |
| **ESP32** | Conectividad Wi-Fi, lógica de lectura y peticiones HTTPS a la API | Control principal | ![Detalle ESP32](img/img_esp32.jpg) |
| **RFID-RC522** | Lectura de tarjetas y llaveros RFID 13.56 MHz | `SDA/SS: 5`, `RST: 4`, `SCK: 18`, `MOSI: 23`, `MISO: 19`, `3.3V` | ![Detalle lector RFID](img/img_rfid.jpg) |
| **LCD 16x2 I2C** | Mensajes de estado en sitio (`Acercar Tarjeta`, `Acceso Concedido`, errores) | `SDA: 21`, `SCL: 22` (`0x27`) | ![Detalle pantalla LCD](img/img_lcd.jpg) |
| **Módulo Relé** | Activación de chapa, electroimán o indicador de apertura | `IN: 26` | ![Detalle módulo relé](img/img_rele.jpg) |
| **Buzzer** | Señal sonora de inicio, confirmación o alerta de acceso denegado | `PIN: 25` | ![Detalle buzzer](img/img_buzzer.jpg) |

### Diagrama y Cableado Real

![Diagrama de conexiones en Wokwi](img/img_dgm.jpg)

![Cableado real en protoboard](img/img_cableado.jpg)

---

## Software, Dashboard y Telegram

* **Firmware (`proyectoGabbo.ino`):** Conecta a Wi-Fi, lee el UID de la tarjeta MFRC522, envía `POST /api/verificar-acceso` con `x-api-key` y responde en el LCD, buzzer y relé.
* **Backend y Base de Datos (Node.js + MySQL en Railway):** Expone los endpoints REST (`/api/verificar-acceso`, `/api/roles`, `/api/usuarios`, `/api/tarjetas`, `/api/logs`), administra MySQL y coordina el bot de Telegram.
* **Frontend (`public/index.html`):** Panel **AccessGuard IoT** servido por Express con soporte de modo claro/oscuro, telemetría y políticas de tratamiento de datos.

### Vista del Dashboard

![Dashboard AccessGuard IoT](img/img_dboard.jpg)

### Alertas y Control en Telegram

![Notificaciones en Telegram](img/img.t.png)

---

## Instalación y Despliegue

### Prerrequisitos

* Arduino IDE con soporte para **ESP32** y las librerías `MFRC522`, `LiquidCrystal_I2C` y `ArduinoJson`.
* Repositorio en **GitHub**, proyecto en **Railway** con base de datos **MySQL** y bot en **Telegram** (`@BotFather`).

### Pasos Básicos

**Clonar el repositorio:**
   ```bash
   git clone [https://github.com/Gabb031/Proyecto_IoT.git](https://github.com/Gabb031/Proyecto_IoT.git)

Configurar la base de datos y variables en Railway: Crea las tablas de MySQL y define las variables de entorno (DATABASE_URL, API_SECRET_KEY, configuración de Telegram, etc.).

Subir y desplegar el backend: Haz push a tu rama principal para que Railway compile y levante el servidor Node.js.

Cargar el firmware al ESP32: Abre proyectoGabbo.ino, configura tu Wi-Fi, SERVER_URL de Railway y API_KEY (sin exponer credenciales reales en repositorios públicos), y súbelo a la placa.

Privacidad y Legalidad

El tratamiento de nombres, números de documento y registros de acceso se plantea bajo los principios de autorización, finalidad y seguridad de la Ley 1581 de 2012 (Habeas Data) en Colombia, incorporando avisos y controles de autorización en el panel web.

Licencia
Este proyecto se distribuye bajo la licencia MIT. Revisa el archivo LICENSE para más detalles.

Desarrollado por Gabriel Buitrago/Gabb031 — 2026