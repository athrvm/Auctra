const Order = require("../models/Order");
const User = require("../models/User");
const listing = require("./auctionFixture");
const auctions = require("../services/auctionService");

async function winningOrder(seller, buyer) {
  const product = await listing(seller, 2);
  const auction = await auctions.create({ ...seller, role: "seller" }, {
    productId: product.id, title: "Payment fixture", description: "Test order",
    startingPrice: 10000, minimumIncrement: 1000, buyNowPrice: 25000,
    shippingCharges: 1500, durationSeconds: 600, quantity: 2,
  });
  await auctions.change({ ...seller, role: "seller" }, auction.id, "start");
  await auctions.change({ ...buyer, role: "buyer" }, auction.id, "buy-now");
  const order = await Order.findOne({ auctionId: auction.id });
  const user = await User.findById(buyer.id).select("addresses");
  user.addresses.push({ recipient: "Test Buyer", phone: "+919876543210",
    street: "10 Test Road", city: "Pune", state: "Maharashtra", postalCode: "411001", country: "India" });
  await user.save();
  return { order, addressId: user.addresses.at(-1).id, product };
}

module.exports = { winningOrder };
