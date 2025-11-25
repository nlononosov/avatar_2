const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dbPath = path.join(__dirname, 'data.sqlite');
const db = new Database(dbPath, { fileMustExist: false });

// Gift types and IDs
const GIFT_TYPES = {
  COMMON: 'common',
  UNCOMMON: 'uncommon', 
  RARE: 'rare'
};

const GIFT_IDS = {
  [GIFT_TYPES.COMMON]: ['1'],
  [GIFT_TYPES.UNCOMMON]: ['1'],
  [GIFT_TYPES.RARE]: ['1']
};

// Надёжнее работать в WAL
db.pragma('journal_mode = WAL');

// 1) Базовая таблица, если её ещё нет
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  twitch_user_id TEXT UNIQUE NOT NULL,
  display_name TEXT,
  login TEXT,
  -- Колонки ниже могут отсутствовать в старой базе, добавим миграцией
  profile_image_url TEXT,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  scope TEXT,
  expires_at INTEGER,
  updated_at INTEGER NOT NULL
);
`);

// 2) Таблица для настроек игр стримеров
db.exec(`
CREATE TABLE IF NOT EXISTS streamer_game_settings (
  streamer_id TEXT PRIMARY KEY,
  min_participants INTEGER NOT NULL DEFAULT 1,
  max_participants INTEGER NOT NULL DEFAULT 10,
  registration_time INTEGER NOT NULL DEFAULT 10,
  max_avatars INTEGER NOT NULL DEFAULT 20,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`);

// 3) Таблица для подарков с названиями
db.exec(`
CREATE TABLE IF NOT EXISTS gifts (
  id TEXT PRIMARY KEY,
  gift_type TEXT NOT NULL,
  gift_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`);

// 4) Миграция: добавить недостающие колонки в существующую таблицу
(function migrateUsersTable() {
  const cols = db.prepare(`PRAGMA table_info('users')`).all()
    .reduce((acc, c) => (acc.add(c.name), acc), new Set());

  const addColumn = (name, type) => {
    const sql = `ALTER TABLE users ADD COLUMN ${name} ${type}`;
    db.exec(sql);
  };

  // Добавляем по необходимости (SQLite допускает ADD COLUMN без дефолта)
  if (!cols.has('profile_image_url')) addColumn('profile_image_url', 'TEXT');
  if (!cols.has('refresh_token')) addColumn('refresh_token', 'TEXT');
  if (!cols.has('scope')) addColumn('scope', 'TEXT');
  if (!cols.has('expires_at')) addColumn('expires_at', 'INTEGER');
  if (!cols.has('updated_at')) addColumn('updated_at', "INTEGER NOT NULL DEFAULT (strftime('%s','now'))");
  if (!cols.has('coins')) addColumn('coins', 'INTEGER NOT NULL DEFAULT 0');
  if (!cols.has('da_username')) addColumn('da_username', 'TEXT');
  if (!cols.has('da_user_id')) addColumn('da_user_id', 'TEXT');
  if (!cols.has('avatar_timeout_seconds')) addColumn('avatar_timeout_seconds', 'INTEGER NOT NULL DEFAULT 300');
  if (!cols.has('promo_code')) addColumn('promo_code', 'TEXT');
  if (!cols.has('promo_assigned_at')) addColumn('promo_assigned_at', 'INTEGER');
  if (!cols.has('promo_code')) addColumn('promo_code', 'TEXT');

  // Убедимся в уникальности twitch_user_id (на старых БД индекса мог не быть)
  const idx = db.prepare(`PRAGMA index_list('users')`).all();
  const hasUniqueIdx = idx.some(i => i.unique && i.name === 'users_twitch_user_id_unique');

  if (!hasUniqueIdx) {
    // Попробуем создать уникальный индекс (если в таблице уже есть дубль — упадёт).
    // Если боитесь падения, сначала вручную почистите дубликаты.
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS users_twitch_user_id_unique ON users(twitch_user_id)`);
  }
})();

// Миграция: добавить поле max_avatars в таблицу настроек игр
(function migrateGameSettingsTable() {
  try {
    const cols = db.prepare(`PRAGMA table_info('streamer_game_settings')`).all()
      .reduce((acc, c) => (acc.add(c.name), acc), new Set());
    if (!cols.has('max_avatars')) {
      db.exec(`ALTER TABLE streamer_game_settings ADD COLUMN max_avatars INTEGER NOT NULL DEFAULT 20`);
      console.log('[DB] Added max_avatars column to streamer_game_settings table');
    }
  } catch (error) {
    console.error('[DB] Error migrating streamer_game_settings table:', error);
  }
})();

// Таблица промокодов
db.exec(`
CREATE TABLE IF NOT EXISTS promo_codes (
  code TEXT PRIMARY KEY,
  description TEXT,
  discount_percent INTEGER NOT NULL DEFAULT 10,
  skin_type TEXT NOT NULL,
  skin_id TEXT NOT NULL,
  created_by TEXT,
  usage_count INTEGER NOT NULL DEFAULT 0,
  coins_purchased_total INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`);

// Миграция: добавить поле max_avatars в таблицу streamer_game_settings
(function migrateGameSettingsTable() {
  try {
    const cols = db.prepare(`PRAGMA table_info('streamer_game_settings')`).all()
      .reduce((acc, c) => (acc.add(c.name), acc), new Set());
    
    if (!cols.has('max_avatars')) {
      db.exec(`ALTER TABLE streamer_game_settings ADD COLUMN max_avatars INTEGER NOT NULL DEFAULT 20`);
      console.log('[DB] Added max_avatars column to streamer_game_settings table');
    }
  } catch (error) {
    console.error('[DB] Error migrating streamer_game_settings table:', error);
  }
})();

// Миграция: добавить новые поля в таблицу промокодов
(function migratePromoCodesTable() {
  try {
    const cols = db.prepare(`PRAGMA table_info('promo_codes')`).all()
      .reduce((acc, c) => (acc.add(c.name), acc), new Set());

    if (!cols.has('description')) {
      db.exec(`ALTER TABLE promo_codes ADD COLUMN description TEXT`);
      console.log('[DB] Added description column to promo_codes table');
    }

    if (!cols.has('created_by')) {
      db.exec(`ALTER TABLE promo_codes ADD COLUMN created_by TEXT`);
      console.log('[DB] Added created_by column to promo_codes table');
    }

    if (!cols.has('coins_purchased_total')) {
      db.exec(`ALTER TABLE promo_codes ADD COLUMN coins_purchased_total INTEGER NOT NULL DEFAULT 0`);
      console.log('[DB] Added coins_purchased_total column to promo_codes table');
    }
  } catch (error) {
    console.error('[DB] Error migrating promo_codes table:', error);
  }
})();

