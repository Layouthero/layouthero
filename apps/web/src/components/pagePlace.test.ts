import { describe, expect, it } from "vitest";
import { placeAround } from "./PagePicture.tsx";

const page = { width: 1910, height: 960 };
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe("the place of a finding", () => {
  it("holds the whole layer with room around it, inside the page", () => {
    for (const layer of [box(900, 300, 200, 40), box(0, 0, 60, 20), box(1800, 900, 110, 60)]) {
      const place = placeAround([layer], page)!;
      expect(place.x).toBeGreaterThanOrEqual(0);
      expect(place.y).toBeGreaterThanOrEqual(0);
      expect(place.x + place.width).toBeLessThanOrEqual(page.width);
      expect(place.y + place.height).toBeLessThanOrEqual(page.height);
      expect(place.x).toBeLessThanOrEqual(layer.x);
      expect(place.x + place.width).toBeGreaterThanOrEqual(layer.x + layer.width);
      expect(place.y).toBeLessThanOrEqual(layer.y);
      expect(place.y + place.height).toBeGreaterThanOrEqual(layer.y + layer.height);
      expect(place.width / place.height).toBeGreaterThanOrEqual(1);
      expect(place.width / place.height).toBeLessThanOrEqual(2.01);
    }
  });

  it("holds every layer of the finding", () => {
    const place = placeAround([box(100, 100, 50, 50), box(500, 200, 50, 50)], page)!;
    expect(place.x).toBeLessThanOrEqual(100);
    expect(place.x + place.width).toBeGreaterThanOrEqual(550);
  });

  // A computer frame beside a phone frame, as the sample pages have them.
  const frames = [box(0, 0, 1440, 960), box(1520, 0, 390, 844)];

  it("stays inside the frame of the layer, centred on it, and shows nothing of the frame beside it", () => {
    const sculpture = box(760, 220, 520, 520);
    const place = placeAround([sculpture], { ...page, frames })!;
    expect(place.x).toBeGreaterThanOrEqual(0);
    expect(place.x + place.width).toBeLessThanOrEqual(1440);
    expect(place.y + place.height).toBeLessThanOrEqual(960);
    expect(place.x).toBeLessThanOrEqual(sculpture.x);
    expect(place.x + place.width).toBeGreaterThanOrEqual(sculpture.x + sculpture.width);
    const small = placeAround([box(1600, 300, 100, 40)], { ...page, frames })!;
    expect(small.x).toBeGreaterThanOrEqual(1520);
    expect(small.x + small.width).toBeLessThanOrEqual(1910);
    expect(Math.abs(small.y + small.height / 2 - 320)).toBeLessThan(1);
  });

  it("shows what of a layer sticks out of its frame", () => {
    const place = placeAround([box(1400, 300, 70, 40)], { ...page, frames })!;
    expect(place.x + place.width).toBeGreaterThanOrEqual(1470);
  });

  it("does not run through words where a place a little larger or moved would avoid it", () => {
    const sculpture = box(760, 220, 520, 520);
    const words = [box(80, 480, 520, 60), box(500, 90, 200, 24), box(700, 900, 120, 40)];
    const place = placeAround([sculpture], { ...page, frames, words })!;
    for (const word of words) {
      const outside = word.x + word.width <= place.x || word.x >= place.x + place.width || word.y + word.height <= place.y || word.y >= place.y + place.height;
      const whole = word.x >= place.x && word.x + word.width <= place.x + place.width && word.y >= place.y && word.y + word.height <= place.y + place.height;
      expect(outside || whole).toBe(true);
    }
    expect(place.x).toBeLessThanOrEqual(sculpture.x - 6);
  });

  // The word begins inside the frame and ends far outside it: the side that runs through it cannot move past either end.
  it("trims another side when a word leaves the frame and cannot be taken in", () => {
    const form = [box(0, 0, 390, 794)];
    const caption = box(20, 160, 350, 20);
    const words = [caption, box(20, 200, 200, 22), box(340, 260, 200, 24)];
    const place = placeAround([caption], { width: 540, height: 794, frames: form, words })!;
    for (const word of words) {
      const outside = word.x + word.width <= place.x || word.x >= place.x + place.width || word.y + word.height <= place.y || word.y >= place.y + place.height;
      const whole = word.x >= place.x && word.x + word.width <= place.x + place.width && word.y >= place.y && word.y + word.height <= place.y + place.height;
      expect(outside || whole, JSON.stringify({ word, place })).toBe(true);
    }
    expect(place.y).toBeLessThanOrEqual(caption.y - 6);
    expect(place.y + place.height).toBeGreaterThanOrEqual(caption.y + caption.height + 6);
    expect(place.x + place.width).toBeLessThanOrEqual(390);
  });

  it("is the whole page when there is no layer, when it lies outside, or when it takes most of the page", () => {
    expect(placeAround([], page)).toBeNull();
    expect(placeAround([box(2000, 0, 100, 100)], page)).toBeNull();
    expect(placeAround([box(0, 0, 1440, 960)], page)).toBeNull();
  });
});
