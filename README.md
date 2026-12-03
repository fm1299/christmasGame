# Adivina el personaje

Trivia navideña de 5 preguntas (20 pts c/u = 100 pts). El puntaje baja con cada segundo que pasa, estilo Kahoot.

## Ejecutar

    npm install
    set ADMIN_PASSWORD=tu_clave      (PowerShell: $env:ADMIN_PASSWORD="tu_clave")
    npm start

| Página | URL | Para qué |
|---|---|---|
| Jugadores | `/` | Registro (solo nombre) + preguntas. Entrar desde el celular con la IP que imprime el servidor |
| Pantalla  | `/pantalla` | Proyectar: espera, cuenta regresiva y podio Top 3 |
| Admin     | `/admin` | Configurar tiempos, iniciar/finalizar/reiniciar, ver participantes, exportar CSV |

## Reglas
- Cada pregunta: 20 pts al instante → baja linealmente hasta 1 pt al agotarse el tiempo (segundos por pregunta configurable). Incorrecta o sin responder = 0.
- Orden de preguntas aleatorio por jugador (estable al recargar; el orden de las opciones es fijo).
- El reloj lo lleva el servidor (recargar la página no reinicia el tiempo).
- Una sola participación: nombre único (sin distinguir mayúsculas/acentos) + cookie del dispositivo.
- Al cumplirse la duración total (o "Finalizar ahora") se cierra el juego y se muestra el Top 3.
- Desempate: más puntos → menos tiempo (pregunta sin responder = tiempo límite completo) → quien se registró primero.

Datos en `data/game.db` (SQLite; ruta configurable con `DATA_DIR`). Preguntas en `questions.js`.

Despliegue en Oracle Cloud / servidor Linux: ver [DEPLOY.md](DEPLOY.md).

