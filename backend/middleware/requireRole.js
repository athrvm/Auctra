// Run after requireLogin so the role always comes from MongoDB.
function requireRole(...roles) {
  return function (req, res, next) {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Access denied." });
    }
    next();
  };
}

module.exports = requireRole;
