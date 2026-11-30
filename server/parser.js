const NUMBER = '(\\d+(?:[.,]\\d+)?)';
const WEIGHT_UNIT = '(?:грамм(?:а|ов)?|гр|г|kg|кг|g)';
const INGREDIENT_UNIT = '(?:грамм(?:а|ов)?|гр|г|kg|кг|g|мл|ml|л|l)';

// Приводит пользовательское число с десятичной запятой к обычному числу.
function parseNumber(value) {
  return Number(String(value).replace(',', '.'));
}

// Переводит значение веса в граммы; для молока и воды миллилитры равны граммам.
function toGrams(value, unit) {
  const amount = parseNumber(value);
  const normalizedUnit = unit.toLowerCase();
  if (normalizedUnit === 'кг' || normalizedUnit === 'kg' || normalizedUnit === 'л' || normalizedUnit === 'l') {
    return amount * 1000;
  }
  return amount;
}

// Разбирает список ингредиентов с разделителями-запятыми или точками с запятой.
function parseIngredients(source) {
  const parts = source.split(/;|,(?!\d)/).map((part) => part.trim()).filter(Boolean);
  const ingredients = [];
  const errors = [];

  for (const part of parts) {
    const match = part.match(new RegExp(`^(.+?)\\s+${NUMBER}\\s*(${INGREDIENT_UNIT})$`, 'i'));
    if (!match) {
      errors.push(part);
      continue;
    }
    ingredients.push({
      name: match[1].trim().toLowerCase(),
      weight_g: toGrams(match[2], match[3])
    });
  }

  return { ingredients, errors };
}

// Распознаёт команду добавления съеденного продукта или готового блюда.
function parseAddMeal(text) {
  const cleaned = text.replace(/^(?:съел(?:а|и)?|добавь|добавить)\s+/i, '').trim();
  const match = cleaned.match(new RegExp(`^(?:${NUMBER}\\s*(${WEIGHT_UNIT})\\s+)?(.+?)$`, 'i'));
  if (!match) return null;

  const hasWeight = Boolean(match[1] && match[2]);
  const name = (hasWeight ? match[3] : match[3]).trim().replace(/[.!?]+$/, '').toLowerCase();
  if (!name) return null;
  return {
    intent: 'add_meal',
    payload: {
      name,
      weight_g: hasWeight ? toGrams(match[1], match[2]) : 100,
      weight_was_defaulted: !hasWeight
    }
  };
}

// Разбирает команду добавления продукта вместе с калорийностью и необязательным БЖУ.
function parseAddProduct(text) {
  const match = text.match(new RegExp(
    `^(?:добавь|добавить)\\s+продукт\\s+(.+?)\\s+${NUMBER}\\s*ккал(?:\\s+б\\s*${NUMBER}\\s+ж\\s*${NUMBER}\\s+у\\s*${NUMBER})?\\s*$`,
    'i'
  ));
  if (!match) return null;
  return {
    intent: 'add_product',
    payload: {
      name: match[1].trim().toLowerCase(),
      kcal_per_100g: parseNumber(match[2]),
      protein_per_100g: match[3] === undefined ? 0 : parseNumber(match[3]),
      fat_per_100g: match[4] === undefined ? 0 : parseNumber(match[4]),
      carbs_per_100g: match[5] === undefined ? 0 : parseNumber(match[5])
    }
  };
}

// Разбирает команду сохранения рецепта и отделяет необязательный готовый вес.
function parseAddDish(text) {
  const match = text.match(/^(?:создай|добавь)\s+блюдо\s+(.+?)\s*:\s*(.+)$/i);
  if (!match) return null;

  let ingredientsSource = match[2].trim();
  let totalWeight = null;
  const cookedWeight = ingredientsSource.match(new RegExp(
    `(?:[,;]\\s*)?вес\\s+готового\\s+${NUMBER}\\s*(${WEIGHT_UNIT})?\\s*$`,
    'i'
  ));
  if (cookedWeight) {
    totalWeight = toGrams(cookedWeight[1], cookedWeight[2] || 'г');
    ingredientsSource = ingredientsSource.slice(0, cookedWeight.index).trim().replace(/[,;]\s*$/, '');
  }

  const parsed = parseIngredients(ingredientsSource);
  return {
    intent: 'add_dish',
    payload: {
      name: match[1].trim().replace(/^['"]|['"]$/g, '').toLowerCase(),
      ingredients: parsed.ingredients,
      errors: parsed.errors,
      total_weight_g: totalWeight
    }
  };
}

// Разбирает временное блюдо по ингредиентам без добавления рецепта в справочник.
function parseInlineMeal(text) {
  const match = text.match(/^(?:съел(?:а|и)?|добавь)\s+блюдо(?:\s+["']([^"']+)["'])?\s*:\s*(.+)$/i);
  if (!match) return null;
  const parsed = parseIngredients(match[2]);
  return {
    intent: 'add_meal_inline',
    payload: {
      name: match[1]?.trim() || null,
      ingredients: parsed.ingredients,
      errors: parsed.errors
    }
  };
}

// Возвращает intent и payload для любой поддерживаемой команды чата.
export function parseMessage(input) {
  const text = String(input ?? '').trim();
  if (!text) return { intent: 'help', payload: {} };

  const inlineMeal = parseInlineMeal(text);
  if (inlineMeal) return inlineMeal;

  const addProduct = parseAddProduct(text);
  if (addProduct) return addProduct;

  const addDish = parseAddDish(text);
  if (addDish) return addDish;

  const deleteMatch = text.match(/^удали\s+запись\s+(\d+)\s*$/i);
  if (deleteMatch) {
    return { intent: 'delete_meal', payload: { id: Number(deleteMatch[1]) } };
  }

  const dateTotalMatch = text.match(/^итог\s+за\s+(\d{4}-\d{2}-\d{2})\s*$/i);
  if (dateTotalMatch) {
    return { intent: 'date_total', payload: { date: dateTotalMatch[1] } };
  }

  if (/^(сколько\s+за\s+сегодня|итог|калории\s+за\s+день)\s*\??$/i.test(text)) {
    return { intent: 'today_total', payload: {} };
  }

  if (/^список\s+продуктов\s*$/i.test(text)) {
    return { intent: 'list', payload: { type: 'products' } };
  }
  if (/^список\s+блюд\s*$/i.test(text)) {
    return { intent: 'list', payload: { type: 'dishes' } };
  }

  const recipeMatch = text.match(/^состав\s+(.+?)\s*$/i);
  if (recipeMatch) {
    return { intent: 'recipe', payload: { name: recipeMatch[1].trim().toLowerCase() } };
  }

  const helpMatch = text.match(/^(?:помощь|\/help|help|\?)\s*$/i);
  if (helpMatch) return { intent: 'help', payload: {} };

  if (/^(?:съел(?:а|и)?|добавь|добавить)\s+/i.test(text) || new RegExp(`^${NUMBER}\\s*${WEIGHT_UNIT}\\s+`, 'i').test(text)) {
    const meal = parseAddMeal(text);
    if (meal) return meal;
  }

  return { intent: 'help', payload: { unrecognized: true } };
}
