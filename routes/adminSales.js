const express = require('express');
const DailySale = require('../models/DailySale');
const MonthlySalesUserTarget = require('../models/MonthlySalesUserTarget');
const { requireAdmin } = require('../middleware/auth');
const {
  parseSaleDate,
  parseYearMonth,
  monthUtcRange,
  dayUtcRange,
  todayUtcMidnight,
  getApprovedSalesUsers,
  assertSalesLogSubmitter,
  validateAmount,
  sumDailySalesForUserInMonth,
  getSalesUserMonthlyTargetAmount,
  computeRemaining,
  formatDailySale,
  formatUserBrief,
  applyZeroFill,
} = require('../utils/salesHelpers');
const {
  aggregateSalesLogsByUser,
  aggregateSalesLogsByDay,
  buildSalesLogsSummary,
} = require('../utils/salesLogAggregates');

const router = express.Router();

/** GET /api/admin/sales-users */
router.get('/sales-users', requireAdmin, async (req, res) => {
  try {
    const users = await getApprovedSalesUsers();
    const salesUsers = users.map((u) => ({
      _id: String(u._id),
      userId: String(u._id),
      name: u.name,
      phone: u.phone,
      email: u.email || undefined,
    }));
    return res.json({
      users: salesUsers,
      salesUsers,
    });
  } catch (err) {
    console.error('admin sales-users error:', err);
    return res.status(500).json({ message: 'Failed to list sales users' });
  }
});

/** GET /api/admin/sales-logs/summary */
router.get('/sales-logs/summary', requireAdmin, async (req, res) => {
  try {
    let match;
    let year;
    let month;
    let date;

    if (req.query.date) {
      const range = dayUtcRange(req.query.date);
      if (!range) {
        return res.status(400).json({ message: 'date must be valid (YYYY-MM-DD)' });
      }
      match = { saleDate: { $gte: range.start, $lt: range.end } };
      date = req.query.date;
    } else {
      const ym = parseYearMonth(req.query.year, req.query.month);
      if (!ym) {
        return res.status(400).json({ message: 'year and month are required (valid values)' });
      }
      year = ym.year;
      month = ym.month;
      const { start, end } = monthUtcRange(year, month);
      match = { saleDate: { $gte: start, $lt: end } };
    }

    const summary = await buildSalesLogsSummary(match);
    return res.json({
      summary: {
        ...(year != null ? { year, month } : { date }),
        ...summary,
      },
    });
  } catch (err) {
    console.error('admin sales-logs summary error:', err);
    return res.status(500).json({ message: 'Failed to load summary' });
  }
});

/** GET /api/admin/sales-logs */
router.get('/sales-logs', requireAdmin, async (req, res) => {
  try {
    if (req.query.groupBy === 'user') {
      const ym = parseYearMonth(req.query.year, req.query.month);
      if (!ym) {
        return res.status(400).json({ message: 'year and month are required for groupBy=user' });
      }
      const { start, end } = monthUtcRange(ym.year, ym.month);
      const monthlyByUser = await aggregateSalesLogsByUser(
        { saleDate: { $gte: start, $lt: end } },
        { year: ym.year, month: ym.month }
      );
      return res.json({
        year: ym.year,
        month: ym.month,
        monthlyByUser,
      });
    }

    if (req.query.groupBy === 'day') {
      const ym = parseYearMonth(req.query.year, req.query.month);
      if (!ym) {
        return res.status(400).json({ message: 'year and month are required for groupBy=day' });
      }
      const { start, end } = monthUtcRange(ym.year, ym.month);
      const dailyByDay = await aggregateSalesLogsByDay(
        { saleDate: { $gte: start, $lt: end } },
        { year: ym.year, month: ym.month }
      );
      return res.json({
        year: ym.year,
        month: ym.month,
        dailyByDay,
      });
    }

    let range;
    let year;
    let month;
    let date;

    if (req.query.date) {
      range = dayUtcRange(req.query.date);
      if (!range) {
        return res.status(400).json({ message: 'date must be valid (YYYY-MM-DD)' });
      }
      date = req.query.date;
    } else {
      const ym = parseYearMonth(req.query.year, req.query.month);
      if (!ym) {
        return res.status(400).json({
          message: 'Provide year+month or date query parameter',
        });
      }
      year = ym.year;
      month = ym.month;
      range = monthUtcRange(year, month);
    }

    const limitDefault = date ? 250 : 2000;
    const limitMax = date ? 500 : 5000;
    let limit = Number(req.query.limit) || limitDefault;
    limit = Math.min(Math.max(1, limit), limitMax);

    const match = { saleDate: { $gte: range.start, $lt: range.end } };
    if (req.query.salesUserId) {
      match.salesUserId = req.query.salesUserId;
    }

    const logs = await DailySale.find(match)
      .sort({ saleDate: -1, createdAt: -1 })
      .limit(limit)
      .lean();

    let salesUserIds;
    if (req.query.salesUserId) {
      salesUserIds = [req.query.salesUserId];
    } else {
      const users = await getApprovedSalesUsers();
      salesUserIds = users.map((u) => String(u._id));
    }

    const rangeEndInclusive = date
      ? range.start
      : new Date(range.end.getTime() - 1);

    const dailySales = applyZeroFill(
      logs,
      salesUserIds,
      range.start,
      rangeEndInclusive
    );

    return res.json({
      ...(year != null ? { year, month } : { date }),
      dailySales,
    });
  } catch (err) {
    console.error('admin sales-logs error:', err);
    return res.status(500).json({ message: 'Failed to list sales logs' });
  }
});

