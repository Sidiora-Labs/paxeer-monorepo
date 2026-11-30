import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { chartSymbolInfo, chartVariableTickSize } from './udf-datafeed';

const fixtures = new URL('../../core/test-fixtures/market-production/', import.meta.url);
const charts = JSON.parse(readFileSync(new URL('charts-wire.json', fixtures), 'utf8'));
const symbol = JSON.parse(charts.symbols.bodyBytes);
const pool = symbol.poolAddress;
const millionScaleTicks =
  '0.000000000001 0.00000001 0.00000000001 0.0000001 0.0000000001 0.000001 0.000000001 0.00001 0.00000001 0.0001 0.0000001 0.001 0.000001';
const hundredMillionScaleTicks =
  '0.000000000001 0.00000001 0.00000000001 0.0000001 0.0000000001 0.000001 0.000000001 0.00001 0.00000001';

function chartPriceTickFollowsTheSizeOfThePrice() {
  expect(chartVariableTickSize(1000000)).toBe(millionScaleTicks);
  expect(chartVariableTickSize(100000000)).toBe(hundredMillionScaleTicks);
  for (let decimals = 1; decimals <= 11; decimals++) {
    const scale = 10 ** decimals;
    const text = chartVariableTickSize(scale);
    expect(text).toBeDefined();
    const numbers = text!.split(' ');
    expect(numbers.length % 2).toBe(1);
    expect(numbers.every((number) => /^\d+(?:\.\d+)?$/.test(number))).toBe(true);
    expect(numbers.every((number) => !/e/i.test(number))).toBe(true);
    const ticks = numbers.filter((_, index) => index % 2 === 0).map(Number);
    const bounds = numbers.filter((_, index) => index % 2 === 1).map(Number);
    expect(ticks[0]).toBe(0.000000000001);
    expect(ticks.at(-1)).toBe(1 / scale);
    for (let index = 1; index < ticks.length; index++)
      expect(ticks[index]).toBeGreaterThan(ticks[index - 1]);
    for (let index = 1; index < bounds.length; index++)
      expect(bounds[index]).toBeGreaterThan(bounds[index - 1]);
  }
  expect(chartSymbolInfo(symbol, pool, 'price')).toMatchObject({
    pricescale: 100000000,
    minmov: 1,
    variable_tick_size: hundredMillionScaleTicks,
  });
}
test(chartPriceTickFollowsTheSizeOfThePrice, chartPriceTickFollowsTheSizeOfThePrice);

function chartPriceTickLeavesFourSignificantDigits() {
  const tickAt = (text: string, price: number) => {
    const numbers = text.split(' ').map(Number);
    for (let index = 1; index < numbers.length; index += 2)
      if (price < numbers[index]) return numbers[index - 1];
    return numbers[numbers.length - 1];
  };
  const text = chartVariableTickSize(1000000)!;
  expect(tickAt(text, 0.000009727136)).toBe(0.000000001);
  expect(tickAt(text, 0.00001003812)).toBe(0.00000001);
  expect(tickAt(text, 0.5)).toBe(0.000001);
  for (let decimals = 1; decimals <= 11; decimals++) {
    const scale = 10 ** decimals;
    const list = chartVariableTickSize(scale);
    expect(list).toBeDefined();
    for (let exponent = -10; exponent <= 3; exponent++) {
      const significantTick = Number(`1e${Math.max(-12, exponent - 3)}`);
      for (const mantissa of [1, 1.003812, 5, 9.727136, 9.99999]) {
        const price = Number(`${mantissa}e${exponent}`);
        if (price > 1000) continue;
        expect(tickAt(list!, price)).toBe(Math.min(1 / scale, significantTick));
      }
    }
  }
}
test(chartPriceTickLeavesFourSignificantDigits, chartPriceTickLeavesFourSignificantDigits);

function chartMarketCapKeepsItsFixedScale() {
  const info = chartSymbolInfo(symbol, pool, 'mcap');
  expect(info.pricescale).toBe(100);
  expect(info.minmov).toBe(1);
  expect(info).not.toHaveProperty('variable_tick_size');
}
test(chartMarketCapKeepsItsFixedScale, chartMarketCapKeepsItsFixedScale);

function chartFinestScaleCarriesNoVariableTick() {
  for (const scale of [1000000000000, 1000000000000000, 0, 1, 15, 1000001])
    expect(chartVariableTickSize(scale)).toBeUndefined();
  const info = chartSymbolInfo({ ...symbol, pricescale: 1000000000000 }, pool, 'price');
  expect(info.pricescale).toBe(1000000000000);
  expect(info.minmov).toBe(1);
  expect(info).not.toHaveProperty('variable_tick_size');
}
test(chartFinestScaleCarriesNoVariableTick, chartFinestScaleCarriesNoVariableTick);
