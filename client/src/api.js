import axios from 'axios';

const client = axios.create({
  baseURL: '/api',
  timeout: 10000,
  headers: { 'Content-Type': 'application/json' }
});

// Получает записи и калорийность указанного дня или сегодняшней локальной даты сервера.
export async function fetchDay(date) {
  const response = await client.get('/day', { params: date ? { date } : {} });
  return response.data;
}

// Отправляет сообщение в чат и возвращает ответ бота с актуальной сводкой дня.
export async function sendChatMessage(message, date) {
  const response = await client.post('/chat', { message, date });
  return response.data;
}

// Удаляет запись дневника по её идентификатору.
export async function deleteLog(id) {
  const response = await client.delete(`/logs/${id}`);
  return response.data;
}

// Получает список продуктов из локального справочника.
export async function fetchProducts() {
  const response = await client.get('/products');
  return response.data;
}

// Получает список сохранённых блюд из локального справочника.
export async function fetchDishes() {
  const response = await client.get('/dishes');
  return response.data;
}
