import { describe, expect, it } from 'vitest';
import {
  applyServerLetter, daysLabel, daysToNewYear, isNewYearSeason, isSantaDeliveryDue, nyTranslate,
  santaDeliveryAt, seasonYear,
} from '../src/renderer/newYear';

const d = (y: number, m: number, day: number, h = 12) => new Date(y, m - 1, day, h);

describe('new year season', () => {
  it('is on from 1 December to 1 January inclusive', () => {
    expect(isNewYearSeason(d(2026, 11, 30, 23))).toBe(false);
    expect(isNewYearSeason(d(2026, 12, 1, 0))).toBe(true);
    expect(isNewYearSeason(d(2026, 12, 31, 23))).toBe(true);
    expect(isNewYearSeason(d(2027, 1, 1, 23))).toBe(true);
    expect(isNewYearSeason(d(2027, 1, 2, 0))).toBe(false);
    expect(isNewYearSeason(d(2026, 7, 15))).toBe(false);
  });

  it('counts the season year and the days left', () => {
    expect(seasonYear(d(2026, 12, 4))).toBe(2026);
    expect(seasonYear(d(2027, 1, 1))).toBe(2026);
    expect(daysToNewYear(d(2026, 12, 4))).toBe(28);
    expect(daysToNewYear(d(2026, 12, 31))).toBe(1);
    expect(daysToNewYear(d(2027, 1, 1))).toBe(0);
  });

  it('declines days in Russian and falls back to English elsewhere', () => {
    expect(daysLabel('ru', 1)).toBe('1 день');
    expect(daysLabel('ru', 3)).toBe('3 дня');
    expect(daysLabel('ru', 11)).toBe('11 дней');
    expect(daysLabel('ru', 21)).toBe('21 день');
    expect(daysLabel('de', 5)).toBe('5 days');
    expect(nyTranslate('ru', 'ny.tab.letter')).toBe('Письмо Деду Морозу');
    expect(nyTranslate('fr', 'ny.tab.letter')).toBe('Letter to Santa');
  });
});

describe('santa delivery', () => {
  it('reveals replies on December 31 at local midnight', () => {
    expect(santaDeliveryAt(d(2026, 12, 4))).toBe(new Date(2026, 11, 31, 0, 0, 0, 0).getTime());
    expect(santaDeliveryAt(d(2027, 1, 1))).toBe(new Date(2026, 11, 31, 0, 0, 0, 0).getTime());
    expect(isSantaDeliveryDue(d(2026, 12, 30, 23))).toBe(false);
    expect(isSantaDeliveryDue(d(2026, 12, 31, 0))).toBe(true);
    expect(isSantaDeliveryDue(d(2027, 1, 1, 12))).toBe(true);
  });

  it('merges the server letter, converting seconds to milliseconds', () => {
    const letters = applyServerLetter({
      id: 7,
      name: 'Аня',
      behavior: 'good',
      text: 'Хочу приключений',
      year: 2026,
      createdAt: 1000,
      delivered: true,
      deliveredAt: 2000,
      answered: true,
      reply: 'С Новым годом!',
      replySource: 'admin',
      replyAt: 1500,
    });
    expect(letters[0]).toMatchObject({
      serverId: 7,
      name: 'Аня',
      behavior: 'good',
      year: 2026,
      at: 1_000_000,
      deliveredAt: 2_000_000,
      reply: 'С Новым годом!',
      replySource: 'admin',
    });
  });
});
