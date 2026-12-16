# Prepara Carrera · Planificador Adaptativo de Running (PWA)

![PWA](https://img.shields.io/badge/PWA-Offline--First-2563eb?style=flat-square)
![JavaScript](https://img.shields.io/badge/JavaScript-ES%20Modules-f7df1e?style=flat-square)
![Firebase](https://img.shields.io/badge/Firebase-v10%20Auth%20%2B%20Firestore-ffca28?style=flat-square)
![Zero-Build](https://img.shields.io/badge/Build-Zero--Dependencies-10b981?style=flat-square)

Aplicación web progresiva (PWA) modular y *offline-first* que genera automáticamente planes de entrenamiento personalizados para cualquier carrera (`5K`, `10K`, `15K`, Media Maratón, Maratón o distancia libre) en función de la fecha objetivo y la disponibilidad semanal del corredor (`2` a `5` días por semana).

---

## Funcionalidades implementadas

- **Buscador de carreras populares y modo personalizado (`src/js/races-catalog.js`):** catálogo integrado de carreras populares en España y Europa con filtro por distancia y cálculo automático de la próxima edición futura, junto a creación libre de pruebas con cualquier nombre, distancia y fecha.
- **Generador dinámico de plan y zonas (`src/js/plan-generator.js`):**
  - Calcula automáticamente las semanas entre la fecha de inicio y el día de la carrera (con periodización proporcional en 4 fases: Base, Construcción, Pico y Tapering + descargas intermedias).
  - Adapta la estructura de sesiones a `2`, `3`, `4` o `5` días por semana, eligiendo entre enfoque **Noruego** (Umbral `Z4` + Base `Z2`) o **Equilibrado** (`Z3` específico + `Z2`).
  - Calibra las **5 zonas de ritmo y pulso** (`Z1`–`Z5`) mediante la fórmula de Riegel y la `FC máx.` introducida por el usuario.
- **Telemetría GPX en cliente (`src/js/gpx-parser.js`):** lectura directa de archivos `.gpx` (Zepp/Amazfit, Garmin, Strava) usando `DOMParser` y Haversine para autorrellenar distancia, tiempo en movimiento, desnivel positivo, ritmo y frecuencia cardíaca.
- **Visualización SVG nativa:** gráfica interactiva de doble eje (**Ritmo medio vs. Pulso medio** con referencia dinámica de ritmo objetivo) y gráfica de **Volumen semanal (km)** sin librerías externas.
- **Selector de estilo visual y tema:** conmutación instantánea sin parpadeo entre **Estilo Deportivo** (claro/oscuro técnico limpio) y **Estilo Anime** (claro con estética Luffy/olas SVG y oscuro con estética Killua/rayos SVG y filtros `feGaussianBlur`).
- **Persistencia híbrida y respaldo `.json`:** guardado inmediato en `localStorage`, exportación/importación completa (`config` + `workouts`) en `.json` y sincronización en tiempo real con Firebase Auth y Cloud Firestore en la colección aislada `users/{uid}/race_planner/{docId}`.
- **Calculadora dinámica de parciales:** tiempos de paso ajustados a la distancia de la carrera comparando estrategia progresiva en negativo frente a ritmo uniforme.

---

## Estructura del proyecto

```text
├── index.html                  # Entrada PWA, configurador multi-carrera y modales
├── manifest.json               # Manifiesto instalable
├── sw.js                       # Service Worker network-first con respaldo offline
├── public/
│   └── icons/                  # Iconos SVG y PNG (192x192, 512x512, maskable)
└── src/
    ├── css/
    │   └── styles.css          # Sistema visual 2x2 (Deportivo/Anime x Claro/Oscuro)
    └── js/
        ├── app.js              # Estado, UI reactiva, gráficas SVG y sincronización híbrida
        ├── races-catalog.js    # Buscador y catálogo de carreras populares
        ├── plan-generator.js   # Generador de planes, zonas (Riegel) y parciales
        ├── gpx-parser.js       # Lector GPX en cliente con Haversine y FC
        └── firebase-config.js  # Firebase v10 modular (Auth + colección race_planner)
```

---

## Persistencia y reglas de Cloud Firestore

Esta aplicación comparte el proyecto Firebase `prepara-15k` en una subcolección dedicada (`users/{uid}/race_planner/{docId}`) para mantener aislados sus datos respecto a otros planes:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/workouts/{sessionId} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
    match /users/{userId}/race_planner/{docId} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

---

## Desarrollo local

```bash
npx serve -l 3000 .
```
