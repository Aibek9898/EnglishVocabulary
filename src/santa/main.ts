/**
 * Family Secret Santa (/santa/). You pick yourself from the list and the
 * database tells you whom you give a present to. The draw lives in Supabase
 * (supabase/santa.sql): one random circle, so everyone gives one gift and gets
 * one, and nobody draws themselves. The first draw gives this device a secret
 * token, so only you can see your receiver again.
 *
 * The admin of the vocabulary site (signed in there, in the same browser)
 * sees a "Start again" button for test runs.
 */
import { createClient } from '@supabase/supabase-js';
import './santa.css';

const URL_ = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const KEY = (import.meta.env.VITE_SUPABASE_KEY as string | undefined)?.trim();

// The same storage key as the vocabulary app, so its signed-in admin is signed in here too.
const db =
  URL_ && KEY
    ? createClient(URL_, KEY, {
        auth: { persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'vocab-auth' },
      })
    : null;

interface Person {
  name: string;
  drawn: boolean;
}
type DrawResult = { status: 'ok'; receiver: string; token: string } | { status: 'taken' } | { status: 'unknown' };

const app = document.getElementById('app')!;
const tokenKey = (name: string) => `santa-token:${name}`;
const myToken = (name: string) => localStorage.getItem(tokenKey(name));

let people: Person[] = [];
let isAdmin = false;

/* ============ helpers ============ */

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
  ...children: (Node | string | null | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { class: cls, ...rest } = props;
  if (cls) el.className = cls;
  Object.assign(el, rest);
  for (const c of children) if (c) el.append(c);
  return el;
}

function show(...nodes: (Node | null | false)[]) {
  app.replaceChildren(...nodes.filter((n): n is Node => !!n));
  window.scrollTo({ top: 0 });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function daysToNewYear(): number {
  const now = new Date();
  const ny = new Date(now.getFullYear() + 1, 0, 1);
  return Math.ceil((ny.getTime() - now.getTime()) / 86_400_000);
}

function daysWord(n: number): string {
  const d10 = n % 10;
  const d100 = n % 100;
  if (d10 === 1 && d100 !== 11) return 'день';
  if (d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14)) return 'дня';
  return 'дней';
}

function header(): HTMLElement {
  const year = new Date().getMonth() === 0 ? new Date().getFullYear() : new Date().getFullYear() + 1;
  const days = daysToNewYear();
  return h(
    'header',
    { class: 'hero' },
    h('div', { class: 'tree', textContent: '🎄' }),
    h('h1', { textContent: 'Тайный Санта' }),
    h('p', { class: 'year', textContent: `Новый год ${year}` }),
    new Date().getMonth() === 11 ? h('p', { class: 'countdown', textContent: `До Нового года ${days} ${daysWord(days)} ✨` }) : null,
  );
}

function errorBox(text: string, retry?: () => void, detail?: string): HTMLElement {
  return h(
    'section',
    { class: 'card center' },
    h('p', { class: 'big', textContent: '❄️ Что-то пошло не так' }),
    h('p', { class: 'muted', textContent: text }),
    retry ? h('button', { class: 'btn', textContent: 'Попробовать ещё раз', onclick: retry }) : null,
    detail ? h('p', { class: 'muted small', textContent: `Подробности: ${detail}` }) : null,
  );
}

/* ============ data ============ */

async function loadPeople(): Promise<void> {
  const { data, error } = await db!.rpc('santa_people');
  if (error) throw error;
  people = (data ?? []) as Person[];
}

async function loadAdmin(): Promise<void> {
  try {
    const { data: s } = await db!.auth.getSession();
    if (!s.session) return;
    const { data } = await db!.rpc('santa_is_admin');
    isAdmin = data === true;
  } catch {
    isAdmin = false;
  }
}

async function draw(name: string): Promise<DrawResult> {
  const { data, error } = await db!.rpc('santa_draw', { p_name: name, p_token: myToken(name) });
  if (error) throw error;
  const res = data as DrawResult;
  if (res.status === 'ok') localStorage.setItem(tokenKey(name), res.token);
  return res;
}

/* ============ screens ============ */

