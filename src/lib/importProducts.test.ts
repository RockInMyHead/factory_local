import { describe, it, expect } from "vitest";
import { parseCsv } from "./importProducts";
describe("CSV import", () => {
  it("reads quoted separators, newlines and escaped quotes", () => {
    expect(
      parseCsv(
        'Название;Артикул;Количество\r\n"Товар; А";"a""b";2\r\n"две\nстроки";c;0',
      ),
    ).toEqual([
      ["Название", "Артикул", "Количество"],
      ["Товар; А", 'a"b', "2"],
      ["две\nстроки", "c", "0"],
    ]);
  });
  it("reads comma CSV and rejects unterminated quotes", () => {
    expect(parseCsv("Название,Количество\nТовар,1")).toEqual([
      ["Название", "Количество"],
      ["Товар", "1"],
    ]);
    expect(() => parseCsv('"ошибка')).toThrow();
  });
});