// Инициализация подарков с названиями
(function initializeGifts() {
  const now = Date.now();
  
  const gifts = [
    { id: 'gift_common_1', gift_type: 'common', gift_id: '1', name: 'Печенька', description: 'Вкусное печенье для поднятия настроения' },
    { id: 'gift_uncommon_1', gift_type: 'uncommon', gift_id: '1', name: 'Коробочка', description: 'Загадочная коробочка с сюрпризом' },
    { id: 'gift_rare_1', gift_type: 'rare', gift_id: '1', name: 'Тортик', description: 'Праздничный тортик для особого случая' }
  ];
  
  gifts.forEach(gift => {
    const existing = db.prepare(`SELECT id FROM gifts WHERE id = ?`).get(gift.id);
    if (!existing) {
      db.prepare(`
        INSERT INTO gifts (id, gift_type, gift_id, name, description, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(gift.id, gift.gift_type, gift.gift_id, gift.name, gift.description, now, now);
    }
  });
})();

// 3) Таблица для аватаров пользователей
db.exec(`
CREATE TABLE IF NOT EXISTS user_avatars (
  twitch_user_id TEXT PRIMARY KEY,
  body_skin TEXT NOT NULL DEFAULT 'body_skin_1',
  face_skin TEXT NOT NULL DEFAULT 'face_skin_1', 
  clothes_type TEXT DEFAULT NULL,
  others_type TEXT DEFAULT NULL,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  FOREIGN KEY(twitch_user_id) REFERENCES users(twitch_user_id) ON DELETE CASCADE
);
`);

// Миграция: разрешаем NULL для clothes_type и others_type
try {
  // Проверяем структуру таблицы
  const tableInfo = db.prepare("PRAGMA table_info(user_avatars)").all();
  const clothesColumn = tableInfo.find(col => col.name === 'clothes_type');
  
  // Если колонка существует и имеет NOT NULL, пересоздаем таблицу
  if (clothesColumn && clothesColumn.notnull === 1) {
    console.log('[DB] Starting migration to allow NULL for clothes_type and others_type...');
    
    // Создаем временную таблицу с правильной схемой
    db.exec(`
      CREATE TABLE user_avatars_new (
        twitch_user_id TEXT PRIMARY KEY,
        body_skin TEXT NOT NULL DEFAULT 'body_skin_1',
        face_skin TEXT NOT NULL DEFAULT 'face_skin_1', 
        clothes_type TEXT DEFAULT NULL,
        others_type TEXT DEFAULT NULL,
        created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
        updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
        FOREIGN KEY(twitch_user_id) REFERENCES users(twitch_user_id) ON DELETE CASCADE
      );
    `);
    
    // Копируем данные, преобразуя пустые строки в NULL
    db.exec(`
      INSERT INTO user_avatars_new 
      SELECT 
        twitch_user_id,
        body_skin,
        face_skin,
        CASE WHEN clothes_type = '' OR clothes_type IS NULL THEN NULL ELSE clothes_type END,
        CASE WHEN others_type = '' OR others_type IS NULL THEN NULL ELSE others_type END,
        created_at,
        updated_at
      FROM user_avatars;
    `);
    
    // Удаляем старую таблицу и переименовываем новую
    db.exec(`DROP TABLE user_avatars;`);
    db.exec(`ALTER TABLE user_avatars_new RENAME TO user_avatars;`);
    
    console.log('[DB] Successfully migrated user_avatars table to allow NULL for clothes_type and others_type');
  } else {
    console.log('[DB] user_avatars table already allows NULL for clothes_type and others_type');
  }
} catch (error) {
  // Если миграция уже выполнена или произошла ошибка, просто продолжаем
  if (error.message && !error.message.includes('no such table')) {
    console.error('[DB] Migration error:', error.message);
  }
}

// 4) Таблица заблокированных скинов
db.exec(`
CREATE TABLE IF NOT EXISTS locked_skins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  skin_type TEXT NOT NULL,
  skin_id TEXT NOT NULL,
  price INTEGER NOT NULL DEFAULT 100,
  is_locked BOOLEAN NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  UNIQUE(skin_type, skin_id)
);
`);

// 5) Таблица купленных скинов пользователей
db.exec(`
CREATE TABLE IF NOT EXISTS user_purchased_skins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  twitch_user_id TEXT NOT NULL,
  skin_type TEXT NOT NULL,
  skin_id TEXT NOT NULL,
  purchased_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  FOREIGN KEY (twitch_user_id) REFERENCES users(twitch_user_id),
  UNIQUE(twitch_user_id, skin_type, skin_id)
);
`);

// 4) Таблица для подарков пользователей
db.exec(`
CREATE TABLE IF NOT EXISTS user_gifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  twitch_user_id TEXT NOT NULL,
  gift_type TEXT NOT NULL,
  gift_id TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  FOREIGN KEY(twitch_user_id) REFERENCES users(twitch_user_id) ON DELETE CASCADE,
  UNIQUE(twitch_user_id, gift_type, gift_id)
);
`);

// 5) Таблица для связи пользователей со стримерами
db.exec(`
CREATE TABLE IF NOT EXISTS user_streamers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_twitch_id TEXT NOT NULL,
  streamer_twitch_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
  FOREIGN KEY(user_twitch_id) REFERENCES users(twitch_user_id) ON DELETE CASCADE,
  FOREIGN KEY(streamer_twitch_id) REFERENCES users(twitch_user_id) ON DELETE CASCADE,
  UNIQUE(user_twitch_id, streamer_twitch_id)
);
`);

// 6) Таблица для токенов DonationAlerts стримеров
db.exec(`
CREATE TABLE IF NOT EXISTS streamers (
  streamer_twitch_id TEXT PRIMARY KEY,
  twitch_login TEXT,
  da_user_id TEXT,
  da_access_token TEXT,
  da_refresh_token TEXT,
  da_expires_at INTEGER,
  status TEXT DEFAULT 'active',
  created_at INTEGER DEFAULT (strftime('%s','now')),
  updated_at INTEGER DEFAULT (strftime('%s','now'))
);
`);

// 7) Индекс для быстрого поиска по da_user_id
db.exec(`CREATE INDEX IF NOT EXISTS idx_streamers_da_user_id ON streamers(da_user_id);`);

// 8) Таблица идемпотентности для донатов
db.exec(`
CREATE TABLE IF NOT EXISTS donations_processed (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_twitch_id TEXT NOT NULL,
  donation_id TEXT NOT NULL,
  created_at INTEGER DEFAULT (strftime('%s','now')),
  UNIQUE(streamer_twitch_id, donation_id)
);
`);

// 9) Индекс для быстрого поиска обработанных донатов
db.exec(`CREATE INDEX IF NOT EXISTS idx_donations_processed_lookup ON donations_processed(streamer_twitch_id, donation_id);`);

// 6) Инициализация заблокированных скинов
(function initializeLockedSkins() {
  try {
    // Получаем все доступные скины из файловой системы
    const allParts = getAvailableAvatarParts();
    const allSkins = [];
    
    Object.keys(allParts).forEach(skinType => {
      allParts[skinType].forEach(part => {
        allSkins.push({
          skin_type: skinType,
          skin_id: part.id,
          price: getDefaultPriceForSkin(skinType, part.id)
        });
      });
    });
    
    // Проверяем каждый скин и добавляем его в заблокированные, если его там нет
    const insertStmt = db.prepare('INSERT OR IGNORE INTO locked_skins (skin_type, skin_id, price) VALUES (?, ?, ?)');
    let addedCount = 0;
    
    allSkins.forEach(skin => {
      const existing = db.prepare('SELECT id FROM locked_skins WHERE skin_type = ? AND skin_id = ?').get(skin.skin_type, skin.skin_id);
      if (!existing && skin.price > 0) {
        insertStmt.run(skin.skin_type, skin.skin_id, skin.price);
        addedCount++;
      }
    });
    
    if (addedCount > 0) {
      console.log(`[db] Added ${addedCount} new locked skins automatically`);
    }
  } catch (error) {
    console.error('[db] Error initializing locked skins:', error);
  }
})();

// Функция для определения цены по умолчанию для скина
function getDefaultPriceForSkin(skinType, skinId) {
  const match = typeof skinId === 'string' ? skinId.match(/(\d+)$/) : null;
  const skinNumber = match ? parseInt(match[1], 10) : null;

  if (skinNumber === 1) {
    return 0;
  }

  return 10;
}

// Функция normalizeSkinPrices удалена, чтобы не перезаписывать пользовательские цены при запуске сервера
// Цены теперь сохраняются в БД и не сбрасываются автоматически

// 7) Очистка старых подарков для корректной работы новой системы
(function clearOldGifts() {
  try {
    // Удаляем все старые подарки с неправильными типами
    const deletedRows = db.prepare(`
      DELETE FROM user_gifts 
      WHERE gift_type IN ('gift_common', 'gift_uncommon', 'gift_rare')
    `).run();
    
    if (deletedRows.changes > 0) {
      console.log(`[db] Cleared ${deletedRows.changes} old gift records with incorrect types`);
    }
  } catch (error) {
    console.error('[db] Error clearing old gifts:', error);
  }
})();

// 7) Подготовленный UPSERT (работает и для новой, и для мигрированной схемы)
const upsertStmt = db.prepare(`
INSERT INTO users (
  twitch_user_id, display_name, login, profile_image_url,
  access_token, refresh_token, scope, expires_at, updated_at, coins
) VALUES (
  @twitch_user_id, @display_name, @login, @profile_image_url,
  @access_token, @refresh_token, @scope, @expires_at, @updated_at, @coins
)
ON CONFLICT(twitch_user_id) DO UPDATE SET
  display_name=excluded.display_name,
  login=excluded.login,
  profile_image_url=excluded.profile_image_url,
  access_token=excluded.access_token,
  refresh_token=excluded.refresh_token,
  scope=excluded.scope,
  expires_at=excluded.expires_at,
  updated_at=excluded.updated_at,
  coins=excluded.coins
`);

function saveOrUpdateUser(user) {
  const now = Math.floor(Date.now() / 1000);
  upsertStmt.run({
    twitch_user_id: user.twitch_user_id,
    display_name: user.display_name || null,
    login: user.login || null,
    profile_image_url: user.profile_image_url || null,
    access_token: user.access_token,
    refresh_token: user.refresh_token || null,
    scope: Array.isArray(user.scope) ? user.scope.join(' ') : (user.scope || null),
    expires_at: user.expires_at || null,
    updated_at: now,
    coins: user.coins || 0
  });
  
  // Update DonationAlerts cache if available
  try {
    const { updateUserInCache } = require('./lib/donationalerts');
    updateUserInCache(user);
  } catch (error) {
    // Ignore if DonationAlerts module is not available
  }
}

function getUserByTwitchId(twitchUserId) {
  return db.prepare('SELECT * FROM users WHERE twitch_user_id = ?').get(twitchUserId);
}

function getUserByLogin(login) {
  return db.prepare('SELECT * FROM users WHERE login = ?').get(login);
}

function getAllUsers() {
  return db.prepare('SELECT * FROM users').all();
}

// DonationAlerts connection functions
function updateUserDAConnection(twitchUserId, daUsername) {
  const stmt = db.prepare('UPDATE users SET da_username = ?, updated_at = ? WHERE twitch_user_id = ?');
  const now = Math.floor(Date.now() / 1000);
  return stmt.run(daUsername, now, twitchUserId);
}

function getUserDAConnection(twitchUserId) {
  const user = db.prepare('SELECT da_username FROM users WHERE twitch_user_id = ?').get(twitchUserId);
  return user ? user.da_username : null;
}

function getUsersWithDAConnection() {
  return db.prepare('SELECT * FROM users WHERE da_username IS NOT NULL').all();
}

// Функции для работы с токенами DonationAlerts стримеров
function upsertStreamerDA(creds) {
  const now = Math.floor(Date.now() / 1000);
  const stmt = db.prepare(`
    INSERT INTO streamers (
      streamer_twitch_id, twitch_login, da_user_id, da_access_token, 
      da_refresh_token, da_expires_at, status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(streamer_twitch_id) DO UPDATE SET
      twitch_login = excluded.twitch_login,
      da_user_id = excluded.da_user_id,
      da_access_token = excluded.da_access_token,
      da_refresh_token = excluded.da_refresh_token,
      da_expires_at = excluded.da_expires_at,
      status = excluded.status,
      updated_at = excluded.updated_at
  `);
  
  return stmt.run(
    creds.streamer_twitch_id,
    creds.twitch_login || null,
    creds.da_user_id,
    creds.da_access_token,
    creds.da_refresh_token,
    creds.da_expires_at,
    creds.status || 'active',
    now
  );
}

function getStreamerDA(streamerTwitchId) {
  return db.prepare('SELECT * FROM streamers WHERE streamer_twitch_id = ?').get(streamerTwitchId);
}

function getAllStreamers() {
  return db.prepare('SELECT * FROM streamers WHERE status = ?').all('active');
}

// Функции для идемпотентности донатов
function markDonationProcessed(streamerTwitchId, donationId) {
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO donations_processed (streamer_twitch_id, donation_id)
    VALUES (?, ?)
  `);
  return stmt.run(streamerTwitchId, donationId);
}

function isDonationProcessed(streamerTwitchId, donationId) {
  const result = db.prepare(`
    SELECT 1 FROM donations_processed 
    WHERE streamer_twitch_id = ? AND donation_id = ?
  `).get(streamerTwitchId, donationId);
  return !!result;
}

// Функции для работы с DA пользователей
function setUserDA(userTwitchId, { da_user_id, da_username }) {
  const now = Math.floor(Date.now() / 1000);
  const stmt = db.prepare(`
    UPDATE users SET da_user_id = ?, da_username = ?, updated_at = ?
    WHERE twitch_user_id = ?
  `);
  return stmt.run(da_user_id, da_username, now, userTwitchId);
}

function findUserByDAUserId(da_user_id) {
  return db.prepare('SELECT * FROM users WHERE da_user_id = ?').get(da_user_id);
}

function findUserByNormalizedLogin(login) {
  if (!login || typeof login !== 'string') return null;
  
  try {
    // Нормализация логина с дополнительной валидацией
    const normalized = login.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[_\-]+/g, '_');
    if (!normalized || normalized.length === 0) return null;
    
    // Поиск по нормализованному логину
    const user = db.prepare('SELECT * FROM users WHERE login = ?').get(normalized);
    if (user) return user;
    
    // Fallback - поиск по display_name
    return db.prepare('SELECT * FROM users WHERE display_name = ?').get(normalized);
  } catch (error) {
    console.error(`[DB] Error finding user by normalized login "${login}":`, error.message);
    return null;
  }
}

