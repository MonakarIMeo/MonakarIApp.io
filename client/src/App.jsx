import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteLog, fetchDay, sendChatMessage } from './api.js';

const WELCOME_MESSAGE = `Привет! Я MEOW — твой чат-трекер калорий 🐾\n\nНапиши, что ты съел(а):\n• съел 200 г яблоко\n• 150 г куриная грудка\n• съел яблоко (по умолчанию возьму 100 г)\n\nМожно посчитать блюдо по ингредиентам:\n• съел блюдо: овсяные хлопья 60 г, молоко 200 мл, сахар 10 г\n\nДругие команды: добавь продукт ..., создай блюдо ..., список продуктов, список блюд, состав омлет, сколько за сегодня, итог за YYYY-MM-DD, удали запись 12, помощь.`;

// Форматирует дату из API без UTC-сдвига.
function formatDate(dateString) {
  if (!dateString) return '—';
  const [year, month, day] = dateString.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('ru-RU', {
    weekday: 'short', day: 'numeric', month: 'long', year: 'numeric'
  });
}

// Показывает граммы без лишних нулей после запятой.
function formatWeight(weight) {
  return Number(weight).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
}

// Показывает число с одним знаком после запятой.
function formatKcal(value) {
  return Number(value || 0).toLocaleString('ru-RU', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  });
}

// Создаёт временную метку сообщения для ленты чата.
function createMessage(role, text) {
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    role,
    text,
    time: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  };
}

