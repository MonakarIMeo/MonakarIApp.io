import express from 'express';
import cors from 'cors';
import apiRouter from './routes.js';

const app = express();
const PORT = Number(process.env.PORT) || 3001;

// Подключает CORS и JSON-парсер для запросов от React-клиента.
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Регистрирует все REST-маршруты под единым префиксом /api.
app.use('/api', apiRouter);

// Возвращает понятную ошибку вместо аварийного завершения при некорректном JSON.
app.use((error, _req, res, _next) => {
  const status = error instanceof SyntaxError && 'body' in error ? 400 : 500;
  res.status(status).json({ error: status === 400 ? 'Некорректный JSON в теле запроса.' : 'Внутренняя ошибка сервера.' });
});

// Запускает HTTP-сервер на порту 3001.
app.listen(PORT, () => {
  console.log(`MEOW API запущен: http://localhost:${PORT}/api/health`);
});
