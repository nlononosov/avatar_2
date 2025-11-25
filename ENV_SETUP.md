# 🔧 Настройка переменных окружения

## Проблема
Переменные окружения для Twitch авторизации и ЮKassa не загружаются, поэтому авторизация не работает и платежи не создаются.

## Решение

### 1. Создайте файл `.env` в корне проекта
Создайте файл `.env` рядом с `server.js` и `package.json`:

```bash
# Twitch Configuration - ОБЯЗАТЕЛЬНО для авторизации
TWITCH_CLIENT_ID=ваш_twitch_client_id
TWITCH_CLIENT_SECRET=ваш_twitch_client_secret

# Server Configuration
BASE_URL=http://localhost:3000

# YooKassa Configuration - для платежей
YK_SHOP_ID=ваш_shop_id_из_кабинета_юкасса
YK_SECRET_KEY=test_ваш_секретный_ключ_из_кабинета

# Redis configuration (обязательно для масштабирования)
REDIS_URL=redis://localhost:6379
REDIS_REQUIRED=true
REDIS_TLS=false

# DonationAlerts polling (автоматически масштабируется)
DA_POLL_CONCURRENCY=4
DA_POLL_INTERVAL_MS=5000
DA_POLL_LOCK_TTL_MS=4500

# Database concurrency
DB_CONCURRENCY=4
```

### 2. Получите Twitch Client ID и Client Secret
**ОБЯЗАТЕЛЬНО для работы авторизации**

1. Зайдите на [Twitch Developer Console](https://dev.twitch.tv/console/apps)
2. Создайте новое приложение или используйте существующее
3. Скопируйте **Client ID** (обычно строка из ~30 символов)
4. Сгенерируйте/скопируйте **Client Secret**
5. Установите **Redirect URI**: `http://localhost:3000/auth/twitch/callback`
6. Сохраните изменения

### 3. Получите данные из кабинета ЮKassa
1. Зайдите в [личный кабинет ЮKassa](https://yookassa.ru/my)
2. Скопируйте **Shop ID** (это не ключ, а ID магазина)
3. Скопируйте **Секретный ключ** (начинается с `test_` для тестового режима)

### 4. Замените значения в .env
```bash
TWITCH_CLIENT_ID=abc123def456ghi789jkl012mno345pqr678stu901vwx
TWITCH_CLIENT_SECRET=def456ghi789jkl012mno345pqr678stu901vwx123yz

YK_SHOP_ID=123456
YK_SECRET_KEY=test_qtwttzXkPYl3duCCyPJwjUZmOIj0Aa1gAQay_2jvf_o
```

### 5. Перезапустите сервер
```bash
# Остановите сервер (Ctrl+C)
# Затем запустите снова
npm start
```

### 6. Проверьте логи
При запуске вы должны увидеть:
```
[config] BASE_URL = http://localhost:3000
[config] SCOPES = chat:read chat:edit
[config] YK_SHOP_ID = Set
[config] YK_SECRET_KEY = Set
[config] DA_CLIENT_ID = Set
[config] DA_CLIENT_SECRET = Set
[config] DA_REDIRECT_URI = http://localhost:3000/auth/donationalerts/callback
YooKassa config: { shopId: 'Set', secretKey: 'Set', baseUrl: 'http://localhost:3000' }
```

Если видите `Missing` для TWITCH_CLIENT_ID или TWITCH_CLIENT_SECRET - проверьте файл `.env` и перезапустите сервер.

## Тестирование

### Авторизация через Twitch
1. Откройте веб-интерфейс управления
2. Нажмите кнопку авторизации
3. Должны перенаправить на Twitch для входа
4. После успешной авторизации вернетесь в панель управления

### Платежи
После настройки попробуйте создать платеж на 100+ монет через интерфейс.
