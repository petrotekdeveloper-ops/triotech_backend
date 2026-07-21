function trimString(value) {
  return String(value ?? '').trim();
}

function parseDateOnly(value) {
  const raw = trimString(value);
  if (!raw) return null;

  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return date;
    }
    return null;
  }

  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseYearMonth(yearValue, monthValue) {
  const year = Number(yearValue);
  const month = Number(monthValue);
  if (!Number.isInteger(year) || !Number.isInteger(month) || year < 1970 || month < 1 || month > 12) {
    return null;
  }
  return { year, month };
}

function monthUtcRange(year, month) {
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 1));
  return { start, end };
}

function dayUtcRange(date) {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}

function requiredString(body, field) {
  const value = trimString(body[field]);
  if (!value) {
    const err = new Error(`${field} is required`);
    err.status = 400;
    throw err;
  }
  return value;
}

function optionalString(value) {
  return trimString(value);
}

function normalizeCustomers(value) {
  if (!Array.isArray(value) || value.length === 0) {
    const err = new Error('customerDetails must be a non-empty array');
    err.status = 400;
    throw err;
  }

  return value.map((customer, index) => {
    const name = trimString(customer?.name);
    if (!name) {
      const err = new Error(`customerDetails[${index}].name is required`);
      err.status = 400;
      throw err;
    }
    return {
      name,
      trn: optionalString(customer.trn),
      phone: optionalString(customer.phone),
      mobile: optionalString(customer.mobile),
      email: optionalString(customer.email),
      address: optionalString(customer.address),
    };
  });
}

function normalizeItems(value) {
  if (!Array.isArray(value) || value.length === 0) {
    const err = new Error('quotationItems must be a non-empty array');
    err.status = 400;
    throw err;
  }

  return value.map((item, index) => {
    const normalized = {
      itemCode: trimString(item?.itemCode),
      item: trimString(item?.item),
      itemQuantity: trimString(item?.itemQuantity),
      itemUnitPrice: trimString(item?.itemUnitPrice),
      itemTotalPrice: trimString(item?.itemTotalPrice),
    };

    Object.entries(normalized).forEach(([field, fieldValue]) => {
      if (!fieldValue) {
        const err = new Error(`quotationItems[${index}].${field} is required`);
        err.status = 400;
        throw err;
      }
    });

    return normalized;
  });
}

function parseQuotationBody(body) {
  const date = parseDateOnly(body?.date);
  if (!date) {
    const err = new Error('date is required and must be valid');
    err.status = 400;
    throw err;
  }

  return {
    date,
    quoteNo: requiredString(body, 'quoteNo'),
    ref: requiredString(body, 'ref'),
    trn: requiredString(body, 'trn'),
    customerDetails: normalizeCustomers(body.customerDetails),
    quotationItems: normalizeItems(body.quotationItems),
    subTotal: requiredString(body, 'subTotal'),
    total: requiredString(body, 'total'),
    totalWords: requiredString(body, 'totalWords'),
  };
}

function applyQuotationUpdates(doc, body) {
  if (Object.prototype.hasOwnProperty.call(body, 'date')) {
    const date = parseDateOnly(body.date);
    if (!date) {
      const err = new Error('date must be valid');
      err.status = 400;
      throw err;
    }
    doc.date = date;
  }

  ['quoteNo', 'ref', 'trn', 'subTotal', 'total', 'totalWords'].forEach((field) => {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      doc[field] = requiredString(body, field);
    }
  });

  if (Object.prototype.hasOwnProperty.call(body, 'customerDetails')) {
    doc.customerDetails = normalizeCustomers(body.customerDetails);
  }

  if (Object.prototype.hasOwnProperty.call(body, 'quotationItems')) {
    doc.quotationItems = normalizeItems(body.quotationItems);
  }
}

function resolveQuotationListFilter(query) {
  if (query.date) {
    const date = parseDateOnly(query.date);
    if (!date) {
      const err = new Error('date must be valid');
      err.status = 400;
      throw err;
    }
    return { filter: { date: dayUtcRange(date) }, monthScoped: false };
  }

  if (query.year !== undefined || query.month !== undefined) {
    const ym = parseYearMonth(query.year, query.month);
    if (!ym) {
      const err = new Error('year and month must be valid');
      err.status = 400;
      throw err;
    }
    return { filter: { date: monthUtcRange(ym.year, ym.month) }, monthScoped: true };
  }

  return { filter: {}, monthScoped: false };
}

function parseListLimit(query, { monthScoped } = {}) {
  const defaultLimit = monthScoped ? 500 : 100;
  const maxLimit = monthScoped ? 500 : 200;
  const requested = Number(query.limit);

  if (!query.limit) return defaultLimit;
  if (!Number.isInteger(requested) || requested < 1) {
    const err = new Error('limit must be a positive integer');
    err.status = 400;
    throw err;
  }
  return Math.min(requested, maxLimit);
}

function dateFilterToMongo(range) {
  return { $gte: range.start, $lt: range.end };
}

function formatQuotation(doc) {
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return obj;
}

module.exports = {
  parseQuotationBody,
  applyQuotationUpdates,
  resolveQuotationListFilter,
  parseListLimit,
  dateFilterToMongo,
  formatQuotation,
};
