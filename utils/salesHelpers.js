const mongoose = require('mongoose');
const DailySale = require('../models/DailySale');
const MonthlySalesUserTarget = require('../models/MonthlySalesUserTarget');
const User = require('../models/User');

const ZERO_FILL_START = new Date(Date.UTC(2026, 4, 1)); // 2026-05-01 UTC

/** Accept YYYY-MM-DD or ISO; return UTC midnight Date or null */
function parseSaleDate(input) {
  if (input == null || input === '') return null;

  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return new Date(Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate()));
  }

  const str = String(input).trim();
  const dateOnly = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const d = new Date(Date.UTC(year, month - 1, day));
    if (
      d.getUTCFullYear() !== year ||
      d.getUTCMonth() !== month - 1 ||
      d.getUTCDate() !== day
    ) {
      return null;
    }
    return d;
  }

  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(
    Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate())
  );
}

function parseYearMonth(yearInput, monthInput) {
  const year = Number(yearInput);
  const month = Number(monthInput);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    year < 2000 ||
    year > 2100 ||
    month < 1 ||
    month > 12
  ) {
    return null;
  }
  return { year, month };
}

/** { start, end } — end is exclusive upper bound (first day of next month) */
function monthUtcRange(year, month) {
  return {
    start: new Date(Date.UTC(year, month - 1, 1)),
    end: new Date(Date.UTC(year, month, 1)),
  };
}

function dayUtcRange(date) {
  const start = parseSaleDate(date);
  if (!start) return null;
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}

function toDateKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayUtcMidnight() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function approvedSalesUserFilter() {
  return {
    designation: 'sales',
    $or: [
      { approvalStatus: 'approved' },
      { approvalStatus: { $exists: false } },
      { approvalStatus: null },
      { approvalStatus: '' },
    ],
  };
}

async function getApprovedSalesUsers(userIds = null) {
  const filter = approvedSalesUserFilter();
  if (userIds) {
    filter._id = {
      $in: userIds.map((id) => new mongoose.Types.ObjectId(String(id))),
    };
  }
  return User.find(filter).select('_id name phone email designation approvalStatus');
}

async function assertSalesLogSubmitter(userId) {
  const user = await User.findById(userId);
  if (!user || user.designation !== 'sales') return null;
  if (User.getEffectiveApprovalStatus(user) !== 'approved') return null;
  return user;
}

function validateAmount(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 0) {
    return { ok: false, message: 'amount must be a non-negative number' };
  }
  return { ok: true, value: num };
}

function validateNote(note) {
  if (note == null || note === '') return { ok: true, value: '' };
  const trimmed = String(note).trim();
  if (trimmed.length > 2000) {
    return { ok: false, message: 'note must be at most 2000 characters' };
  }
  return { ok: true, value: trimmed };
}

async function sumDailySalesForUserInMonth(salesUserId, year, month) {
  const { start, end } = monthUtcRange(year, month);
  const result = await DailySale.aggregate([
    {
      $match: {
        salesUserId: new mongoose.Types.ObjectId(String(salesUserId)),
        saleDate: { $gte: start, $lt: end },
      },
    },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);
  return result[0]?.total ?? 0;
}

async function getSalesUserMonthlyTargetAmount(salesUserId, year, month) {
  const doc = await MonthlySalesUserTarget.findOne({
    salesUserId,
    year,
    month,
  });
  return doc ? doc.targetAmount : null;
}

function computeRemaining(targetAmount, totalSales) {
  if (targetAmount == null) return null;
  return Math.max(0, targetAmount - totalSales);
}

function formatDailySale(doc) {
  const isVirtual =
    (typeof doc._id === 'string' && doc._id.startsWith('virtual-zero:')) ||
    doc.isSystemGenerated === true;

  const base = {
    _id: isVirtual ? doc._id : String(doc._id),
    salesUserId: String(doc.salesUserId),
    saleDate:
      doc.saleDate instanceof Date ? doc.saleDate.toISOString() : doc.saleDate,
    amount: doc.amount,
    note: doc.note ?? '',
  };

  if (isVirtual) {
    return {
      ...base,
      isSystemGenerated: true,
      createdAt: null,
      updatedAt: null,
    };
  }

  return {
    ...base,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : null,
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : null,
  };
}

function sortDailySales(rows) {
  return [...rows].sort((a, b) => {
    const dateA = new Date(a.saleDate).getTime();
    const dateB = new Date(b.saleDate).getTime();
    if (dateB !== dateA) return dateB - dateA;

    const createdA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const createdB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return createdB - createdA;
  });
}

function buildSyntheticZeroRow(salesUserId, saleDate) {
  const key = toDateKey(saleDate);
  return {
    _id: `virtual-zero:${salesUserId}:${key}`,
    salesUserId: String(salesUserId),
    saleDate: saleDate instanceof Date ? saleDate.toISOString() : saleDate,
    amount: 0,
    note: 'No sales log entered',
    isSystemGenerated: true,
    createdAt: null,
    updatedAt: null,
  };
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
 * Inject synthetic zero rows for missing calendar days (read-time only).
 * Range: max(rangeStart, ZERO_FILL_START) through min(rangeEndInclusive, today).
 */
function applyZeroFill(dailySales, salesUserIds, rangeStart, rangeEndInclusive) {
  const today = todayUtcMidnight();
  let fillStart = new Date(Math.max(rangeStart.getTime(), ZERO_FILL_START.getTime()));
  let fillEnd = new Date(Math.min(rangeEndInclusive.getTime(), today.getTime()));

  if (fillStart > fillEnd) {
    return sortDailySales(dailySales.map(formatDailySale));
  }

  const loggedDaysByUser = new Map();
  for (const row of dailySales) {
    const userId = String(row.salesUserId);
    const dayKey = toDateKey(row.saleDate);
    if (!loggedDaysByUser.has(userId)) loggedDaysByUser.set(userId, new Set());
    loggedDaysByUser.get(userId).add(dayKey);
  }

  const synthetic = [];
  const days = iterUtcDaysInclusive(fillStart, fillEnd);

  for (const userId of salesUserIds) {
    const uid = String(userId);
    const logged = loggedDaysByUser.get(uid) || new Set();
    for (const day of days) {
      const key = toDateKey(day);
      if (!logged.has(key)) {
        synthetic.push(buildSyntheticZeroRow(uid, day));
      }
    }
  }

  const realFormatted = dailySales.map(formatDailySale);
  return sortDailySales([...realFormatted, ...synthetic]);
}

function formatUserBrief(user) {
  return {
    userId: String(user._id),
    name: user.name,
    phone: user.phone,
    email: user.email || undefined,
  };
}

module.exports = {
  ZERO_FILL_START,
  parseSaleDate,
  parseYearMonth,
  monthUtcRange,
  dayUtcRange,
  toDateKey,
  todayUtcMidnight,
  approvedSalesUserFilter,
  getApprovedSalesUsers,
  assertSalesLogSubmitter,
  validateAmount,
  validateNote,
  sumDailySalesForUserInMonth,
  getSalesUserMonthlyTargetAmount,
  computeRemaining,
  formatDailySale,
  sortDailySales,
  applyZeroFill,
  formatUserBrief,
};
