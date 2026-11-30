import { Router } from 'express';
import db from './db.js';
import { parseMessage } from './parser.js';
import {
  calculateProductNutrition,
  calculateDishTotal,
  calculatePer100g,
  calculateDishPortion,
  nutritionForApi,
  round1
} from './nutrition.js';

const router = Router();

// Возвращает текущую локальную дату сервера без преобразования через UTC.
export function todayLocal() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Проверяет формат даты и существование календарного дня.
function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

// Форматирует ISO-дату для русскоязычных ответов бота.
function displayDate(date) {
  const [year, month, day] = date.split('-');
  return `${day}.${month}.${year}`;
}

// Проверяет имя, вес и калорийность перед записью данных в SQLite.
function validateName(name) {
  return typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 100;
}

// Проверяет положительный вес в пределах ограничений MVP.
function validateWeight(weight) {
  return Number.isFinite(weight) && weight > 0 && weight <= 5000;
}

// Проверяет калорийность продукта на 100 граммов.
function validateKcal(kcal) {
  return Number.isFinite(kcal) && kcal >= 0 && kcal <= 900;
}

// Проверяет неотрицательные значения белков, жиров и углеводов.
function validateMacros(values) {
  return values.every((value) => Number.isFinite(value) && value >= 0 && value <= 1000);
}

// Приводит продукт к безопасному формату для API.
function productForApi(product) {
  return {
    ...product,
    kcal_per_100g: round1(product.kcal_per_100g),
    protein_per_100g: round1(product.protein_per_100g),
    fat_per_100g: round1(product.fat_per_100g),
    carbs_per_100g: round1(product.carbs_per_100g)
  };
}

// Возвращает записи и сумму калорий за одну дату.
function getDay(date) {
  const items = db.prepare(`
    SELECT id, log_date, created_at, item_type, item_name, weight_g, kcal, raw_message
    FROM daily_logs
    WHERE log_date = ?
    ORDER BY created_at ASC, id ASC
  `).all(date).map((item) => ({
    ...item,
    weight_g: round1(item.weight_g),
    kcal: round1(item.kcal)
  }));
  const total = db.prepare('SELECT COALESCE(SUM(kcal), 0) AS total_kcal FROM daily_logs WHERE log_date = ?').get(date);
  return { date, total_kcal: round1(total.total_kcal), items };
}

// Получает строку продукта по точному имени, не обращаясь к внешним источникам.
function findProductExact(name) {
  return db.prepare('SELECT * FROM products WHERE name = ?').get(name.trim().toLowerCase());
}

// Получает строку блюда по точному имени.
function findDishExact(name) {
  return db.prepare('SELECT * FROM dishes WHERE name = ?').get(name.trim().toLowerCase());
}

// Ищет похожие продукты и блюда по подстроке с безопасным LIKE-шаблоном.
function findCandidates(name, kind = 'both') {
  const needle = name.trim().toLowerCase();
  const pattern = `%${needle}%`;
  const candidates = [];
  if (kind === 'both' || kind === 'dishes') {
    const dishes = db.prepare('SELECT id, name FROM dishes WHERE name LIKE ? ORDER BY name').all(pattern);
    candidates.push(...dishes.map((row) => ({ ...row, item_type: 'dish' })));
  }
  if (kind === 'both' || kind === 'products') {
    const products = db.prepare('SELECT id, name FROM products WHERE name LIKE ? ORDER BY name').all(pattern);
    candidates.push(...products.map((row) => ({ ...row, item_type: 'product' })));
  }
  return candidates;
}

// Подбирает продукт по точному имени, затем по однозначному совпадению в подстроке.
function resolveProduct(name) {
  const exact = findProductExact(name);
  if (exact) return { product: exact, candidates: [] };
  const candidates = findCandidates(name, 'products');
  if (candidates.length === 1) {
    return { product: db.prepare('SELECT * FROM products WHERE id = ?').get(candidates[0].id), candidates: [] };
  }
  return { product: null, candidates };
}

