// Every losing limit is already at or below the displayed price.
// Only the leader can still have unused bidding power.
function calculate(auction, bidderId, amount, proxy, leaderMaximum) {
  const { startingPrice, minimumIncrement, reservePrice } = auction;
  const current = auction.currentPrice ?? startingPrice;
  const leader = auction.highestBidderId?.toString();
  const same = leader === bidderId;
  const ceiling = Math.max(current, leaderMaximum ?? 0);
  const defended = leader && !same && ceiling >= amount;
  const winner = defended ? leader : bidderId;

  let price = amount;
  if (defended) {
    price = Math.min(ceiling, amount + minimumIncrement);
  } else if (proxy) {
    price = !leader || same ? current : Math.min(amount, ceiling + minimumIncrement);
  }

  // A proxy can satisfy a reserve without spending the entire maximum.
  const limit = defended ? ceiling : amount;
  if ((proxy || defended) && reservePrice && limit >= reservePrice)
    price = Math.max(price, reservePrice);
  return { winner, price };
}

module.exports = calculate;