/** GET /api/admin/users/:id/daily-sales */
router.get('/users/:id/daily-sales', requireAdmin, async (req, res) => {
  try {
    const user = await assertSalesLogSubmitter(req.params.id);
    if (!user) {
      return res.status(400).json({ message: 'User is not an approved sales log submitter' });
    }

    const ym = parseYearMonth(req.query.year, req.query.month);
    if (!ym) {
      return res.status(400).json({ message: 'year and month are required (valid values)' });
    }

    const { year, month } = ym;
    const { start, end } = monthUtcRange(year, month);

    const logs = await DailySale.find({
      salesUserId: user._id,
      saleDate: { $gte: start, $lt: end },
    })
      .sort({ saleDate: -1, createdAt: -1 })
      .lean();

    const monthTotal = await sumDailySalesForUserInMonth(user._id, year, month);
    const monthlyTargetAmount = await getSalesUserMonthlyTargetAmount(user._id, year, month);
    const hasTarget = monthlyTargetAmount != null;

    const rangeEndInclusive = new Date(end.getTime() - 1);
    const dailySales = applyZeroFill(logs, [String(user._id)], start, rangeEndInclusive);

    return res.json({
      user: formatUserBrief(user),
      year,
      month,
      monthTotal,
      monthlyTargetAmount,
      hasTarget,
      remaining: computeRemaining(monthlyTargetAmount, monthTotal),
      dailySales,
    });
  } catch (err) {
    console.error('admin user daily-sales error:', err);
    return res.status(500).json({ message: 'Failed to load user daily sales' });
  }
});

/** PUT /api/admin/users/:id/monthly-target */
router.put('/users/:id/monthly-target', requireAdmin, async (req, res) => {
  try {
    const user = await assertSalesLogSubmitter(req.params.id);
    if (!user) {
      return res.status(400).json({ message: 'User is not an approved sales log submitter' });
    }

    const { year, month, targetAmount } = req.body;
    const ym = parseYearMonth(year, month);
    if (!ym) {
      return res.status(400).json({ message: 'year and month are required (valid values)' });
    }

    const amountCheck = validateAmount(targetAmount);
    if (!amountCheck.ok) {
      return res.status(400).json({ message: 'targetAmount must be a non-negative number' });
    }

    const doc = await MonthlySalesUserTarget.findOneAndUpdate(
      { salesUserId: user._id, year: ym.year, month: ym.month },
      { targetAmount: amountCheck.value },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    return res.json({
      message: 'Monthly target saved',
      target: {
        salesUserId: String(user._id),
        year: doc.year,
        month: doc.month,
        targetAmount: doc.targetAmount,
      },
    });
  } catch (err) {
    console.error('admin set monthly-target error:', err);
    return res.status(500).json({ message: 'Failed to set monthly target' });
  }
});

/** DELETE /api/admin/users/:id/monthly-target */
router.delete('/users/:id/monthly-target', requireAdmin, async (req, res) => {
  try {
    const user = await assertSalesLogSubmitter(req.params.id);
    if (!user) {
      return res.status(400).json({ message: 'User is not an approved sales log submitter' });
    }

    const ym = parseYearMonth(req.query.year, req.query.month);
    if (!ym) {
      return res.status(400).json({ message: 'year and month query params are required' });
    }

    const deleted = await MonthlySalesUserTarget.findOneAndDelete({
      salesUserId: user._id,
      year: ym.year,
      month: ym.month,
    });

    if (!deleted) {
      return res.status(404).json({ message: 'Monthly target not found' });
    }

    return res.json({ message: 'Monthly target removed' });
  } catch (err) {
    console.error('admin delete monthly-target error:', err);
    return res.status(500).json({ message: 'Failed to remove monthly target' });
  }
});

module.exports = router;
