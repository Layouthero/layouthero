import { expect, it } from "vitest";
import { validateClipboardSvg } from "./clipboard";
import { svgLength, svgSize } from "./svgSize";

const size = (attributes: string) => {
  const { width, height } = svgSize(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect width="7" height="9"/></svg>`);
  return [Number(width.toFixed(2)), Number(height.toFixed(2))];
};

it("reads the size of a drawing as a browser does", () => {
  expect(size('width="200" height="100"')).toEqual([200, 100]);
  expect(size('viewBox="0 0 60 180"')).toEqual([60, 180]);
  expect(size("width='400px' height='200px' viewBox='0 0 20 10'")).toEqual([400, 200]);
  expect(size('width="50" viewBox="0 0 60 180"')).toEqual([50, 150]);
  expect(size('height="90" viewBox="-5,-5,60,180"')).toEqual([30, 90]);
  expect(size('width="100%" height="100%" viewBox="0 0 24 48"')).toEqual([24, 48]);
  expect(size('width="210mm" height="1in"')).toEqual([793.7, 96]);
  expect(size('width="1.5e2" height="-4" viewBox="0 0 3 1"')).toEqual([150, 50]);
  expect(size("")).toEqual([300, 150]);
  expect(size('viewBox="0 0 0 10"')).toEqual([300, 150]);
  expect(size('width="4e9" height="2e9"')).toEqual([1e9, 5e8]);
  expect([svgLength("12pt"), svgLength("5vw"), svgLength("50%"), svgLength("x"), svgLength(undefined)]).toEqual([16, null, null, null, null]);
});

it("a pasted SVG has the same size as an imported one", () => {
  const pasted = validateClipboardSvg('<svg xmlns="http://www.w3.org/2000/svg" width="50" viewBox="0 0 60 180"><rect width="7" height="9"/></svg>');
  expect(pasted).toMatchObject({ ok: true, width: 50, height: 150 });
});
