# LifeOS

Gastos, lo que te deben tus amigos, pagos fijos y hábitos. Página estática (GitHub Pages) con Supabase detrás.

- `js/parser.js` lee frases como "cena 50, Jason 15, Aldair 20". El bot usa una copia en `supabase/functions/telegram-bot/`.
- `js/model.js` reglas de plata, `js/sheet.js` la hoja, `js/store.js` guardado y trabajo sin conexión, `js/app.js` las pantallas.
- `supabase/` base de datos y bot. El bot necesita el secreto `TELEGRAM_BOT_TOKEN`.
- Pruebas: `npm test`