// Функции для работы с настройками тайминга аватаров
function setAvatarTimeoutSeconds(twitchUserId, seconds) {
  const stmt = db.prepare('UPDATE users SET avatar_timeout_seconds = ?, updated_at = ? WHERE twitch_user_id = ?');
  const now = Math.floor(Date.now() / 1000);
  return stmt.run(seconds, now, twitchUserId);
}

function getAvatarTimeoutSeconds(twitchUserId) {
  const user = db.prepare('SELECT avatar_timeout_seconds FROM users WHERE twitch_user_id = ?').get(twitchUserId);
  return user ? user.avatar_timeout_seconds : 300; // Default 5 minutes
}

// Функции для работы с монетами
function getUserCoins(twitchUserId) {
  const user = db.prepare('SELECT coins FROM users WHERE twitch_user_id = ?').get(twitchUserId);
  return user ? user.coins : 0;
}

function updateUserCoins(twitchUserId, coins) {
  const stmt = db.prepare('UPDATE users SET coins = ?, updated_at = ? WHERE twitch_user_id = ?');
  const now = Math.floor(Date.now() / 1000);
  return stmt.run(coins, now, twitchUserId);
}

function addUserCoins(twitchUserId, amount) {
  const currentCoins = getUserCoins(twitchUserId);
  const newCoins = Math.max(0, currentCoins + amount);
  updateUserCoins(twitchUserId, newCoins);
  return newCoins;
}