// Загружает ингредиенты блюда вместе с пищевой ценностью каждого продукта.
function getDishIngredients(dishId) {
  return db.prepare(`
    SELECT p.id AS product_id, p.name, p.kcal_per_100g,
           p.protein_per_100g, p.fat_per_100g, p.carbs_per_100g,
           di.weight_g
    FROM dish_ingredients di
    JOIN products p ON p.id = di.product_id
    WHERE di.dish_id = ?
    ORDER BY di.id
  `).all(dishId);
}

// Рассчитывает полную и удельную пищевую ценность блюда из сохранённых ингредиентов.
function getDishNutrition(dish) {
  const ingredients = getDishIngredients(dish.id);
  const total = calculateDishTotal(ingredients);
  return { ingredients, total, per100g: calculatePer100g(total, dish.total_weight_g) };
}

// Формирует понятную подсказку, если название еды отсутствует в локальной базе.
function unknownProductReply(name) {
  return `Не нашёл «${name}» в локальной базе. Добавьте его командой:\nдобавь продукт ${name} 100 ккал\nЗатем повторите запись.`;
}

// Форматирует список неоднозначных совпадений, не создавая запись автоматически.
function candidatesReply(candidates) {
  const lines = candidates.map((item) => `• ${item.name} (${item.item_type === 'dish' ? 'блюдо' : 'продукт'})`);
  return `Нашёл несколько совпадений. Уточните название:\n${lines.join('\n')}`;
}

