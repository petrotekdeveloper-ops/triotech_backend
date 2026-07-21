const mongoose = require('mongoose');
const DailySale = require('../models/DailySale');
const MonthlySalesUserTarget = require('../models/MonthlySalesUserTarget');
const {
  getSalesUserMonthlyTargetAmount,
  monthUtcRange,
  toDateKey,
  todayUtcMidnight,
  ZERO_FILL_START,
} = require('./salesHelpers');

/**
 * Aggregate daily sales grouped by sales user.
 * @param {object} match - MongoDB match filter (should include saleDate range)
 * @param {{ limit?: number, year?: number, month?: number }} options
 */
async function aggregateSalesLogsByUser(match, options = {}) {
  const { limit, year, month } = options;

  const pipeline = [
    { $match: match },
    {
      $group: {
        _id: '$salesUserId',
        totalAmount: { $sum: '$amount' },
        logCount: { $sum: 1 },
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'user',
      },
    },
    { $unwind: '$user' },
    {
      $project: {
        _id: 0,
        salesUserId: '$_id',
        salesUserName: '$user.name',
        salesUserPhone: '$user.phone',
        totalAmount: 1,
        logCount: 1,
      },
    },
    { $sort: { totalAmount: -1 } },
  ];

  if (limit) {
    pipeline.push({ $limit: limit });
  }

  const rows = await DailySale.aggregate(pipeline);

  if (year && month) {
    const targets = await MonthlySalesUserTarget.find({ year, month }).lean();
    const targetMap = new Map(
      targets.map((t) => [String(t.salesUserId), t.targetAmount])
    );
    return rows.map((row) => ({
      salesUserId: String(row.salesUserId),
      salesUserName: row.salesUserName,
      salesUserPhone: row.salesUserPhone,
      totalAmount: row.totalAmount,
      logCount: row.logCount,
      targetAmount: targetMap.has(String(row.salesUserId))
        ? targetMap.get(String(row.salesUserId))
        : null,
    }));
  }

  return rows.map((row) => ({
    salesUserId: String(row.salesUserId),
    salesUserName: row.salesUserName,
    salesUserPhone: row.salesUserPhone,
    totalAmount: row.totalAmount,
    logCount: row.logCount,
  }));
}

function iterUtcDaysInclusive(start, endInclusive) {
  const days = [];
  const cursor = new Date(start);
  while (cursor <= endInclusive) {
    days.push(new Date(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

/**
 * Aggregate daily sales grouped by calendar day for admin daily report.
 * Fills missing days in range with zero totals (read-time only).
 */
async function aggregateSalesLogsByDay(match, { year, month }) {
  const rows = await DailySale.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$saleDate',
        totalAmount: { $sum: '$amount' },
        logCount: { $sum: 1 },
        activeUsers: { $addToSet: '$salesUserId' },
      },
    },
    {
      $project: {
        _id: 0,
        saleDate: '$_id',
        totalAmount: 1,
        logCount: 1,
        activeUsers: { $size: '$activeUsers' },
      },
    },
    { $sort: { saleDate: -1 } },
  ]);

  const byDate = new Map(
    rows.map((row) => [
      toDateKey(row.saleDate),
      {
        saleDate: row.saleDate,
        totalAmount: row.totalAmount,
        logCount: row.logCount,
        activeUsers: row.activeUsers,
      },
    ])
  );

  const { start, end } = monthUtcRange(year, month);
  const today = todayUtcMidnight();
  const fillStart = new Date(Math.max(start.getTime(), ZERO_FILL_START.getTime()));
  const fillEnd = new Date(Math.min(end.getTime() - 1, today.getTime()));

  if (fillStart > fillEnd) {
    return [];
  }

  const days = iterUtcDaysInclusive(fillStart, fillEnd);
  return days
    .map((day) => {
      const key = toDateKey(day);
      const existing = byDate.get(key);
      if (existing) {
        return {
          saleDate: existing.saleDate instanceof Date
            ? existing.saleDate.toISOString()
            : existing.saleDate,
          totalAmount: existing.totalAmount,
          logCount: existing.logCount,
          activeUsers: existing.activeUsers,
          hasSales: true,
        };
      }
      return {
        saleDate: day.toISOString(),
        totalAmount: 0,
        logCount: 0,
        activeUsers: 0,
        hasSales: false,
      };
    })
    .sort((a, b) => new Date(b.saleDate).getTime() - new Date(a.saleDate).getTime());
}

async function buildSalesLogsSummary(match) {
  const [stats] = await DailySale.aggregate([
    { $match: match },
    {
      $group: {
        _id: null,
        totalLogs: { $sum: 1 },
        totalAmount: { $sum: '$amount' },
        activeSalesUsers: { $addToSet: '$salesUserId' },
      },
    },
    {
      $project: {
        _id: 0,
        totalLogs: 1,
        totalAmount: 1,
        activeSalesUsers: { $size: '$activeSalesUsers' },
      },
    },
  ]);

  const totalLogs = stats?.totalLogs ?? 0;
  const totalAmount = stats?.totalAmount ?? 0;
  const activeSalesUsers = stats?.activeSalesUsers ?? 0;
  const avgAmount = totalLogs > 0 ? totalAmount / totalLogs : 0;

  const topSalesUsers = await aggregateSalesLogsByUser(match, { limit: 10 });

  return {
    totalLogs,
    totalAmount,
    avgAmount: Math.round(avgAmount * 100) / 100,
    activeSalesUsers,
    topSalesUsers,
  };
}

module.exports = {
  aggregateSalesLogsByUser,
  aggregateSalesLogsByDay,
  buildSalesLogsSummary,
};