// Функции для работы с заблокированными скинами
function getLockedSkins() {
  return db.prepare('SELECT * FROM locked_skins WHERE is_locked = 1').all();
}

function getUserPurchasedSkins(twitchUserId) {
  return db.prepare('SELECT skin_type, skin_id FROM user_purchased_skins WHERE twitch_user_id = ?').all(twitchUserId);
}

function isSkinPurchased(twitchUserId, skinType, skinId) {
  const purchased = db.prepare('SELECT 1 FROM user_purchased_skins WHERE twitch_user_id = ? AND skin_type = ? AND skin_id = ?').get(twitchUserId, skinType, skinId);
  return !!purchased;
}

function purchaseSkin(twitchUserId, skinType, skinId, price) {
  const currentCoins = getUserCoins(twitchUserId);
  
  if (currentCoins < price) {
    return { success: false, error: 'Недостаточно монет' };
  }
  
  try {
    // Начинаем транзакцию
    db.exec('BEGIN TRANSACTION');
    
    // Списываем монеты
    const newCoins = currentCoins - price;
    updateUserCoins(twitchUserId, newCoins);
    
    // Добавляем скин в купленные
    const insertStmt = db.prepare('INSERT INTO user_purchased_skins (twitch_user_id, skin_type, skin_id) VALUES (?, ?, ?)');
    insertStmt.run(twitchUserId, skinType, skinId);
    
    // Завершаем транзакцию
    db.exec('COMMIT');
    
    return { success: true, newCoins };
  } catch (error) {
    db.exec('ROLLBACK');
    console.error('Error purchasing skin:', error);
    return { success: false, error: 'Ошибка при покупке скина' };
  }
}

// Админ: выдать доступ к скину пользователю (без списания монет)
function grantSkinToUser(twitchUserId, skinType, skinId) {
  try {
    const stmt = db.prepare('INSERT OR IGNORE INTO user_purchased_skins (twitch_user_id, skin_type, skin_id) VALUES (?, ?, ?)');
    stmt.run(twitchUserId, skinType, skinId);
    return { success: true };
  } catch (error) {
    console.error('Error granting skin to user:', error);
    return { success: false, error: 'Failed to grant skin' };
  }
}

// Админ: отозвать доступ к скину у пользователя
function revokeSkinFromUser(twitchUserId, skinType, skinId) {
  try {
    const stmt = db.prepare('DELETE FROM user_purchased_skins WHERE twitch_user_id = ? AND skin_type = ? AND skin_id = ?');
    stmt.run(twitchUserId, skinType, skinId);
    return { success: true };
  } catch (error) {
    console.error('Error revoking skin from user:', error);
    return { success: false, error: 'Failed to revoke skin' };
  }
}

// Админ: выдать доступ к нескольким скинам сразу (набор частей)
function grantSkinsToUser(twitchUserId, items) {
  try {
    db.exec('BEGIN TRANSACTION');
    const stmt = db.prepare('INSERT OR IGNORE INTO user_purchased_skins (twitch_user_id, skin_type, skin_id) VALUES (?, ?, ?)');
    const unique = Array.from(new Map(items.map(i => [i.skinType + '_' + i.skinId, i])).values());
    unique.forEach(i => stmt.run(twitchUserId, i.skinType, i.skinId));
    db.exec('COMMIT');
    return { success: true, count: unique.length };
  } catch (error) {
    db.exec('ROLLBACK');
    console.error('Error granting skins to user:', error);
    return { success: false, error: 'Failed to grant skins' };
  }
}

// Админ: отозвать доступ к нескольким скинам сразу (набор частей)
function revokeSkinsFromUser(twitchUserId, items) {
  try {
    db.exec('BEGIN TRANSACTION');
    const stmt = db.prepare('DELETE FROM user_purchased_skins WHERE twitch_user_id = ? AND skin_type = ? AND skin_id = ?');
    const unique = Array.from(new Map(items.map(i => [i.skinType + '_' + i.skinId, i])).values());
    unique.forEach(i => stmt.run(twitchUserId, i.skinType, i.skinId));
    db.exec('COMMIT');
    return { success: true, count: unique.length };
  } catch (error) {
    db.exec('ROLLBACK');
    console.error('Error revoking skins from user:', error);
    return { success: false, error: 'Failed to revoke skins' };
  }
}

