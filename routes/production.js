const express = require('express');
const { requireProduction } = require('../middleware/auth');

const router = express.Router();

router.use(requireProduction);

/** GET /api/production/dashboard */
router.get('/dashboard', (req, res) => {
  return res.json({
    message: 'Production dashboard',
    user: req.user.toSafeObject(),
    stats: {
      ordersToday: 0,
      inProgress: 0,
      completed: 0,
    },
  });
});

module.exports = router;
