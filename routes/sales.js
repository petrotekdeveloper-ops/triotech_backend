const express = require('express');
const DailySale = require('../models/DailySale');
const { requireSales } = require('../middleware/auth');
const {
  parseSaleDate,
  parseYearMonth,
  monthUtcRange,
  validateAmount,
  validateNote,
  sumDailySalesForUserInMonth,
  getSalesUserMonthlyTargetAmount,
  computeRemaining,
  formatDailySale,
  sortDailySales,
} = require('../utils/salesHelpers');

const router = express.Router();

router.use(requireSales);
router.use('/quotations', require('./quotations').salesRouter);

/** GET /api/sales/summary?year=&month= */
router.get('/summary', async (req, res) => {
  try {
    const ym = parseYearMonth(req.query.year, req.query.month);
    if (!ym) {
      return res.status(400).json({ message: 'year and month are required (valid values)' });
    }

    const { year, month } = ym;
    const myTotalSales = await sumDailySalesForUserInMonth(req.user._id, year, month);
    const monthlyTargetAmount = await getSalesUserMonthlyTargetAmount(
      req.user._id,
      year,
      month
    );

    return res.json({
      year,
      month,
      monthlyTargetAmount,
      myTotalSales,
      remaining: computeRemaining(monthlyTargetAmount, myTotalSales),
    });
  } catch (err) {
    console.error('sales summary error:', err);
    return res.status(500).json({ message: 'Failed to load summary' });
  }
});

/** GET /api/sales/daily?year=&month= — raw DB rows, no zero-fill */
router.get('/daily', async (req, res) => {
  try {
    const ym = parseYearMonth(req.query.year, req.query.month);
    if (!ym) {
      return res.status(400).json({ message: 'year and month are required (valid values)' });
    }

    const { start, end } = monthUtcRange(ym.year, ym.month);
    const logs = await DailySale.find({
      salesUserId: req.user._id,
      saleDate: { $gte: start, $lt: end },
    }).sort({ saleDate: -1, createdAt: -1 });

    return res.json({
      year: ym.year,
      month: ym.month,
      dailySales: logs.map(formatDailySale),
    });
  } catch (err) {
    console.error('sales list daily error:', err);
    return res.status(500).json({ message: 'Failed to list daily sales' });
  }
});

/** POST /api/sales/daily */
router.post('/daily', async (req, res) => {
  try {
    const { date, amount, note } = req.body;

    const saleDate = parseSaleDate(date);
    if (!saleDate) {
      return res.status(400).json({ message: 'date is required and must be valid (YYYY-MM-DD)' });
    }

    const amountCheck = validateAmount(amount);
    if (!amountCheck.ok) {
      return res.status(400).json({ message: amountCheck.message });
    }

    const noteCheck = validateNote(note);
    if (!noteCheck.ok) {
      return res.status(400).json({ message: noteCheck.message });
    }

    const log = await DailySale.create({
      salesUserId: req.user._id,
      saleDate,
      amount: amountCheck.value,
      note: noteCheck.value,
    });

    return res.status(201).json({
      message: 'Daily sale logged',
      dailySale: formatDailySale(log),
    });
  } catch (err) {
    console.error('sales create daily error:', err);
    return res.status(500).json({ message: 'Failed to create daily sale' });
  }
});

/** GET /api/sales/daily/:id */
router.get('/daily/:id', async (req, res) => {
  try {
    const log = await DailySale.findById(req.params.id);
    if (!log || String(log.salesUserId) !== String(req.user._id)) {
      return res.status(404).json({ message: 'Daily sale not found' });
    }
    return res.json({ dailySale: formatDailySale(log) });
  } catch (err) {
    console.error('sales get daily error:', err);
    return res.status(500).json({ message: 'Failed to get daily sale' });
  }
});

/** PUT /api/sales/daily/:id */
router.put('/daily/:id', async (req, res) => {
  try {
    const log = await DailySale.findById(req.params.id);
    if (!log || String(log.salesUserId) !== String(req.user._id)) {
      return res.status(404).json({ message: 'Daily sale not found' });
    }

    const { date, amount, note } = req.body;

    if (date !== undefined) {
      const saleDate = parseSaleDate(date);
      if (!saleDate) {
        return res.status(400).json({ message: 'date must be valid (YYYY-MM-DD)' });
      }
      log.saleDate = saleDate;
    }

    if (amount !== undefined) {
      const amountCheck = validateAmount(amount);
      if (!amountCheck.ok) {
        return res.status(400).json({ message: amountCheck.message });
      }
      log.amount = amountCheck.value;
    }

    if (note !== undefined) {
      const noteCheck = validateNote(note);
      if (!noteCheck.ok) {
        return res.status(400).json({ message: noteCheck.message });
      }
      log.note = noteCheck.value;
    }

    await log.save();
    return res.json({
      message: 'Daily sale updated',
      dailySale: formatDailySale(log),
    });
  } catch (err) {
    console.error('sales update daily error:', err);
    return res.status(500).json({ message: 'Failed to update daily sale' });
  }
});

/** DELETE /api/sales/daily/:id */
router.delete('/daily/:id', async (req, res) => {
  try {
    const log = await DailySale.findOneAndDelete({
      _id: req.params.id,
      salesUserId: req.user._id,
    });
    if (!log) {
      return res.status(404).json({ message: 'Daily sale not found' });
    }
    return res.json({ message: 'Daily sale deleted', id: req.params.id });
  } catch (err) {
    console.error('sales delete daily error:', err);
    return res.status(500).json({ message: 'Failed to delete daily sale' });
  }
});

module.exports = router;