function purchaseSkinsBundle(twitchUserId, items, discountPercent = 0) {
  try {
    const uniqueItems = Array.from(new Map(items.map(i => [`${i.skinType}_${i.skinId}`, i])).values());
    const purchasable = uniqueItems.filter(i => {
      const price = getSkinPrice(i.skinType, i.skinId);
      if (!price || price <= 0) return false;
      return !isSkinPurchased(twitchUserId, i.skinType, i.skinId);
    });

    const discountMultiplier = discountPercent > 0 ? Math.max(0, (100 - discountPercent) / 100) : 1;
    const totalPrice = purchasable.reduce((sum, i) => {
      const basePrice = getSkinPrice(i.skinType, i.skinId) || 0;
      const finalPrice = discountPercent > 0 ? Math.ceil(basePrice * discountMultiplier) : basePrice;
      return sum + finalPrice;
    }, 0);
    const currentCoins = getUserCoins(twitchUserId);

    if (purchasable.length === 0 || totalPrice === 0) {
      return { success: false, error: 'Нет частей для покупки' };
    }

    if (currentCoins < totalPrice) {
      return { success: false, error: 'Недостаточно монет' };
    }

    db.exec('BEGIN TRANSACTION');
    const newCoins = currentCoins - totalPrice;
    updateUserCoins(twitchUserId, newCoins);

    const insertStmt = db.prepare('INSERT INTO user_purchased_skins (twitch_user_id, skin_type, skin_id) VALUES (?, ?, ?)');
    purchasable.forEach(i => {
      insertStmt.run(twitchUserId, i.skinType, i.skinId);
    });

    db.exec('COMMIT');
    return { success: true, newCoins, purchasedCount: purchasable.length, totalPrice };
  } catch (error) {
    db.exec('ROLLBACK');
    console.error('Error purchasing skins bundle:', error);
    return { success: false, error: 'Ошибка при покупке набора' };
  }
}

function normalizePromoCode(code) {
  return (code || '').trim().toUpperCase();
}

