const User = require("../models/User");

async function loadAddresses(req, res, next) {
  const user = await User.findOne({
    _id: req.user.id,
    suspended: false,
  }).select("addresses addressVersion");
  if (!user) return res.sendStatus(401);
  req.owner = user;
  if (req.params.addressId) {
    req.address = user.addresses.id(req.params.addressId);
    if (!req.address)
      return res.status(404).json({ error: "Address not found." });
  }
  next();
}

// Only save if nobody else changed the list while this request was running.
async function saveAddresses(req, res, status) {
  const { id, addresses, addressVersion } = req.owner;
  const result = await User.updateOne(
    {
      _id: id,
      suspended: false,
      addressVersion:
        addressVersion === 0 ? { $in: [0, null] } : addressVersion,
    },
    { $set: { addresses }, $inc: { addressVersion: 1 } },
  );
  if (!result.matchedCount)
    return res
      .status(409)
      .json({ error: "Address list changed. Reload and try again." });
  res.status(status).json({ addresses });
}

function list(req, res) {
  res.json({ addresses: req.owner.addresses });
}

function add(req, res) {
  const addresses = req.owner.addresses;
  if (addresses.length >= 10)
    return res.status(409).json({ error: "Maximum of 10 addresses." });
  addresses.push({ ...req.body, isDefault: addresses.length === 0 });
  return saveAddresses(req, res, 201);
}

function edit(req, res) {
  req.address.set(req.body);
  return saveAddresses(req, res, 200);
}

function setDefault(req, res) {
  for (const address of req.owner.addresses)
    address.isDefault = address.id === req.address.id;
  return saveAddresses(req, res, 200);
}

function remove(req, res) {
  const wasDefault = req.address.isDefault;
  req.owner.addresses.pull(req.address._id);
  const first = req.owner.addresses[0];
  if (wasDefault && first) first.isDefault = true;
  return saveAddresses(req, res, 200);
}

module.exports = { loadAddresses, list, add, edit, setDefault, remove };
