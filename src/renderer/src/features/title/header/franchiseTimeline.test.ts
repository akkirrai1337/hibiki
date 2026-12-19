import { expect, it } from "vitest";
import { franchiseTimeline, timelineNames } from "./franchiseTimeline";

const label = (titles: string[]) => timelineNames(titles).map(({ name, part }) => (part ? `${name} / ${part}` : name));

it("keeps the whole name, and what tells the titles apart, and the name beside a number", () => {
  expect(label([
    "Re:Zero. Жизнь с нуля в альтернативном мире",
    "Re:Zero. Перерыв с нуля",
    "Re:Zero. Жизнь с нуля в альтернативном мире: Замороженные узы",
    "Re:Zero. Жизнь с нуля в альтернативном мире 2",
    "Re:Zero. Перерыв с нуля 2",
    "Re:Zero. Жизнь с нуля в альтернативном мире 2 | Часть 2",
  ])).toEqual([
    "Re:Zero. Жизнь с нуля в альтернативном мире",
    "Re:Zero. Перерыв с нуля",
    "Замороженные узы",
    "Re:Zero. Жизнь с нуля в альтернативном мире / 2",
    "Re:Zero. Перерыв с нуля / 2",
    "Re:Zero. Жизнь с нуля в альтернативном мире / 2 | Часть 2",
  ]);
});

it("cuts a name only at a separator", () => {
  expect(label(["Наруто", "Наруто: узы", "Наруто х UT", "Наруто (новый сериал)", "Боруто"]))
    .toEqual(["Наруто", "Узы", "Наруто х UT", "Наруто (новый сериал)", "Боруто"]);
});

it("leaves whole the names that would come out the same", () => {
  expect(label(["Апокриф", "Апокриф — Рекапы", "Вавилония", "Вавилония — Рекапы"]))
    .toEqual(["Апокриф", "Апокриф — Рекапы", "Вавилония", "Вавилония — Рекапы"]);
});

it("handles one title, the same title twice and an empty one", () => {
  expect(label(["A: B"])).toEqual(["A: B"]);
  expect(label(["A: B", "A: B"])).toEqual(["A: B", "A: B"]);
  expect(label(["", "A"])).toEqual(["", "A"]);
  expect(label([])).toEqual([]);
});

it("groups by year in the source's order, the unknown years last", () => {
  const years = franchiseTimeline([
    { id: "soon", title: "Soon", year: 0 },
    { id: "b", title: "B", year: 2020 },
    { id: "a", title: "A", year: 2016 },
    { id: "c", title: "C", year: 2020 },
    { id: "none", title: "None" },
  ]);
  expect(years.map(({ year, entries }) => [year, entries.map((entry) => entry.item.id)]))
    .toEqual([[2016, ["a"]], [2020, ["b", "c"]], [null, ["soon", "none"]]]);
});