async function start(): Promise<void> {
  if (!db) {
    show(header(), errorBox('Сайт ещё не подключён к базе. Напиши Айбеку.'));
    return;
  }
  show(header(), h('p', { class: 'loading', textContent: 'Загружаем список… ❄️' }));
  try {
    await Promise.all([loadPeople(), loadAdmin()]);
  } catch {
    show(header(), errorBox('Не получилось загрузить список. Проверь интернет.', start));
    return;
  }
  choose();
}

function choose(): void {
  const grid = h('div', { class: 'names' });
  for (const p of people) {
    const mine = p.drawn && !!myToken(p.name);
    const btn = h(
      'button',
      { class: `name${p.drawn ? ' drawn' : ''}${mine ? ' mine' : ''}`, onclick: () => (mine ? reveal(p.name) : confirmName(p.name)) },
      h('span', { class: 'who', textContent: p.name }),
      p.drawn ? h('span', { class: 'tag', textContent: mine ? 'посмотреть 🎁' : 'уже тянул(а) ✓' }) : null,
    );
    grid.append(btn);
  }
  const drawnCount = people.filter((p) => p.drawn).length;
  show(
    header(),
    h(
      'section',
      { class: 'card' },
      h('h2', { textContent: 'Кто ты?' }),
      h('p', { class: 'muted', textContent: 'Выбери своё имя, и мы узнаем, кому ты даришь подарок. Это секрет! 🤫' }),
      grid,
      h('p', { class: 'progress', textContent: `Уже узнали: ${drawnCount} из ${people.length}` }),
    ),
    rules(),
    isAdmin ? adminPanel(drawnCount) : null,
  );
}

function rules(): HTMLElement {
  return h(
    'details',
    { class: 'card rules' },
    h('summary', { textContent: 'Как это работает?' }),
    h(
      'ul',
      {},
      h('li', { textContent: 'Каждый выбирает своё имя и получает одного человека, которому готовит подарок.' }),
      h('li', { textContent: 'Каждый получит ровно один подарок, и никто не вытянет сам себя.' }),
      h('li', { textContent: 'Получателя видишь только ты, и только на этом телефоне. Сделай скриншот или запомни.' }),
      h('li', { textContent: 'Подарки вручаем в новогоднюю ночь! 🎅' }),
    ),
  );
}

function confirmName(name: string): void {
  show(
    header(),
    h(
      'section',
      { class: 'card center' },
      h('p', { class: 'big', textContent: `Ты — ${name}?` }),
      h('p', { class: 'muted', textContent: 'Тянуть жребий можно только один раз, поэтому проверь, что выбрал(а) своё имя.' }),
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn ghost', textContent: 'Назад', onclick: choose }),
        h('button', { class: 'btn', textContent: 'Да, это я! 🎁', onclick: () => reveal(name) }),
      ),
    ),
  );
}

async function reveal(name: string): Promise<void> {
  const already = !!myToken(name) && people.some((p) => p.name === name && p.drawn);
  const others = people.map((p) => p.name).filter((n) => n !== name);
  const spinner = h('div', { class: 'spin-name', textContent: others[0] ?? '' });
  const box = h('div', { class: 'gift shaking', textContent: '🎁' });
  show(
    header(),
    h('section', { class: 'card center' }, h('p', { class: 'muted', textContent: `${name}, ты Тайный Санта для…` }), box, spinner),
  );

  // Ask the database while the names spin.
  const asking = draw(name).then(
    (r) => ({ ok: true as const, r }),
    (e: unknown) => ({ ok: false as const, why: e instanceof Error ? e.message : String((e as { message?: unknown })?.message ?? e) }),
  );
  if (!already) {
    let i = 0;
    const until = Date.now() + 2600;
    while (Date.now() < until) {
      spinner.textContent = others[i++ % others.length];
      await wait(60 + Math.max(0, 2600 - (until - Date.now())) / 18);
    }
  }
  const res = await asking;

  if (!res.ok) {
    show(
      header(),
      errorBox('Не получилось связаться с базой. Проверь интернет и попробуй ещё раз.', () => reveal(name), res.why),
    );
    return;
  }
  if (res.r.status === 'unknown') {
    await start();
    return;
  }
  if (res.r.status === 'taken') {
    show(
      header(),
      h(
        'section',
        { class: 'card center' },
        h('p', { class: 'big', textContent: '🔒 Уже вытянуто' }),
        h('p', {
          textContent: `${name} уже узнал(а) своего получателя на другом телефоне. Посмотреть можно только там, где тянули жребий.`,
        }),
        h('p', { class: 'muted', textContent: 'Если это ты и ты забыл(а), напиши Айбеку.' }),
        h('button', { class: 'btn ghost', textContent: 'Назад', onclick: () => void start() }),
      ),
    );
    return;
  }

  const receiver = res.r.receiver;
  const p = people.find((x) => x.name === name);
  if (p) p.drawn = true;
  if (!already) burst();
  show(
    header(),
    h(
      'section',
      { class: 'card center result' },
      h('div', { class: 'gift open', textContent: '🎉' }),
      h('p', { class: 'muted', textContent: `${name}, ты Тайный Санта для` }),
      h('p', { class: 'receiver', textContent: receiver }),
      h('p', { textContent: 'Приготовь подарок и никому не говори! 🤫' }),
      h('p', { class: 'muted small', textContent: 'Сделай скриншот или запомни: получателя видно только на этом телефоне.' }),
      h('button', { class: 'btn ghost', textContent: 'Спрятать', onclick: () => void start() }),
    ),
  );
}

