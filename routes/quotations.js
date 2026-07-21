const express = require('express');
const mongoose = require('mongoose');
const Quotation = require('../models/quotation');
const User = require('../models/User');
const { requireAdmin, requireSales } = require('../middleware/auth');
const { approvedSalesUserFilter } = require('../utils/salesHelpers');
const {
  applyQuotationUpdates,
  dateFilterToMongo,
  formatQuotation,
  parseListLimit,
  parseQuotationBody,
  resolveQuotationListFilter,
} = require('../utils/quotationHelpers');

const salesRouter = express.Router();
const adminRouter = express.Router();

function sendError(res, err, fallback = 'Server error') {
  return res.status(err.status || 500).json({ error: err.message || fallback });
}

function isObjectId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

function applyResolvedDateFilter(filter, resolved) {
  if (resolved.filter.date) {
    filter.date = dateFilterToMongo(resolved.filter.date);
  }
}

async function getApprovedSalesUserIds() {
  const users = await User.find(approvedSalesUserFilter()).select('_id');
  return users.map((user) => user._id);
}

salesRouter.use(requireSales);

/** GET /api/sales/quotations */
salesRouter.get('/', async (req, res) => {
  try {
    const resolved = resolveQuotationListFilter(req.query);
    const filter = { salesUserId: req.user._id };
    applyResolvedDateFilter(filter, resolved);

    const quotations = await Quotation.find(filter)
      .sort({ date: -1, createdAt: -1 })
      .limit(parseListLimit(req.query, { monthScoped: resolved.monthScoped }));

    return res.json({ quotations: quotations.map(formatQuotation) });
  } catch (err) {
    console.error('sales list quotations error:', err);
    return sendError(res, err, 'Failed to list quotations');
  }
});

/** POST /api/sales/quotations */
salesRouter.post('/', async (req, res) => {
  try {
    const payload = parseQuotationBody(req.body);
    const quotation = await Quotation.create({
      ...payload,
      salesUserId: req.user._id,
    });

    return res.status(201).json({ quotation: formatQuotation(quotation) });
  } catch (err) {
    console.error('sales create quotation error:', err);
    return sendError(res, err, 'Failed to create quotation');
  }
});

/** GET /api/sales/quotations/:id */
salesRouter.get('/:id', async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid quotation id' });
    }

    const quotation = await Quotation.findOne({
      _id: req.params.id,
      salesUserId: req.user._id,
    });
    if (!quotation) {
      return res.status(404).json({ error: 'Quotation not found' });
    }

    return res.json({ quotation: formatQuotation(quotation) });
  } catch (err) {
    console.error('sales get quotation error:', err);
    return sendError(res, err, 'Failed to get quotation');
  }
});

/** PUT /api/sales/quotations/:id */
salesRouter.put('/:id', async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid quotation id' });
    }

    const quotation = await Quotation.findOne({
      _id: req.params.id,
      salesUserId: req.user._id,
    });
    if (!quotation) {
      return res.status(404).json({ error: 'Quotation not found' });
    }

    applyQuotationUpdates(quotation, req.body || {});
    await quotation.save();

    return res.json({ quotation: formatQuotation(quotation) });
  } catch (err) {
    console.error('sales update quotation error:', err);
    return sendError(res, err, 'Failed to update quotation');
  }
});

/** DELETE /api/sales/quotations/:id */
salesRouter.delete('/:id', async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid quotation id' });
    }

    const quotation = await Quotation.findOneAndDelete({
      _id: req.params.id,
      salesUserId: req.user._id,
    });
    if (!quotation) {
      return res.status(404).json({ error: 'Quotation not found' });
    }

    return res.json({ message: 'Deleted' });
  } catch (err) {
    console.error('sales delete quotation error:', err);
    return sendError(res, err, 'Failed to delete quotation');
  }
});

adminRouter.use(requireAdmin);

/** GET /api/admin/quotations */
adminRouter.get('/', async (req, res) => {
  try {
    const resolved = resolveQuotationListFilter(req.query);
    const filter = {};
    applyResolvedDateFilter(filter, resolved);

    if (req.query.salesUserId) {
      if (!isObjectId(req.query.salesUserId)) {
        return res.status(400).json({ error: 'Invalid salesUserId' });
      }
      filter.salesUserId = req.query.salesUserId;
    } else {
      filter.salesUserId = { $in: await getApprovedSalesUserIds() };
    }

    const quotations = await Quotation.find(filter)
      .populate('salesUserId', 'name phone email')
      .sort({ date: -1, createdAt: -1 })
      .limit(parseListLimit(req.query, { monthScoped: resolved.monthScoped }));

    return res.json({ quotations: quotations.map(formatQuotation) });
  } catch (err) {
    console.error('admin list quotations error:', err);
    return sendError(res, err, 'Failed to list quotations');
  }
});

/** GET /api/admin/quotations/:id */
adminRouter.get('/:id', async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid quotation id' });
    }

    const quotation = await Quotation.findById(req.params.id).populate(
      'salesUserId',
      'name phone email'
    );
    if (!quotation) {
      return res.status(404).json({ error: 'Quotation not found' });
    }

    return res.json({ quotation: formatQuotation(quotation) });
  } catch (err) {
    console.error('admin get quotation error:', err);
    return sendError(res, err, 'Failed to get quotation');
  }
});

module.exports = {
  salesRouter,
  adminRouter,
};