// Управляет чатом, выбранной датой, дневником и дневной целью калорий.
export default function App() {
  const [messages, setMessages] = useState(() => [createMessage('bot', WELCOME_MESSAGE)]);
  const [draft, setDraft] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [day, setDay] = useState({ date: '', total_kcal: 0, items: [] });
  const [goal, setGoal] = useState(() => {
    const saved = Number(window.localStorage.getItem('meow_daily_goal'));
    return Number.isFinite(saved) && saved > 0 ? saved : 2000;
  });
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [initializing, setInitializing] = useState(true);
  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);

  // Загружает дневник и синхронизирует дату панели с локальной датой сервера.
  const loadDay = useCallback(async (date) => {
    const result = await fetchDay(date);
    setDay(result);
    setSelectedDate(result.date);
    return result;
  }, []);

  // При первом открытии получает сегодняшний день, определённый сервером локально.
  useEffect(() => {
    let active = true;
    fetchDay()
      .then((result) => {
        if (!active) return;
        setDay(result);
        setSelectedDate(result.date);
      })
      .catch(() => {
        if (active) {
          setMessages((current) => [...current, createMessage('bot', 'Не удалось связаться с сервером. Проверьте, что backend запущен на порту 3001, и обновите страницу.')]);
        }
      })
      .finally(() => {
        if (active) setInitializing(false);
      });
    return () => { active = false; };
  }, []);

  // Сохраняет дневную цель в браузере при каждом её изменении.
  useEffect(() => {
    window.localStorage.setItem('meow_daily_goal', String(goal));
  }, [goal]);

  // Автоматически прокручивает ленту к последнему сообщению.
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, loading]);

  // Отправляет текст в API, выводит ответ бота и обновляет дневную сводку.
  const handleSend = async () => {
    const text = draft.trim();
    if (!text || loading || !selectedDate) return;
    setMessages((current) => [...current, createMessage('user', text)]);
    setDraft('');
    setLoading(true);
    try {
      const result = await sendChatMessage(text, selectedDate);
      setMessages((current) => [...current, createMessage('bot', result.reply)]);
      setDay(result.day);
      if (result.day?.date) setSelectedDate(result.day.date);
    } catch (error) {
      const message = error.response?.data?.error || 'Не удалось отправить сообщение. Проверьте соединение с сервером.';
      setMessages((current) => [...current, createMessage('bot', `Ошибка: ${message}`)]);
    } finally {
      setLoading(false);
      textareaRef.current?.focus();
    }
  };

  // Отправляет сообщение по Enter, оставляя Shift+Enter для переноса строки.
  const handleComposerKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSend();
    }
  };

  // Загружает выбранный пользователем день и показывает ошибку в чате при сбое.
  const handleDateChange = async (event) => {
    const nextDate = event.target.value;
    setSelectedDate(nextDate);
    if (!nextDate) return;
    try {
      await loadDay(nextDate);
    } catch (error) {
      const message = error.response?.data?.error || 'Не удалось загрузить записи выбранной даты.';
      setMessages((current) => [...current, createMessage('bot', `Ошибка: ${message}`)]);
    }
  };

  // Удаляет одну запись и применяет возвращённый сервером пересчитанный итог.
  const handleDelete = async (id) => {
    setDeletingId(id);
    try {
      const result = await deleteLog(id);
      setDay(result.day);
      setSelectedDate(result.day.date);
      setMessages((current) => [...current, createMessage('bot', `Запись №${id} удалена. Итого за ${formatDate(result.day.date)}: ${formatKcal(result.day.total_kcal)} ккал.`)]);
    } catch (error) {
      const message = error.response?.data?.error || 'Не удалось удалить запись.';
      setMessages((current) => [...current, createMessage('bot', `Ошибка: ${message}`)]);
    } finally {
      setDeletingId(null);
    }
  };

  // Ограничивает ширину индикатора ста процентами, не скрывая превышение цели в тексте.
  const progress = goal > 0 ? Math.min((Number(day.total_kcal) / goal) * 100, 100) : 0;
  const goalReached = Number(day.total_kcal) >= goal;

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-block">
          <div className="brand-icon" aria-hidden="true">🐈</div>
          <div>
            <div className="brand-name">MEOW</div>
            <div className="brand-caption">твой дневник питания</div>
          </div>
        </div>

        <section className="summary-panel" aria-label="Итог за день">
          <div className="summary-topline">
            <label className="date-control">
              <span>ДАТА</span>
              <input type="date" value={selectedDate} onChange={handleDateChange} disabled={initializing} />
            </label>
            <div className="total-block">
              <span className="metric-label">СЪЕДЕНО ЗА ДЕНЬ</span>
              <strong>{formatKcal(day.total_kcal)} <small>ккал</small></strong>
            </div>
            <label className="goal-control">
              <span>ЦЕЛЬ, ККАЛ</span>
              <input
                type="number"
                min="1"
                max="20000"
                step="50"
                value={goal}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isFinite(value) && value > 0 && value <= 20000) setGoal(value);
                }}
                aria-label="Дневная цель калорий"
              />
            </label>
          </div>
          <div className="progress-meta">
            <span>{formatKcal(day.total_kcal)} из {formatKcal(goal)} ккал</span>
            <span className={goalReached ? 'goal-status reached' : 'goal-status'}>
              {goalReached ? 'Цель достигнута' : `Осталось ${formatKcal(Math.max(goal - Number(day.total_kcal), 0))} ккал`}
            </span>
          </div>
          <div className="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax={goal} aria-valuenow={Math.min(Number(day.total_kcal), goal)}>
            <div className={`progress-fill${goalReached ? ' complete' : ''}`} style={{ width: `${progress}%` }} />
          </div>
        </section>
      </header>

      <section className="content-grid">
        <section className="chat-card" aria-label="Чат MEOW">
          <div className="section-heading chat-heading">
            <div>
              <div className="eyebrow">ВАШ ПОМОЩНИК</div>
              <h1>Чат питания</h1>
            </div>
            <span className="online-indicator"><i /> локальная база</span>
          </div>

          <div className="message-list" aria-live="polite">
            {messages.map((message) => (
              <article key={message.id} className={`message-row ${message.role === 'user' ? 'user-row' : 'bot-row'}`}>
                {message.role === 'bot' && <div className="message-avatar" aria-hidden="true">🐾</div>}
                <div className={`message-bubble ${message.role === 'user' ? 'user-bubble' : 'bot-bubble'}`}>
                  <div className="message-text">{message.text}</div>
                  <time>{message.time}</time>
                </div>
              </article>
            ))}
            {loading && (
              <div className="message-row bot-row">
                <div className="message-avatar" aria-hidden="true">🐾</div>
                <div className="message-bubble bot-bubble typing-bubble">
                  <span className="typing-dot" /><span className="typing-dot" /><span className="typing-dot" />
                  <span className="typing-label">Считаю...</span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <div className="composer-wrap">
            <div className="composer-box">
              <textarea
                ref={textareaRef}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="Например: съел 150 г яблоко"
                rows={2}
                disabled={loading || initializing}
                aria-label="Сообщение для MEOW"
              />
              <button className="send-button" type="button" onClick={handleSend} disabled={loading || initializing || !draft.trim()}>
                {loading ? <span className="button-spinner" /> : <><span>Отправить</span><span aria-hidden="true">↗</span></>}
              </button>
            </div>
            <div className="composer-hint">Enter — отправить · Shift+Enter — новая строка</div>
          </div>
        </section>

        <aside className="diary-card" aria-label="Записи за день">
          <div className="section-heading diary-heading">
            <div>
              <div className="eyebrow">ДНЕВНИК</div>
              <h2>Записи за день</h2>
              <p>{formatDate(day.date || selectedDate)}</p>
            </div>
            <div className="diary-count">{day.items.length}</div>
          </div>

          <div className="diary-list">
            {day.items.length === 0 ? (
              <div className="empty-state">
                <div className="empty-illustration">🥣</div>
                <strong>Пока пусто</strong>
                <span>Добавьте первую запись через чат — я посчитаю калории.</span>
              </div>
            ) : day.items.map((item) => (
              <article className="diary-item" key={item.id}>
                <div className="item-main">
                  <div className="item-name">{item.item_name}</div>
                  <div className="item-meta">
                    <span>{formatWeight(item.weight_g)} г</span>
                    <span>№{item.id}</span>
                    <span className="item-type">{item.item_type === 'dish' ? 'блюдо' : item.item_type === 'inline' ? 'по ингредиентам' : 'продукт'}</span>
                  </div>
                </div>
                <div className="item-side">
                  <strong>{formatKcal(item.kcal)}</strong>
                  <span>ккал</span>
                  <button
                    type="button"
                    className="delete-button"
                    onClick={() => handleDelete(item.id)}
                    disabled={deletingId === item.id}
                    aria-label={`Удалить запись ${item.id}`}
                    title="Удалить запись"
                  >
                    {deletingId === item.id ? '…' : '×'}
                  </button>
                </div>
              </article>
            ))}
          </div>

          <div className="diary-footer">
            <span>Всего записей</span>
            <strong>{day.items.length}</strong>
          </div>
        </aside>
      </section>

      <footer className="app-footer">
        <span>MEOW <b>·</b> считает только по локальной базе продуктов</span>
        <span>Ваши данные хранятся в SQLite</span>
      </footer>
    </main>
  );
}