/* ============ admin ============ */

function adminPanel(drawnCount: number): HTMLElement {
  const box = h('section', { class: 'card admin' });
  const status = h('p', { class: 'muted small' });
  const render = () => {
    box.replaceChildren(
      h('h3', { textContent: '🎅 Для организатора' }),
      h('p', {
        class: 'muted small',
        textContent: `Уже узнали: ${drawnCount} из ${people.length}. «Начать заново» стирает всю жеребьёвку: каждый тянет снова, и выйдет новый круг. Удобно после тестов.`,
      }),
      h('button', { class: 'btn danger', textContent: 'Начать заново', onclick: ask }),
      status,
    );
  };
  const ask = () => {
    box.replaceChildren(
      h('h3', { textContent: '🎅 Точно начать заново?' }),
      h('p', { class: 'muted small', textContent: 'Все пары забудутся. Это нельзя отменить.' }),
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn ghost', textContent: 'Отмена', onclick: render }),
        h('button', { class: 'btn danger', textContent: 'Да, стереть', onclick: reset }),
      ),
      status,
    );
  };
  const reset = async () => {
    status.textContent = 'Стираем…';
    const { error } = await db!.rpc('santa_reset');
    if (error) {
      status.textContent = 'Не получилось: ' + error.message;
      return;
    }
    for (const p of people) localStorage.removeItem(tokenKey(p.name));
    await start();
  };
  render();
  return box;
}

/* ============ decorations ============ */

function snow(): void {
  const layer = document.querySelector('.snow')!;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const count = reduce ? 0 : window.innerWidth < 600 ? 40 : 80;
  for (let i = 0; i < count; i++) {
    const f = h('i', { textContent: Math.random() < 0.3 ? '❄' : '•' });
    const size = 6 + Math.random() * 14;
    f.style.left = `${Math.random() * 100}%`;
    f.style.fontSize = `${size}px`;
    f.style.opacity = `${0.35 + Math.random() * 0.6}`;
    f.style.animationDuration = `${8 + Math.random() * 14}s, ${3 + Math.random() * 4}s`;
    f.style.animationDelay = `${-Math.random() * 20}s, ${-Math.random() * 4}s`;
    layer.append(f);
  }
}

function garland(): void {
  const ul = document.querySelector('.garland')!;
  const n = Math.ceil(window.innerWidth / 46);
  for (let i = 0; i < n; i++) ul.append(h('li', { class: `c${i % 4}` }));
}

function burst(): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const layer = h('div', { class: 'burst' });
  const items = ['🎉', '✨', '❄️', '⭐', '🎄', '🎁'];
  for (let i = 0; i < 36; i++) {
    const s = h('span', { textContent: items[i % items.length] });
    const angle = Math.random() * Math.PI * 2;
    const dist = 120 + Math.random() * 220;
    s.style.setProperty('--x', `${Math.cos(angle) * dist}px`);
    s.style.setProperty('--y', `${Math.sin(angle) * dist}px`);
    s.style.animationDelay = `${Math.random() * 0.15}s`;
    layer.append(s);
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 1800);
}

snow();
garland();
void start();
