# Pulse Messenger — GitHub Pages (Static Frontend)

Эта папка содержит готовую статическую сборку фронтенда для публикации на **GitHub Pages**.

## Как выложить на GitHub Pages
1. Создайте новый репозиторий на GitHub (например, `pulse-messenger`).
2. Загрузите **содержимое** папки `githubsait` в корень ветки `main` этого репозитория (включая `index.html`, `404.html`, `.nojekyll` и папку `assets/`).
3. Откройте **Settings → Pages** в репозитории.
4. В разделе **Build and deployment** выберите `Deploy from a branch`, ветка `main`, папка `/ (root)` и нажмите **Save**.
5. Через 1–2 минуты сайт будет доступен по адресу `https://<ваш-логин>.github.io/<имя-репозитория>/`.

## Важно про сервер (Backend)
GitHub Pages раздает только статические файлы (HTML/CSS/JS). Чтобы работали регистрация, чаты и WebRTC-звонки между пользователями в интернете:
1. Разверните папку `server/` на любом Node.js-хостинге (например, Render, Railway, Fly.io или VPS).
2. При сборке клиента укажите URL вашего бэкенда через переменную окружения:
   ```bash
   VITE_API_URL=https://your-backend-url.com npm --prefix client run build
   ```
   и скопируйте `client/dist/` в `githubsait/`.
