// Считает энергетическую ценность и БЖУ порции продукта.
export function calculateProductNutrition(product, weight_g) {
  const factor = weight_g / 100;
  return {
    kcal: weight_g * product.kcal_per_100g / 100,
    protein: weight_g * (product.protein_per_100g ?? 0) / 100,
    fat: weight_g * (product.fat_per_100g ?? 0) / 100,
    carbs: weight_g * (product.carbs_per_100g ?? 0) / 100,
    factor
  };
}

// Суммирует калории и БЖУ всех ингредиентов рецепта.
export function calculateDishTotal(ingredients) {
  return ingredients.reduce((total, ingredient) => {
    const part = calculateProductNutrition(ingredient.product ?? ingredient, ingredient.weight_g);
    total.kcal += part.kcal;
    total.protein += part.protein;
    total.fat += part.fat;
    total.carbs += part.carbs;
    return total;
  }, { kcal: 0, protein: 0, fat: 0, carbs: 0 });
}

// Переводит пищевую ценность всего блюда на 100 граммов готового веса.
export function calculatePer100g(totalNutrition, total_weight_g) {
  const factor = 100 / total_weight_g;
  return {
    kcal_per_100g: totalNutrition.kcal * factor,
    protein_per_100g: totalNutrition.protein * factor,
    fat_per_100g: totalNutrition.fat * factor,
    carbs_per_100g: totalNutrition.carbs * factor
  };
}

// Считает калории и БЖУ съеденной порции готового блюда.
export function calculateDishPortion(per100g, weight_g) {
  const factor = weight_g / 100;
  return {
    kcal: weight_g * per100g.kcal_per_100g / 100,
    protein: weight_g * per100g.protein_per_100g / 100,
    fat: weight_g * per100g.fat_per_100g / 100,
    carbs: weight_g * per100g.carbs_per_100g / 100,
    factor
  };
}

// Округляет число до одного знака только на границе API.
export function round1(value) {
  return Math.round((Number(value) + Number.EPSILON) * 10) / 10;
}

// Округляет пищевые показатели перед отправкой клиенту.
export function nutritionForApi(nutrition) {
  return {
    kcal: round1(nutrition.kcal),
    protein: round1(nutrition.protein),
    fat: round1(nutrition.fat),
    carbs: round1(nutrition.carbs)
  };
}
