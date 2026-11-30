import Database from 'better-sqlite3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const databasePath = path.join(currentDir, 'calories.db');

// Открывает SQLite-базу и создаёт файл calories.db при первом запуске.
const db = new Database(databasePath);
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');

// Создаёт ровно пять таблиц, необходимых для MVP.
db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    kcal_per_100g REAL NOT NULL,
    protein_per_100g REAL DEFAULT 0,
    fat_per_100g REAL DEFAULT 0,
    carbs_per_100g REAL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS dishes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    total_weight_g REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS dish_ingredients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dish_id INTEGER NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    weight_g REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS daily_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    log_date TEXT NOT NULL,
    created_at TEXT NOT NULL,
    item_type TEXT NOT NULL,
    item_name TEXT NOT NULL,
    weight_g REAL NOT NULL,
    kcal REAL NOT NULL,
    raw_message TEXT
  );
`);

const seedProducts = [
  ['яблоко', 52],
  ['овсяные хлопья', 350],
  ['молоко', 50],
  ['куриная грудка', 110],
  ['яйцо', 157],
  ['рис отварной', 116],
  ['масло растительное', 899],
  ['сахар', 398],
  ['творог', 159],
  ['хлеб', 250],
  ['банан', 96],
  ['картофель отварной', 82],
  ['вода', 0]
];

// Добавляет справочные продукты, не перезаписывая данные пользователя.
const insertProduct = db.prepare(`
  INSERT OR IGNORE INTO products (name, kcal_per_100g)
  VALUES (?, ?)
`);
const seedProductsTransaction = db.transaction(() => {
  for (const [name, kcal] of seedProducts) {
    insertProduct.run(name, kcal);
  }
});
seedProductsTransaction();

// Создаёт сид-рецепты один раз; проверка состава защищает от дублей без изменения схемы.
const insertDish = db.prepare(`
  INSERT OR IGNORE INTO dishes (name, total_weight_g)
  VALUES (?, ?)
`);
const findDishId = db.prepare('SELECT id FROM dishes WHERE name = ?');
const countDishIngredients = db.prepare(
  'SELECT COUNT(*) AS count FROM dish_ingredients WHERE dish_id = ?'
);
const findProductId = db.prepare('SELECT id FROM products WHERE name = ?');
const insertDishIngredient = db.prepare(`
  INSERT INTO dish_ingredients (dish_id, product_id, weight_g)
  VALUES (?, ?, ?)
`);

const seedDishes = [
  {
    name: 'овсянка на молоке',
    totalWeight: 250,
    ingredients: [
      ['овсяные хлопья', 60],
      ['молоко', 200],
      ['сахар', 10]
    ]
  },
  {
    name: 'омлет',
    totalWeight: 160,
    ingredients: [
      ['яйцо', 120],
      ['молоко', 50],
      ['масло растительное', 10]
    ]
  }
];

const seedDishesTransaction = db.transaction(() => {
  for (const dish of seedDishes) {
    insertDish.run(dish.name, dish.totalWeight);
    const dishRow = findDishId.get(dish.name);
    if (!dishRow) {
      throw new Error(`Не удалось создать сид-блюдо «${dish.name}»`);
    }

    if (countDishIngredients.get(dishRow.id).count === 0) {
      for (const [productName, weight] of dish.ingredients) {
        const productRow = findProductId.get(productName);
        if (!productRow) {
          throw new Error(`Не найден сид-продукт «${productName}»`);
        }
        insertDishIngredient.run(dishRow.id, productRow.id, weight);
      }
    }
  }
});
seedDishesTransaction();

export default db;