function createPromoCode({ code, description, skinType, skinId, createdBy, discountPercent = 10 }) {
  const normalizedCode = normalizePromoCode(code);
  if (!normalizedCode) {
    return { success: false, error: 'Некорректный промокод' };
  }

  try {
    const now = Date.now();
    db.prepare(`
      INSERT INTO promo_codes (code, description, discount_percent, skin_type, skin_id, created_by, usage_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      normalizedCode,
      description || null,
      discountPercent,
      skinType,
      skinId,
      createdBy || null,
      now,
      now
    );

    return { success: true, code: normalizedCode };
  } catch (error) {
    console.error('Error creating promo code:', error);
    if (error && error.message && error.message.includes('UNIQUE')) {
      return { success: false, error: 'Промокод уже существует' };
    }
    return { success: false, error: 'Не удалось создать промокод' };
  }
}

function getPromoCodes() {
  try {
    return db.prepare(`
      SELECT pc.code, pc.description, pc.discount_percent, pc.skin_type, pc.skin_id, pc.created_by, pc.created_at, pc.updated_at, pc.usage_count,
        (SELECT COUNT(*) FROM users WHERE promo_code = pc.code) AS assigned_users
      FROM promo_codes pc
      ORDER BY pc.created_at DESC
    `).all();
  } catch (error) {
    console.error('Error getting promo codes:', error);
    return [];
  }
}

function getPromoCode(code) {
  const normalizedCode = normalizePromoCode(code);
  if (!normalizedCode) return null;
  try {
    return db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(normalizedCode);
  } catch (error) {
    console.error('Error getting promo code:', error);
    return null;
  }
}

function assignPromoCodeToUser(twitchUserId, code) {
  const normalizedCode = normalizePromoCode(code);
  if (!normalizedCode) {
    return { success: false, error: 'Некорректный промокод' };
  }

  try {
    const promo = getPromoCode(normalizedCode);
    if (!promo) {
      return { success: false, error: 'Промокод не найден' };
    }

    const user = db.prepare('SELECT promo_code FROM users WHERE twitch_user_id = ?').get(twitchUserId);
    if (!user) {
      return { success: false, error: 'Пользователь не найден' };
    }
    if (user.promo_code) {
      return { success: false, error: 'Промокод уже активирован' };
    }

    const now = Math.floor(Date.now() / 1000);
    const stmt = db.prepare(`
      UPDATE users
      SET promo_code = ?, promo_assigned_at = ?, updated_at = ?
      WHERE twitch_user_id = ? AND (promo_code IS NULL OR promo_code = '')
    `);
    const result = stmt.run(normalizedCode, now, now, twitchUserId);

    if (!result.changes) {
      return { success: false, error: 'Промокод уже активирован' };
    }

    return { success: true };
  } catch (error) {
    console.error('Error assigning promo code to user:', error);
    return { success: false, error: 'Не удалось применить промокод' };
  }
}

function getUserPromo(twitchUserId) {
  try {
    const promo = db.prepare(`
      SELECT u.promo_code, u.promo_assigned_at, pc.description, pc.skin_type, pc.skin_id, pc.discount_percent
      FROM users u
      LEFT JOIN promo_codes pc ON pc.code = u.promo_code
      WHERE u.twitch_user_id = ?
    `).get(twitchUserId);

    if (!promo || !promo.promo_code) {
      return null;
    }

    return {
      code: promo.promo_code,
      assignedAt: promo.promo_assigned_at,
      description: promo.description,
      skinType: promo.skin_type,
      skinId: promo.skin_id,
      discountPercent: promo.discount_percent || 0
    };
  } catch (error) {
    console.error('Error getting user promo:', error);
    return null;
  }
}

function incrementPromoUsage(code) {
  const normalizedCode = normalizePromoCode(code);
  if (!normalizedCode) {
    return { success: false, error: 'Некорректный промокод' };
  }

  try {
    db.prepare(`
      UPDATE promo_codes
      SET usage_count = usage_count + 1, updated_at = ?
      WHERE code = ?
    `).run(Date.now(), normalizedCode);
    return { success: true };
  } catch (error) {
    console.error('Error incrementing promo usage:', error);
    return { success: false, error: 'Не удалось обновить статистику' };
  }
}

function addPromoCoins(code, amount) {
  const normalizedCode = normalizePromoCode(code);
  if (!normalizedCode || !amount || amount <= 0) {
    return { success: false, error: 'Некорректные данные для учета монет' };
  }

  try {
    db.prepare(`
      UPDATE promo_codes
      SET coins_purchased_total = coins_purchased_total + ?,
          updated_at = ?
      WHERE code = ?
    `).run(amount, Date.now(), normalizedCode);
    return { success: true };
  } catch (error) {
    console.error('Error updating promo coins:', error);
    return { success: false, error: 'Не удалось обновить статистику монет' };
  }
}

function deletePromoCode(code) {
  const normalizedCode = normalizePromoCode(code);
  if (!normalizedCode) {
    return { success: false, error: 'Некорректный промокод' };
  }

  try {
    db.exec('BEGIN');
    const now = Math.floor(Date.now() / 1000);
    const cleared = db.prepare(`
      UPDATE users
      SET promo_code = NULL,
          promo_assigned_at = NULL,
          updated_at = ?
      WHERE promo_code = ?
    `).run(now, normalizedCode);

    const deleted = db.prepare(`
      DELETE FROM promo_codes
      WHERE code = ?
    `).run(normalizedCode);

    if (!deleted.changes) {
      db.exec('ROLLBACK');
      return { success: false, error: 'Промокод не найден' };
    }

    db.exec('COMMIT');
    return {
      success: true,
      clearedUsers: cleared.changes || 0
    };
  } catch (error) {
    db.exec('ROLLBACK');
    console.error('Error deleting promo code:', error);
    return { success: false, error: 'Не удалось удалить промокод' };
  }
}

function getSkinPrice(skinType, skinId) {
  const skin = db.prepare('SELECT price FROM locked_skins WHERE skin_type = ? AND skin_id = ?').get(skinType, skinId);
  return skin ? skin.price : 0;
}

// Функции для управления ценами скинов
function getAllSkinsWithPrices() {
  // Получаем все доступные части аватара
  const allParts = getAvailableAvatarParts();
  const lockedSkins = getLockedSkins();
  
  // Создаем мапу заблокированных скинов для быстрого поиска
  const lockedMap = new Map();
  lockedSkins.forEach(skin => {
    lockedMap.set(`${skin.skin_type}_${skin.skin_id}`, skin);
  });
  
  // Объединяем все части с информацией о ценах
  const result = [];
  Object.keys(allParts).forEach(skinType => {
    allParts[skinType].forEach(part => {
      const key = `${skinType}_${part.id}`;
      const lockedInfo = lockedMap.get(key);
      
      result.push({
        skinType,
        skinId: part.id,
        name: part.name,
        path: part.path,
        price: lockedInfo ? lockedInfo.price : 0,
        isLocked: !!lockedInfo,
        isLockedValue: lockedInfo ? lockedInfo.is_locked : false
      });
    });
  });
  
  return result;
}

function updateSkinPrice(skinType, skinId, price, isLocked = true) {
  try {
    // Проверяем, существует ли запись
    const existing = db.prepare('SELECT id, price, is_locked FROM locked_skins WHERE skin_type = ? AND skin_id = ?').get(skinType, skinId);
    
    if (existing) {
      // Обновляем существующую запись - сохраняем пользовательские цены
      const stmt = db.prepare('UPDATE locked_skins SET price = ?, is_locked = ? WHERE skin_type = ? AND skin_id = ?');
      const result = stmt.run(price, isLocked ? 1 : 0, skinType, skinId);
      console.log(`[db] Updated skin price: ${skinType}/${skinId} -> price=${price}, isLocked=${isLocked}`);
      return { success: true };
    } else {
      // Создаем новую запись
      const stmt = db.prepare('INSERT INTO locked_skins (skin_type, skin_id, price, is_locked) VALUES (?, ?, ?, ?)');
      stmt.run(skinType, skinId, price, isLocked ? 1 : 0);
      console.log(`[db] Created new skin: ${skinType}/${skinId} -> price=${price}, isLocked=${isLocked}`);
      return { success: true };
    }
  } catch (error) {
    console.error('[db] Error updating skin price:', error);
    return { success: false, error: 'Failed to update skin price' };
  }
}

function bulkUpdateSkinPrices(skins) {
  let updated = 0;
  const errors = [];
  
  try {
    db.exec('BEGIN TRANSACTION');
    
    skins.forEach(skin => {
      try {
        const result = updateSkinPrice(skin.skinType, skin.skinId, skin.price, skin.isLocked);
        if (result.success) {
          updated++;
        } else {
          errors.push(`${skin.skinType}_${skin.skinId}: ${result.error}`);
        }
      } catch (error) {
        errors.push(`${skin.skinType}_${skin.skinId}: ${error.message}`);
      }
    });
    
    db.exec('COMMIT');
    
    return { updated, errors };
  } catch (error) {
    db.exec('ROLLBACK');
    console.error('Error in bulk update:', error);
    return { updated: 0, errors: [error.message] };
  }
}

// Функция для принудительного обновления всех скинов из файловой системы
function refreshSkinsFromFilesystem() {
  try {
    // Получаем все доступные скины из файловой системы
    const allParts = getAvailableAvatarParts();
    const allSkins = [];
    
    Object.keys(allParts).forEach(skinType => {
      allParts[skinType].forEach(part => {
        allSkins.push({
          skin_type: skinType,
          skin_id: part.id,
          price: getDefaultPriceForSkin(skinType, part.id)
        });
      });
    });
    
    // Проверяем каждый скин и добавляем его в заблокированные, если его там нет
    const insertStmt = db.prepare('INSERT OR IGNORE INTO locked_skins (skin_type, skin_id, price) VALUES (?, ?, ?)');
    let addedCount = 0;
    
    allSkins.forEach(skin => {
      const existing = db.prepare('SELECT id FROM locked_skins WHERE skin_type = ? AND skin_id = ?').get(skin.skin_type, skin.skin_id);
      if (!existing && skin.price > 0) {
        insertStmt.run(skin.skin_type, skin.skin_id, skin.price);
        addedCount++;
      }
    });
    
    console.log(`[db] Refreshed skins from filesystem: ${addedCount} new skins added`);
    return { success: true, addedCount, totalSkins: allSkins.length };
  } catch (error) {
    console.error('[db] Error refreshing skins from filesystem:', error);
    return { success: false, error: error.message };
  }
}

// Аватар функции
const upsertAvatarStmt = db.prepare(`
INSERT INTO user_avatars (twitch_user_id, body_skin, face_skin, clothes_type, others_type, updated_at)
VALUES (@twitch_user_id, @body_skin, @face_skin, @clothes_type, @others_type, @updated_at)
ON CONFLICT(twitch_user_id) DO UPDATE SET
  body_skin=excluded.body_skin,
  face_skin=excluded.face_skin,
  clothes_type=excluded.clothes_type,
  others_type=excluded.others_type,
  updated_at=excluded.updated_at
`);

function saveOrUpdateAvatar(twitchUserId, avatarData) {
  const now = Math.floor(Date.now() / 1000);
  upsertAvatarStmt.run({
    twitch_user_id: twitchUserId,
    body_skin: avatarData.body_skin || 'body_skin_1',
    face_skin: avatarData.face_skin || 'face_skin_1',
    clothes_type: avatarData.clothes_type || 'clothes_type_1',
    others_type: avatarData.others_type || 'others',
    updated_at: now
  });
}

function getAvatarByTwitchId(twitchUserId) {
  return db.prepare('SELECT * FROM user_avatars WHERE twitch_user_id = ?').get(twitchUserId);
}

// Gift statistics functions
function addGiftToUser(twitchUserId, giftType, giftId) {
  const now = Math.floor(Date.now() / 1000);
  
  // Check if gift record exists
  const existingGift = db.prepare(`
    SELECT * FROM user_gifts 
    WHERE twitch_user_id = ? AND gift_type = ? AND gift_id = ?
  `).get(twitchUserId, giftType, giftId);
  
  if (existingGift) {
    // Update existing gift count
    db.prepare(`
      UPDATE user_gifts 
      SET count = count + 1, updated_at = ?
      WHERE twitch_user_id = ? AND gift_type = ? AND gift_id = ?
    `).run(now, twitchUserId, giftType, giftId);
  } else {
    // Insert new gift record
    db.prepare(`
      INSERT INTO user_gifts (twitch_user_id, gift_type, gift_id, count, created_at, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
    `).run(twitchUserId, giftType, giftId, now, now);
  }
}

function getUserGifts(twitchUserId) {
  return db.prepare(`
    SELECT gift_type, gift_id, count, created_at, updated_at
    FROM user_gifts 
    WHERE twitch_user_id = ?
    ORDER BY updated_at DESC
  `).all(twitchUserId);
}

function getUserGiftStats(twitchUserId) {
  const stats = db.prepare(`
    SELECT 
      gift_type,
      COUNT(*) as unique_gifts,
      SUM(count) as total_gifts
    FROM user_gifts 
    WHERE twitch_user_id = ?
    GROUP BY gift_type
  `).all(twitchUserId);
  
  return stats;
}

function getRandomGift() {
  const giftTypes = Object.values(GIFT_TYPES);
  const randomType = giftTypes[Math.floor(Math.random() * giftTypes.length)];
  const availableIds = GIFT_IDS[randomType];
  const randomId = availableIds[Math.floor(Math.random() * availableIds.length)];
  
  return {
    type: randomType,
    id: randomId,
    path: `/parts/gift_${randomType}/gift_${randomType}_${randomId}.png`
  };
}

// Avatar customization functions
function getAvailableAvatarParts() {
  const partsDir = path.join(__dirname, 'parts');
  const layers = ['body', 'face', 'clothes', 'others'];
  const availableParts = {};

  layers.forEach(layer => {
    const layerDir = path.join(partsDir, layer);
    if (fs.existsSync(layerDir)) {
      const files = fs.readdirSync(layerDir)
        .filter(file => file.toLowerCase().endsWith('.png'))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
        .map(file => {
          const { name } = path.parse(file);
          return {
            id: name,
            name: name.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
            path: `/parts/${layer}/${file}`
          };
        });
      availableParts[layer] = files;
    } else {
      availableParts[layer] = [];
    }
  });

  return availableParts;
}

// Проверка наличия файла слоя для конкретного скина
function checkPartExists(layer, partId) {
  if (!layer || !partId) {
    return false;
  }
  
  const partsDir = path.join(__dirname, 'parts');
  const layerDir = path.join(partsDir, layer);
  const filePath = path.join(layerDir, `${partId}.png`);
  
  return fs.existsSync(filePath);
}

function getAvailableGifts() {
  const partsDir = path.join(__dirname, 'parts');
  const giftTypes = ['gift_common', 'gift_uncommon', 'gift_rare'];
  const availableGifts = {};

  giftTypes.forEach(giftType => {
    const giftDir = path.join(partsDir, giftType);
    if (fs.existsSync(giftDir)) {
      const files = fs.readdirSync(giftDir)
        .filter(file => file.toLowerCase().endsWith('.png'))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
        .map(file => {
          const { name } = path.parse(file);
          const rarity = giftType.replace('gift_', '');
          return {
            id: name,
            name: name.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
            path: `/parts/${giftType}/${file}`,
            rarity: rarity
          };
        });
      availableGifts[giftType] = files;
    } else {
      availableGifts[giftType] = [];
    }
  });

  return availableGifts;
}

function updateAvatarPart(twitchUserId, partType, partId) {
  const now = Math.floor(Date.now() / 1000);
  
  // Check if avatar exists
  const existingAvatar = getAvatarByTwitchId(twitchUserId);
  if (!existingAvatar) {
    return false;
  }

  // Map part types to database fields
  const fieldMap = {
    'body': 'body_skin',
    'face': 'face_skin', 
    'clothes': 'clothes_type',
    'others': 'others_type'
  };
  
  const updateField = fieldMap[partType];
  if (!updateField) {
    return false;
  }
  
  db.prepare(`
    UPDATE user_avatars 
    SET ${updateField} = ?, updated_at = ?
    WHERE twitch_user_id = ?
  `).run(partId, now, twitchUserId);
  
  return true;
}

// User-streamer relationship functions
function addUserToStreamer(userTwitchId, streamerTwitchId) {
  try {
    db.prepare(`
      INSERT OR IGNORE INTO user_streamers (user_twitch_id, streamer_twitch_id)
      VALUES (?, ?)
    `).run(userTwitchId, streamerTwitchId);
    return true;
  } catch (error) {
    console.error('Error adding user to streamer:', error);
    return false;
  }
}

function getStreamerUsers(streamerTwitchId, searchQuery = '') {
  let sql = `
    SELECT DISTINCT 
      u.twitch_user_id,
      u.display_name,
      u.login,
      u.profile_image_url,
      ua.body_skin,
      ua.face_skin,
      ua.clothes_type,
      ua.others_type,
      us.created_at
    FROM user_streamers us
    JOIN users u ON us.user_twitch_id = u.twitch_user_id
    LEFT JOIN user_avatars ua ON u.twitch_user_id = ua.twitch_user_id
    WHERE us.streamer_twitch_id = ?
  `;
  
  const params = [streamerTwitchId];
  
  if (searchQuery.trim()) {
    sql += ` AND (u.display_name LIKE ? OR u.login LIKE ?)`;
    const searchPattern = `%${searchQuery.trim()}%`;
    params.push(searchPattern, searchPattern);
  }
  
  sql += ` ORDER BY us.created_at DESC`;
  
  return db.prepare(sql).all(...params);
}

function getUserAvatarPreview(twitchUserId) {
  return db.prepare(`
    SELECT 
      ua.body_skin,
      ua.face_skin,
      ua.clothes_type,
      ua.others_type,
      u.display_name,
      u.login
    FROM user_avatars ua
    JOIN users u ON ua.twitch_user_id = u.twitch_user_id
    WHERE ua.twitch_user_id = ?
  `).get(twitchUserId);
}

function giveGiftToUser(userTwitchId, giftType, giftId) {
  try {
    const now = Math.floor(Date.now() / 1000);
    
    // Convert gift_common -> common, gift_uncommon -> uncommon, gift_rare -> rare
    const normalizedGiftType = giftType.replace('gift_', '');
    
    // Check if gift record exists
    const existingGift = db.prepare(`
      SELECT * FROM user_gifts 
      WHERE twitch_user_id = ? AND gift_type = ? AND gift_id = ?
    `).get(userTwitchId, normalizedGiftType, giftId);
    
    if (existingGift) {
      // Update existing gift count
      db.prepare(`
        UPDATE user_gifts 
        SET count = count + 1, updated_at = ?
        WHERE twitch_user_id = ? AND gift_type = ? AND gift_id = ?
      `).run(now, userTwitchId, normalizedGiftType, giftId);
    } else {
      // Insert new gift record
      db.prepare(`
        INSERT INTO user_gifts (twitch_user_id, gift_type, gift_id, count, created_at, updated_at)
        VALUES (?, ?, ?, 1, ?, ?)
      `).run(userTwitchId, normalizedGiftType, giftId, now, now);
    }
    
    return true;
  } catch (error) {
    console.error('Error giving gift to user:', error);
    return false;
  }
}

// Функции для работы с настройками игр
function setGameSettings(streamerId, settings) {
  try {
    const now = Date.now();
    
    // Проверяем, существует ли запись для этого стримера
    const existing = db.prepare(`
      SELECT streamer_id FROM streamer_game_settings WHERE streamer_id = ?
    `).get(streamerId);
    
    if (existing) {
      // Обновляем существующую запись
      db.prepare(`
        UPDATE streamer_game_settings 
        SET min_participants = ?, max_participants = ?, registration_time = ?, max_avatars = ?, updated_at = ?
        WHERE streamer_id = ?
      `).run(
        settings.minParticipants,
        settings.maxParticipants,
        settings.registrationTime,
        settings.maxAvatars !== undefined ? settings.maxAvatars : 20,
        now,
        streamerId
      );
    } else {
      // Создаем новую запись
      db.prepare(`
        INSERT INTO streamer_game_settings 
        (streamer_id, min_participants, max_participants, registration_time, max_avatars, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        streamerId,
        settings.minParticipants,
        settings.maxParticipants,
        settings.registrationTime,
        settings.maxAvatars !== undefined ? settings.maxAvatars : 20,
        now,
        now
      );
    }
    
    return true;
  } catch (error) {
    console.error('Error setting game settings:', error);
    return false;
  }
}

function getGameSettings(streamerId) {
  try {
    const settings = db.prepare(`
      SELECT min_participants, max_participants, registration_time, max_avatars 
      FROM streamer_game_settings 
      WHERE streamer_id = ?
    `).get(streamerId);
    
    if (settings) {
      return {
        minParticipants: settings.min_participants,
        maxParticipants: settings.max_participants,
        registrationTime: settings.registration_time,
        maxAvatars: settings.max_avatars || 20
      };
    } else {
      // Возвращаем значения по умолчанию
      return {
        minParticipants: 1,
        maxParticipants: 10,
        registrationTime: 10,
        maxAvatars: 20
      };
    }
  } catch (error) {
    console.error('Error getting game settings:', error);
    return {
      minParticipants: 1,
      maxParticipants: 10,
      registrationTime: 10,
      maxAvatars: 20
    };
  }
}

// Функции для работы с подарками
function getGiftInfo(giftType, giftId) {
  try {
    console.log(`[DB] getGiftInfo called with: giftType=${giftType}, giftId=${giftId}`);
    
    const gift = db.prepare(`
      SELECT name, description FROM gifts 
      WHERE gift_type = ? AND gift_id = ?
    `).get(giftType, giftId);
    
    console.log(`[DB] Found gift:`, gift);
    
    if (gift) {
      return {
        name: gift.name,
        description: gift.description
      };
    } else {
      // Возвращаем дефолтное название если подарок не найден
      console.log(`[DB] Gift not found, returning default name`);
      return {
        name: `Подарок ${giftType} #${giftId}`,
        description: `Подарок типа ${giftType}`
      };
    }
  } catch (error) {
    console.error('Error getting gift info:', error);
    return {
      name: `Подарок ${giftType} #${giftId}`,
      description: `Подарок типа ${giftType}`
    };
  }
}

function getAllGifts() {
  try {
    const gifts = db.prepare(`
      SELECT id, gift_type, gift_id, name, description 
      FROM gifts 
      ORDER BY gift_type, gift_id
    `).all();
    
    return gifts;
  } catch (error) {
    console.error('Error getting all gifts:', error);
    return [];
  }
}

function updateGiftInfo(giftType, giftId, name, description) {
  try {
    const now = Date.now();
    const giftIdStr = `gift_${giftType}_${giftId}`;
    
    const existing = db.prepare(`SELECT id FROM gifts WHERE id = ?`).get(giftIdStr);
    
    if (existing) {
      // Обновляем существующий подарок
      db.prepare(`
        UPDATE gifts 
        SET name = ?, description = ?, updated_at = ?
        WHERE id = ?
      `).run(name, description, now, giftIdStr);
    } else {
      // Создаем новый подарок
      db.prepare(`
        INSERT INTO gifts (id, gift_type, gift_id, name, description, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(giftIdStr, giftType, giftId, name, description, now, now);
    }
    
    return true;
  } catch (error) {
    console.error('Error updating gift info:', error);
    return false;
  }
}

module.exports = {
  saveOrUpdateUser,
  getUserByTwitchId,
  getUserByLogin,
  getAllUsers,
  saveOrUpdateAvatar,
  getAvatarByTwitchId,
  addGiftToUser,
  getUserGifts,
  getUserGiftStats,
  getRandomGift,
  getAvailableAvatarParts,
  getAvailableGifts,
  checkPartExists,
  updateAvatarPart,
  addUserToStreamer,
  getStreamerUsers,
  getUserAvatarPreview,
  giveGiftToUser,
  getUserCoins,
  updateUserCoins,
  addUserCoins,
  getLockedSkins,
  getUserPurchasedSkins,
  isSkinPurchased,
  purchaseSkin,
  grantSkinToUser,
  revokeSkinFromUser,
  grantSkinsToUser,
  revokeSkinsFromUser,
  purchaseSkinsBundle,
  getSkinPrice,
  getAllSkinsWithPrices,
  updateSkinPrice,
  bulkUpdateSkinPrices,
  getDefaultPriceForSkin,
  refreshSkinsFromFilesystem,
  updateUserDAConnection,
  getUserDAConnection,
  getUsersWithDAConnection,
  upsertStreamerDA,
  getStreamerDA,
  getAllStreamers,
  markDonationProcessed,
  isDonationProcessed,
  setUserDA,
  findUserByDAUserId,
  findUserByNormalizedLogin,
  setAvatarTimeoutSeconds,
  getAvatarTimeoutSeconds,
  setGameSettings,
  getGameSettings,
  createPromoCode,
  getPromoCodes,
  getPromoCode,
  assignPromoCodeToUser,
  getUserPromo,
  incrementPromoUsage,
  addPromoCoins,
  deletePromoCode,
  getGiftInfo,
  getAllGifts,
  updateGiftInfo,
  GIFT_TYPES,
  GIFT_IDS,
  db
};