// Записывает факт еды и возвращает запись с пересчитанным итогом дня.
function insertMeal({ date, itemType, itemName, weight, kcal, rawMessage }) {
  const result = db.prepare(`
    INSERT INTO daily_logs (log_date, created_at, item_type, item_name, weight_g, kcal, raw_message)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(date, new Date().toISOString(), itemType, itemName, weight, kcal, rawMessage);
  const item = db.prepare('SELECT * FROM daily_logs WHERE id = ?').get(result.lastInsertRowid);
  return {
    ...item,
    weight_g: round1(item.weight_g),
    kcal: round1(item.kcal)
  };
}

// Проверяет состав блюда, разрешает каждый ингредиент и возвращает расчётную массу.
function resolveIngredients(parsedIngredients) {
  const resolved = [];
  const problems = [];
  for (const ingredient of parsedIngredients) {
    if (!validateWeight(ingredient.weight_g)) {
      problems.push(`Некорректный вес для «${ingredient.name}»`);
      continue;
    }
    const found = resolveProduct(ingredient.name);
    if (!found.product) {
      if (found.candidates.length > 1) {
        problems.push(`Для «${ingredient.name}» есть варианты: ${found.candidates.map((item) => item.name).join(', ')}`);
      } else {
        problems.push(`Неизвестный продукт: «${ingredient.name}»`);
      }
      continue;
    }
    resolved.push({ product: found.product, weight_g: ingredient.weight_g });
  }
  return { resolved, problems };
}

// Добавляет продукт через UPSERT, обновляя данные при совпадении имени.
function upsertProduct(payload) {
  const name = payload.name.trim().toLowerCase();
  const values = [
    payload.kcal_per_100g,
    payload.protein_per_100g ?? 0,
    payload.fat_per_100g ?? 0,
    payload.carbs_per_100g ?? 0
  ];
  if (!validateName(name)) throw new Error('Название продукта должно содержать от 1 до 100 символов.');
  if (!validateKcal(values[0])) throw new Error('Калорийность должна быть в диапазоне от 0 до 900 ккал на 100 г.');
  if (!validateMacros(values.slice(1))) throw new Error('БЖУ должны быть неотрицательными числами.');

  db.prepare(`
    INSERT INTO products (name, kcal_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      kcal_per_100g = excluded.kcal_per_100g,
      protein_per_100g = excluded.protein_per_100g,
      fat_per_100g = excluded.fat_per_100g,
      carbs_per_100g = excluded.carbs_per_100g
  `).run(name, ...values);
  return findProductExact(name);
}

// Создаёт блюдо и его ингредиенты в одной транзакции.
function createDish({ name, ingredients, total_weight_g }) {
  const normalizedName = name.trim().toLowerCase();
  if (!validateName(normalizedName)) throw new Error('Название блюда должно содержать от 1 до 100 символов.');
  if (!ingredients.length) throw new Error('Добавьте хотя бы один ингредиент.');
  const resolved = resolveIngredients(ingredients);
  if (resolved.problems.length) throw new Error(resolved.problems.join('\n'));
  const totalWeight = total_weight_g ?? resolved.resolved.reduce((sum, item) => sum + item.weight_g, 0);
  if (!validateWeight(totalWeight)) throw new Error('Вес готового блюда должен быть больше 0 и не превышать 5000 г.');

  const transaction = db.transaction(() => {
    const inserted = db.prepare('INSERT INTO dishes (name, total_weight_g) VALUES (?, ?)').run(normalizedName, totalWeight);
    const dishId = inserted.lastInsertRowid;
    const insertIngredient = db.prepare(
      'INSERT INTO dish_ingredients (dish_id, product_id, weight_g) VALUES (?, ?, ?)'
    );
    for (const item of resolved.resolved) {
      insertIngredient.run(dishId, item.product.id, item.weight_g);
    }
    return db.prepare('SELECT * FROM dishes WHERE id = ?').get(dishId);
  });
  return transaction();
}

// Возвращает текст справки по командам, которые понимает чат.
function helpReply() {
  return [
    'Привет! Я MEOW — локальный чат-трекер калорий 🐾',
    '',
    'Запись еды:',
    '• съел 200 г яблоко',
    '• 150 г куриная грудка',
    '• съел яблоко (если вес не указан, возьму 100 г)',
    '',
    'Блюдо на один раз:',
    '• съел блюдо: овсяные хлопья 60 г, молоко 200 мл, сахар 10 г',
    '',
    'Справочник:',
    '• добавь продукт творог 159 ккал б 18 ж 2 у 3',
    '• создай блюдо омлет: яйцо 120 г, молоко 50 мл, масло 10 г; вес готового 160 г',
    '• список продуктов / список блюд',
    '• состав омлет',
    '',
    'Итоги и управление:',
    '• сколько за сегодня',
    '• итог за 2026-11-16',
    '• удали запись 12',
    '• помощь'
  ].join('\n');
}

// Обрабатывает команду добавления продукта или блюда из локального справочника.
function handleAddMeal(payload, date, rawMessage) {
  if (!validateWeight(payload.weight_g)) {
    throw new Error('Вес должен быть больше 0 и не превышать 5000 г.');
  }

  const exactDish = findDishExact(payload.name);
  if (exactDish) {
    const nutrition = getDishNutrition(exactDish);
    const portion = calculateDishPortion(nutrition.per100g, payload.weight_g);
    const entry = insertMeal({
      date, itemType: 'dish', itemName: exactDish.name,
      weight: payload.weight_g, kcal: portion.kcal, rawMessage
    });
    const day = getDay(date);
    const defaultWarning = payload.weight_was_defaulted ? ' Вес не указан — принял 100 г.' : '';
    return {
      reply: `${exactDish.name}, ${round1(payload.weight_g)} г → ${round1(portion.kcal).toFixed(1)} ккал.${defaultWarning}\nИтого за ${displayDate(date)}: ${day.total_kcal.toFixed(1)} ккал.`,
      entry
    };
  }

  const exactProduct = findProductExact(payload.name);
  if (exactProduct) {
    const nutrition = calculateProductNutrition(exactProduct, payload.weight_g);
    const entry = insertMeal({
      date, itemType: 'product', itemName: exactProduct.name,
      weight: payload.weight_g, kcal: nutrition.kcal, rawMessage
    });
    const day = getDay(date);
    const defaultWarning = payload.weight_was_defaulted ? ' Вес не указан — принял 100 г.' : '';
    return {
      reply: `${exactProduct.name}, ${round1(payload.weight_g)} г → ${round1(nutrition.kcal).toFixed(1)} ккал.${defaultWarning}\nИтого за ${displayDate(date)}: ${day.total_kcal.toFixed(1)} ккал.`,
      entry
    };
  }

  const candidates = findCandidates(payload.name, 'both');
  if (candidates.length > 1) return { reply: candidatesReply(candidates) };
  if (candidates.length === 1) {
    const candidate = candidates[0];
    const exactPayload = { ...payload, name: candidate.name };
    return handleAddMeal(exactPayload, date, rawMessage);
  }
  return { reply: unknownProductReply(payload.name) };
}

// Обрабатывает временный приём пищи, рассчитанный по нескольким продуктам.
function handleInlineMeal(payload, date, rawMessage) {
  if (payload.errors.length) {
    return { reply: `Не удалось разобрать ингредиенты: ${payload.errors.join('; ')}. Укажите каждый как «название 100 г» или «название 100 мл».` };
  }
  if (!payload.ingredients.length) return { reply: 'Добавьте ингредиенты после двоеточия.' };
  const result = resolveIngredients(payload.ingredients);
  if (result.problems.length) return { reply: `${result.problems.join('\n')}\nПополните справочник командой «добавь продукт название 100 ккал».` };

  const total = calculateDishTotal(result.resolved);
  const weight = result.resolved.reduce((sum, item) => sum + item.weight_g, 0);
  if (!validateWeight(weight)) throw new Error('Суммарный вес приёма пищи должен быть больше 0 и не превышать 5000 г.');
  const itemName = payload.name || `Приём пищи от ${new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
  const entry = insertMeal({ date, itemType: 'inline', itemName, weight, kcal: total.kcal, rawMessage });
  const day = getDay(date);
  const ingredientLines = result.resolved.map((item) => {
    const part = calculateProductNutrition(item.product, item.weight_g);
    return `• ${item.product.name}: ${round1(item.weight_g)} г — ${round1(part.kcal).toFixed(1)} ккал`;
  });
  return {
    reply: `${itemName}:\n${ingredientLines.join('\n')}\nВсего: ${round1(weight)} г → ${round1(total.kcal).toFixed(1)} ккал.\nИтого за ${displayDate(date)}: ${day.total_kcal.toFixed(1)} ккал.`,
    entry
  };
}

// Возвращает список справочных продуктов или блюд.
function handleList(type) {
  if (type === 'products') {
    const products = db.prepare('SELECT name, kcal_per_100g FROM products ORDER BY name').all();
    return { reply: `Продукты (${products.length}):\n${products.map((item) => `• ${item.name} — ${round1(item.kcal_per_100g)} ккал/100 г`).join('\n')}` };
  }
  const dishes = db.prepare('SELECT name, total_weight_g FROM dishes ORDER BY name').all();
  return { reply: `Блюда (${dishes.length}):\n${dishes.map((item) => `• ${item.name} — готовый вес ${round1(item.total_weight_g)} г`).join('\n')}` };
}

// Возвращает рецепт, общую пищевую ценность и калорийность ста граммов блюда.
function handleRecipe(name) {
  const exact = findDishExact(name);
  const candidates = exact ? [] : findCandidates(name, 'dishes');
  if (!exact && candidates.length > 1) return { reply: candidatesReply(candidates) };
  const dish = exact || (candidates.length === 1 ? db.prepare('SELECT * FROM dishes WHERE id = ?').get(candidates[0].id) : null);
  if (!dish) return { reply: `Блюдо «${name}» не найдено. Посмотрите «список блюд» или создайте рецепт командой «создай блюдо ...».` };
  const nutrition = getDishNutrition(dish);
  const lines = nutrition.ingredients.map((item) => `• ${item.name} — ${round1(item.weight_g)} г`);
  return {
    reply: `${dish.name} (готовый вес ${round1(dish.total_weight_g)} г):\n${lines.join('\n')}\nВсего: ${round1(nutrition.total.kcal).toFixed(1)} ккал; на 100 г: ${round1(nutrition.per100g.kcal_per_100g).toFixed(1)} ккал.`
  };
}

// Удаляет запись по идентификатору и сообщает сумму калорий за её дату.
function handleDeleteMeal(id) {
  const existing = db.prepare('SELECT * FROM daily_logs WHERE id = ?').get(id);
  if (!existing) return { reply: `Запись с id ${id} не найдена.` };
  db.prepare('DELETE FROM daily_logs WHERE id = ?').run(id);
  const day = getDay(existing.log_date);
  return {
    reply: `Запись №${id} удалена. Итого за ${displayDate(existing.log_date)}: ${day.total_kcal.toFixed(1)} ккал.`,
    affectedDate: existing.log_date
  };
}

// Возвращает калорийность продукта на 100 граммов и сохраняет запись в справочнике.
router.get('/health', (_req, res) => res.json({ status: 'ok' }));

// Возвращает записи дня; без параметра использует локальную дату сервера.
router.get('/day', (req, res) => {
  const date = req.query.date || todayLocal();
  if (!isValidDate(date)) return res.status(400).json({ error: 'Дата должна быть в формате YYYY-MM-DD и существовать в календаре.' });
  return res.json(getDay(date));
});

// Обрабатывает чат-команды и всегда возвращает актуальную сводку выбранного дня.
router.post('/chat', (req, res) => {
  try {
    const { message, date } = req.body ?? {};
    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Поле message должно содержать непустой текст.' });
    }
    const logDate = date === undefined ? todayLocal() : date;
    if (!isValidDate(logDate)) return res.status(400).json({ error: 'Некорректная дата. Используйте YYYY-MM-DD.' });

    const parsed = parseMessage(message);
    let result = { reply: helpReply() };
    let responseDate = logDate;

    switch (parsed.intent) {
      case 'add_meal':
        result = handleAddMeal(parsed.payload, logDate, message);
        break;
      case 'add_meal_inline':
        result = handleInlineMeal(parsed.payload, logDate, message);
        break;
      case 'add_product': {
        const product = upsertProduct(parsed.payload);
        result = { reply: `Продукт «${product.name}» сохранён: ${round1(product.kcal_per_100g).toFixed(1)} ккал на 100 г.` };
        break;
      }
      case 'add_dish': {
        if (parsed.payload.errors.length) {
          result = { reply: `Не удалось разобрать ингредиенты: ${parsed.payload.errors.join('; ')}.` };
          break;
        }
        const checkedIngredients = resolveIngredients(parsed.payload.ingredients);
        if (checkedIngredients.problems.length) {
          result = { reply: `${checkedIngredients.problems.join('\n')}\nДобавьте недостающий продукт командой «добавь продукт название 100 ккал», затем повторите создание блюда.` };
          break;
        }
        const dish = createDish(parsed.payload);
        const nutrition = getDishNutrition(dish);
        result = { reply: `Блюдо «${dish.name}» сохранено. Готовый вес: ${round1(dish.total_weight_g)} г; всего ${round1(nutrition.total.kcal).toFixed(1)} ккал, на 100 г — ${round1(nutrition.per100g.kcal_per_100g).toFixed(1)} ккал.` };
        break;
      }
      case 'today_total': {
        responseDate = todayLocal();
        const day = getDay(responseDate);
        result = { reply: `Итого за сегодня (${displayDate(responseDate)}): ${day.total_kcal.toFixed(1)} ккал. Записей: ${day.items.length}.` };
        break;
      }
      case 'date_total': {
        responseDate = parsed.payload.date;
        if (!isValidDate(responseDate)) throw new Error('Некорректная дата в команде. Используйте итог за YYYY-MM-DD.');
        const day = getDay(responseDate);
        result = { reply: `Итого за ${displayDate(responseDate)}: ${day.total_kcal.toFixed(1)} ккал. Записей: ${day.items.length}.` };
        break;
      }
      case 'list':
        result = handleList(parsed.payload.type);
        break;
      case 'recipe':
        result = handleRecipe(parsed.payload.name);
        break;
      case 'delete_meal':
        result = handleDeleteMeal(parsed.payload.id);
        if (result.affectedDate) responseDate = result.affectedDate;
        break;
      case 'help':
      default:
        result = { reply: helpReply() };
        break;
    }

    const response = { reply: result.reply, day: getDay(responseDate) };
    if (result.entry) response.entry = result.entry;
    return res.json(response);
  } catch (error) {
    if (String(error.message).includes('UNIQUE constraint failed: dishes.name')) {
      return res.status(400).json({ error: 'Блюдо с таким названием уже существует. Используйте другое имя.' });
    }
    return res.status(400).json({ error: error.message || 'Не удалось обработать сообщение.' });
  }
});

// Возвращает все продукты из локального справочника.
router.get('/products', (_req, res) => {
  const products = db.prepare('SELECT * FROM products ORDER BY name').all();
  res.json(products.map(productForApi));
});

// Создаёт или обновляет продукт через REST API.
router.post('/products', (req, res) => {
  try {
    const product = upsertProduct(req.body ?? {});
    res.status(201).json(productForApi(product));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Возвращает блюда с весом и расчётной калорийностью на 100 граммов.
router.get('/dishes', (_req, res) => {
  const dishes = db.prepare('SELECT * FROM dishes ORDER BY name').all();
  res.json(dishes.map((dish) => {
    const nutrition = getDishNutrition(dish);
    return {
      ...dish,
      total_weight_g: round1(dish.total_weight_g),
      kcal_total: round1(nutrition.total.kcal),
      kcal_per_100g: round1(nutrition.per100g.kcal_per_100g),
      ingredient_count: nutrition.ingredients.length
    };
  }));
});

// Создаёт блюдо через REST API по идентификаторам или названиям продуктов.
router.post('/dishes', (req, res) => {
  try {
    const body = req.body ?? {};
    if (!Array.isArray(body.ingredients)) throw new Error('Поле ingredients должно быть массивом.');
    const ingredients = body.ingredients.map((item) => {
      const product = item.product_id
        ? db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id)
        : findProductExact(item.name ?? '');
      if (!product) throw new Error(`Продукт не найден: ${item.name ?? item.product_id}`);
      return { name: product.name, weight_g: Number(item.weight_g), product };
    });
    const dish = createDish({
      name: body.name,
      ingredients: ingredients.map(({ name, weight_g }) => ({ name, weight_g })),
      total_weight_g: body.total_weight_g === undefined ? null : Number(body.total_weight_g)
    });
    const nutrition = getDishNutrition(dish);
    res.status(201).json({
      ...dish,
      kcal_total: round1(nutrition.total.kcal),
      kcal_per_100g: round1(nutrition.per100g.kcal_per_100g),
      ingredients: nutrition.ingredients.map((item) => ({
        product_id: item.product_id,
        name: item.name,
        weight_g: round1(item.weight_g)
      }))
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Возвращает карточку блюда и полный список его ингредиентов.
router.get('/dishes/:id', (req, res) => {
  const dish = db.prepare('SELECT * FROM dishes WHERE id = ?').get(Number(req.params.id));
  if (!dish) return res.status(400).json({ error: 'Блюдо не найдено.' });
  const nutrition = getDishNutrition(dish);
  res.json({
    ...dish,
    total_weight_g: round1(dish.total_weight_g),
    kcal_total: round1(nutrition.total.kcal),
    kcal_per_100g: round1(nutrition.per100g.kcal_per_100g),
    nutrition: nutritionForApi(nutrition.total),
    per100g: {
      kcal: round1(nutrition.per100g.kcal_per_100g),
      protein: round1(nutrition.per100g.protein_per_100g),
      fat: round1(nutrition.per100g.fat_per_100g),
      carbs: round1(nutrition.per100g.carbs_per_100g)
    },
    ingredients: nutrition.ingredients.map((item) => ({
      product_id: item.product_id,
      name: item.name,
      weight_g: round1(item.weight_g),
      kcal: round1(calculateProductNutrition(item, item.weight_g).kcal)
    }))
  });
});

// Удаляет запись дневника и отдаёт обновлённый итог соответствующей даты.
router.delete('/logs/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Некорректный id записи.' });
  const existing = db.prepare('SELECT * FROM daily_logs WHERE id = ?').get(id);
  if (!existing) return res.status(400).json({ error: 'Запись не найдена.' });
  db.prepare('DELETE FROM daily_logs WHERE id = ?').run(id);
  res.json({ deleted: true, day: getDay(existing.log_date) });
});

export default router;
