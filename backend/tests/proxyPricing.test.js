const { test } = require("node:test");
const assert = require("node:assert/strict");
const calculate = require("../services/proxyPricing");

const open = { startingPrice: 1000, minimumIncrement: 100 };
const live = { ...open, highestBidderId: "A", currentPrice: 1000 };

test("one proxy opens at the start or a reachable reserve", () => {
  assert.equal(calculate(open, "A", 5000, true).price, 1000);
  const reserved = { ...open, reservePrice: 3500 };
  assert.equal(calculate(reserved, "A", 5000, true).price, 3500);
  assert.equal(calculate(reserved, "A", 3000, true).price, 1000);
});

test("proxy competition charges one increment over the runner-up in either order", () => {
  assert.deepEqual(calculate(live, "B", 3000, true, 5000), { winner: "A", price: 3100 });
  assert.deepEqual(calculate(live, "B", 5000, true, 3000), { winner: "B", price: 3100 });
});

test("ties favour the incumbent and small gaps never exceed the winner's ceiling", () => {
  assert.deepEqual(calculate(live, "B", 3000, true, 3000), { winner: "A", price: 3000 });
  assert.equal(calculate(live, "B", 3050, true, 3000).price, 3050);
  assert.equal(calculate(live, "B", 3000, false, 3050).price, 3050);
});

test("manual challenges pay their offer when winning, and a limit raise avoids self competition", () => {
  assert.deepEqual(calculate(live, "B", 4000, false, 3000), { winner: "B", price: 4000 });
  assert.deepEqual(calculate(live, "B", 2000, false, 3000), { winner: "A", price: 2100 });
  assert.deepEqual(calculate(live, "A", 4000, true, 3000), { winner: "A", price: 1000 });
});
